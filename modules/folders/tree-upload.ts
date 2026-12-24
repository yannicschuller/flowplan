// The upload of a folder with its subfolders (#1660), free of React:
// planTree asks the server what is there already and leaves out what cannot
// go up or has arrived; uploadTree makes the folders in a few steps
// (folder.createTree) and sends the files, a few at a time, through the one
// upload there is. modules/folders/ui/folder-tree-upload.tsx shows both.
//
// Interrupted (no connection, the server restarts), the upload waits and
// goes on – by itself when the connection is back, or with "Weiter"; a file
// that was on its way is sent again with the same idempotency key, so it
// arrives once. After the window was closed the same folder dropped again
// goes on: files whose content is there already are recognised by their
// SHA-256 (modules/folders/file-sha256.ts) and left out.
import { filePageForm } from "@/modules/files/file-page-uploads";
import { fileSha256 } from "./file-sha256";
import type { z } from "zod";
import { TREE_LIMITS } from "./folder-paths";
import type { CreatedFolder, TreeCheck, TreeMatch } from "./folder-tree";
import { newIdempotencyKey } from "@/modules/platform/idempotency-key";
import { errorMessage } from "@/modules/platform/error-message";
import type { SameNameChoice } from "@/modules/shared/same-names";
import type { LocalTree, TreeFile } from "./tree-files";
import { isCancelled, type Progress } from "@/modules/ui/upload-progress";

export type TreeTarget = { spaceId: string; parentId: string | null };
// `name`: of the folder, page or space it goes into.
export type TreePlace = TreeTarget & { name: string };
export type Command = <T>(body: z.core.$loose["in"]) => Promise<T>;

export type TreePlan = {
  target: TreeTarget;
  tree: LocalTree;
  // Folders to make, and those that are there.
  newFolders: string[];
  existing: Map<string, string>;
  // Files to send whatever the answers are, and those with a name that is
  // there with another content.
  files: TreeFile[];
  asked: { file: TreeFile; match: TreeMatch }[];
  // Left out.
  arrived: number;
  tooLarge: string[];
  blocked: string[];
  limits: TreeCheck["limits"];
};
export const treePathOf = (file: { path: string; name: string }) => (file.path ? `${file.path}/${file.name}` : file.name);

export async function planTree(tree: LocalTree, target: TreeTarget, command: Command, { signal, onHash, hash = fileSha256 }: { signal?: AbortSignal; onHash?: (done: number, total: number) => void; hash?: typeof fileSha256 } = {}): Promise<TreePlan> {
  const ask = (paths: string[], files: TreeFile[]) => {
    signal?.throwIfAborted();
    return command<TreeCheck>({ action: "folder.checkTree", ...target, paths, files: files.map(({ path, name }) => ({ path, name })) });
  };
  const existing = new Map<string, string>();
  const blockedFolders = new Set<string>();
  let limits: TreeCheck["limits"] | null = null;
  for (let i = 0; i === 0 || i < tree.folders.length; i += TREE_LIMITS.foldersPerCall) {
    const answer = await ask(tree.folders.slice(i, i + TREE_LIMITS.foldersPerCall), []);
    limits = answer.limits;
    for (const folder of answer.folders) {
      existing.set(folder.path, folder.id);
      if (folder.blocked) blockedFolders.add(folder.path);
    }
  }
  // A folder one may not change takes nothing, nor anything below it.
  const isBlocked = (path: string) => {
    for (let at = path; at; at = at.slice(0, Math.max(0, at.lastIndexOf("/")))) if (blockedFolders.has(at)) return true;
    return false;
  };
  const plan: TreePlan = { target, tree, newFolders: tree.folders.filter((path) => !existing.has(path) && !isBlocked(path)), existing, files: [], asked: [], arrived: 0, tooLarge: [], blocked: [...blockedFolders], limits: limits! };
  const open: TreeFile[] = [];
  for (const file of tree.files) {
    if (isBlocked(file.path)) continue;
    if (file.size !== null && file.size > plan.limits.maxFileBytes) plan.tooLarge.push(treePathOf(file));
    else if (file.path ? existing.has(file.path) : target.parentId) open.push(file);
    else plan.files.push(file);
  }
  const matches = new Map<string, TreeMatch>();
  const key = (file: { path: string; name: string }) => `${file.path}/${file.name}`;
  for (let i = 0; i < open.length; i += TREE_LIMITS.filesPerCall)
    for (const match of (await ask([], open.slice(i, i + TREE_LIMITS.filesPerCall))).files) matches.set(key(match), match);
  // Only files that may be the same are read.
  const compare: { file: TreeFile; match: TreeMatch }[] = [];
  const taken = new Set<string>();
  for (const file of open) {
    const match = matches.get(key(file));
    if (match) compare.push({ file, match });
    else plan.files.push(file);
  }
  const mayBeSame = ({ file, match }: (typeof compare)[number]) => file.size === null || match.file.size === file.size || match.hashes.length > 1 || match.copies.length > 0;
  const total = compare.filter(mayBeSame).reduce((sum, { file }) => sum + (file.size ?? 0), 0);
  let read = 0;
  for (const pair of compare) {
    const { file, match } = pair;
    if (mayBeSame(pair) && match.hashes.length + match.copies.length) {
      signal?.throwIfAborted();
      try {
        const own = await hash(await file.load(), { signal, onRead: (bytes) => onHash?.((read += bytes), total) });
        if (match.hashes.includes(own) || match.copies.includes(own)) {
          plan.arrived++;
          continue;
        }
      } catch (error) {
        if (signal?.aborted) throw error;
        // Unreadable now: the upload will say so.
      }
    }
    // Two files of the tree with the name of one there: the second comes
    // beside it, neither replaces the other.
    if (taken.has(match.file.id)) plan.files.push(file);
    else {
      taken.add(match.file.id);
      plan.asked.push(pair);
    }
  }
  return plan;
}

export type TreeJob = { folders: string[]; files: { file: TreeFile; version: string | null }[] };
export function treeJob(plan: TreePlan, choices: readonly SameNameChoice[]): TreeJob {
  return {
    folders: plan.newFolders,
    files: [
      ...plan.files.map((file) => ({ file, version: null })),
      ...plan.asked.flatMap(({ file, match }, i) => (choices[i] === "skip" ? [] : [{ file, version: choices[i] === "version" ? match.file.id : null }])),
    ],
  };
}
// What the files take in storage: without earlier versions a new version
// takes only what it is larger.
export function treeBytes(plan: TreePlan, choices: readonly SameNameChoice[]) {
  const all = plan.files.reduce((sum, file) => sum + (file.size ?? 0), 0);
  let stored = all,
    sent = all;
  plan.asked.forEach(({ file, match }, i) => {
    if (choices[i] === "skip") return;
    sent += file.size ?? 0;
    stored += choices[i] === "version" && !plan.limits.versions.max ? Math.max(0, (file.size ?? 0) - match.file.size) : (file.size ?? 0);
  });
  return { sent, stored };
}

// The connection is gone, or the server is for a moment: goes on later.
export class Interrupted extends Error {}
// `again`: sent before and interrupted – the server may still be busy with
// the first request of this key.
export type SentFile = { id: string; url: string; name: string; version?: number };
export type TreeSender = (form: FormData, options: { size: number; key: string; again: boolean; onProgress: (progress: Progress) => void }) => { done: Promise<SentFile>; cancel(): void };

export type TreeProgress = {
  state: "running" | "paused" | "done" | "cancelled";
  // Why it waits: no connection, or the same refusal again and again.
  reason: string | null;
  folders: number;
  files: number;
  done: number;
  bytes: number;
  loaded: number;
  // The files on their way.
  current: string[];
  failed: { name: string; error: string }[];
};

// Uploads at the same time, of all trees together: the browser keeps
// connections for the rest of the app.
const AT_ONCE = 3;
let onTheirWay = 0;
const waiting = new Set<() => void>();
// The same refusal this often in a row is about all of them (a full
// storage, a right that is gone).
const SAME_REFUSALS = 3;
const RETRY_MS = [3_000, 10_000, 30_000, 60_000];

export function uploadTree(
  plan: TreePlan,
  job: TreeJob,
  options: {
    command: Command;
    send: TreeSender;
    onChange: (progress: TreeProgress) => void;
    onFolders?: (created: CreatedFolder[]) => void;
    // A file arrived in this folder.
    onStored?: (folderId: string) => void;
    onVersion?: (file: SentFile) => void;
    retryMs?: readonly number[];
  },
) {
  type Item = { file: TreeFile; version: string | null; key: string; loaded: number; again?: boolean };
  const ids = new Map(plan.existing);
  if (plan.target.parentId) ids.set("", plan.target.parentId);
  let folders = [...job.folders];
  let queue: Item[] = job.files.map((f) => ({ ...f, key: newIdempotencyKey(), loaded: 0 }));
  const failed: { item: Item; error: string }[] = [];
  const running = new Map<Item, () => void>();
  let state: TreeProgress["state"] = "running",
    reason: string | null = null,
    made = 0,
    done = 0,
    sent = 0,
    making = false,
    tries = 0,
    refusals = { text: "", count: 0 },
    timer: ReturnType<typeof setTimeout> | undefined;
  const total = () => queue.length + running.size + done + failed.length;
  const bytes = job.files.reduce((sum, f) => sum + (f.file.size ?? 0), 0);
  const progress = (): TreeProgress => ({
    state,
    reason,
    folders: made,
    files: total(),
    done,
    bytes,
    loaded: Math.min(bytes, sent + [...running.keys()].reduce((sum, i) => sum + i.loaded, 0)),
    current: [...running.keys()].map((i) => i.file.name),
    failed: failed.map(({ item, error }) => ({ name: treePathOf(item.file), error })),
  });
  // At most ten times a second.
  let told = 0,
    later: ReturnType<typeof setTimeout> | undefined;
  const tell = (now = false) => {
    if (now || Date.now() - told >= 100) {
      clearTimeout(later);
      later = undefined;
      told = Date.now();
      options.onChange(progress());
    } else later ??= setTimeout(() => tell(true), 100);
  };
  const pause = (why: string, again: boolean) => {
    if (state !== "running") return;
    state = "paused";
    reason = why;
    // What is on its way comes again with the same key.
    for (const cancel of running.values()) cancel();
    const wait = (options.retryMs ?? RETRY_MS)[tries];
    if (again && wait !== undefined) {
      tries++;
      timer = setTimeout(resume, wait);
    }
    tell(true);
  };
  const resume = () => {
    if (state !== "paused") return;
    clearTimeout(timer);
    state = "running";
    reason = null;
    refusals = { text: "", count: 0 };
    tell(true);
    go();
  };
  const finish = () => {
    if (state !== "running" || making || folders.length || queue.length || running.size) return;
    state = "done";
    tell(true);
  };
  async function makeFolders() {
    making = true;
    try {
      while (folders.length && state === "running") {
        const paths = folders.slice(0, TREE_LIMITS.foldersPerCall);
        const answer = await options.command<{ folders: CreatedFolder[] }>({ action: "folder.createTree", ...plan.target, paths });
        folders = folders.slice(paths.length);
        for (const folder of answer.folders) ids.set(folder.path, folder.id);
        made += answer.folders.filter((f) => f.created).length;
        tries = 0;
        options.onFolders?.(answer.folders);
        tell();
      }
    } catch (error) {
      pause(error instanceof Interrupted ? "" : (errorMessage(error) ?? ""), error instanceof Interrupted);
    } finally {
      making = false;
    }
  }
  async function sendOne(item: Item) {
    let cancelled = false;
    running.set(item, () => (cancelled = true));
    const again = !!item.again;
    const interrupted = () => {
      item.loaded = 0;
      item.again = !again;
      if (state !== "cancelled") queue.unshift(item);
    };
    try {
      const file = await item.file.load();
      if (cancelled) return interrupted();
      const folder = ids.get(item.file.path);
      if (!folder) throw new Error("");
      const request = options.send(filePageForm(file, { spaceId: plan.target.spaceId, parentId: null, folder, version: item.version ?? undefined }), {
        size: file.size,
        key: item.key,
        again,
        onProgress: ({ loaded }) => {
          item.loaded = Math.min(loaded, file.size);
          tell();
        },
      });
      running.set(item, () => {
        cancelled = true;
        request.cancel();
      });
      const answer = await request.done;
      done++;
      sent += item.file.size ?? 0;
      tries = 0;
      refusals = { text: "", count: 0 };
      if (item.version) options.onVersion?.(answer);
      options.onStored?.(folder);
    } catch (error) {
      if (cancelled || isCancelled(error)) return interrupted();
      if (error instanceof Interrupted) {
        interrupted();
        running.delete(item);
        return pause("", true);
      }
      const text = errorMessage(error) ?? "";
      failed.push({ item, error: text });
      refusals = { text, count: refusals.text === text ? refusals.count + 1 : 1 };
      if (refusals.count >= SAME_REFUSALS && queue.length) pause(text, false);
    } finally {
      running.delete(item);
      onTheirWay--;
      const ready = [...waiting];
      for (const start of ready) start();
      tell();
    }
  }
  async function next() {
    if (folders.length && !making) await makeFolders();
    if (making) return;
    waiting.delete(go);
    while (state === "running" && queue.length && onTheirWay < AT_ONCE) {
      onTheirWay++;
      sendOne(queue.shift()!).then(go).catch(console.error);
    }
    if (state === "running" && queue.length) waiting.add(go);
    finish();
  }
  const go = () => {
    next().catch(console.error);
  };
  tell(true);
  go();
  return {
    resume,
    // Stops at once; what has arrived stays.
    cancel() {
      if (state === "done" || state === "cancelled") return;
      state = "cancelled";
      clearTimeout(timer);
      waiting.delete(go);
      for (const cancel of running.values()) cancel();
      queue = [];
      tell(true);
    },
    // The refused files once more, as new requests.
    retry() {
      if (state !== "done" && state !== "paused") return;
      queue.push(...failed.splice(0).map(({ item }) => ({ ...item, key: newIdempotencyKey(), loaded: 0 })));
      state = "paused";
      resume();
    },
    progress,
  };
}
export type TreeUploader = ReturnType<typeof uploadTree>;
