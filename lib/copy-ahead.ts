// Copies of pages, page trees and spaces (page.duplicate, pages.bulk,
// space.duplicate) in two steps: what takes long – rewriting the texts,
// converting documents for the editor, copying files, fetching them from the
// bucket first – happens here, before the command's transaction, with a turn
// of the event loop in between and in a worker thread when one is free. The
// transaction (lib/page-tree.ts, lib/workspace-lifecycle.ts) reads and checks
// everything again and takes from here only what is still exactly right; 500
// pages held up every other change for ten seconds and more when it did all
// of it.
//
// Nothing is decided here: without a right, with a version that moved on or
// a file that is missing, there is no plan, and the command answers as it
// would have.
import { constants, mkdirSync, rmSync } from "node:fs";
import { copyFile } from "node:fs/promises";
import { resolve } from "node:path";
import { all, id, one, sql } from "./db";
import { copyPlans, pageTree, plannedId, readSources, type CopyPlan, type CopyPlans } from "./page-tree";
import { spacesToCopy } from "./workspace-lifecycle";
import { requirePage } from "./permissions";
import { requireCopyBeside } from "./private-spaces";
import { storedCleanDocument } from "./document-server";
import { offThread } from "./worker-pool";
import { contentKey, localContent, uploadsDir } from "./storage";
import { incomingDir, sweepIncoming } from "./multipart-stream";
import { PAGES_BULK_MAX } from "./bulk-limits";
import type { Identity, Page } from "./types";

// Kept in memory at most (characters of rewritten texts, bytes of editor
// states); what is beyond is made in the transaction.
const TEXTS_MAX = 20_000_000;
const STATES_MAX = 64_000_000;
// Characters of records' texts rewritten between two turns of the event loop.
const TURN_CHARS = 50_000;
const turn = () => new Promise<void>((done) => setImmediate(done));

async function planTree(user: Identity, plan: CopyPlan, tree: Page[], room: { texts: number; states: number }, options: { root?: Page; spaces?: ReadonlyMap<string, string> } = {}) {
  const written = (p: Page) => p.kind === "document" || p.kind === "journal";
  // Records and boards alone: nothing in them takes long.
  if (!tree.some(written) && !(await one(`SELECT 1 FROM files WHERE page_id IN ${sql.jsonValues()} LIMIT 1`, JSON.stringify(tree.map((p) => p.id))))) return;
  const source = await readSources(user, tree, tree[0].workspace_id, { ...options, newId: (from) => plannedId(plan.ids, from) });
  plan.print = source.print();
  const rewritten = (text: string) => {
    const known = plan.texts.get(text);
    if (known !== undefined) return known;
    const clean = source.rewriteHtml(text);
    if ((room.texts -= text.length + clean.length) >= 0) plan.texts.set(text, clean);
    return clean;
  };
  for (const p of source.tree) {
    if (room.texts <= 0 || room.states <= 0) break;
    if (written(p)) {
      const doc = await one<{ html: string | null; stored: number }>("SELECT html,CASE WHEN state IS NULL THEN 0 ELSE 1 END AS stored FROM documents WHERE page_id=?", p.id);
      const html = rewritten(doc?.html || "");
      // Pointing to nothing that is copied, its state is taken as it is.
      if ((!Number(doc?.stored) || html !== doc?.html) && !plan.documents.has(html)) {
        const ready = await offThread("document.prepared", [html], async () => storedCleanDocument(html), { ifFree: true });
        if ((room.states -= ready.state.byteLength) >= 0) plan.documents.set(html, ready);
      }
      await turn();
    } else if (p.kind === "database") {
      let since = 0;
      const templates = await all<{ html: string }>("SELECT html FROM row_templates WHERE page_id=?", p.id);
      for (const text of [...(source.sourceRows.get(p.id) || []).map((r) => r.content || ""), ...templates.map((t) => t.html)]) {
        if (!text) continue;
        rewritten(text);
        if ((since += text.length) < TURN_CHARS) continue;
        since = 0;
        await turn();
      }
    }
  }
  const dir = incomingDir(uploadsDir());
  for (const [file, copy] of source.fileIds) {
    // Shown through a link: the copy shows the same file.
    if (file === copy) continue;
    const key = await contentKey(file);
    const from = await localContent(key);
    if (!from) continue;
    mkdirSync(dir, { recursive: true });
    const path = resolve(dir, `${id()}.copy`);
    try {
      // Shares the blocks where the file system can, else copies.
      await copyFile(from, path, constants.COPYFILE_FICLONE);
    } catch {
      // Left the local cache meanwhile, or the disk is full: the command
      // copies it itself, or says what is wrong.
      rmSync(path, { force: true });
      continue;
    }
    plan.files.set(file, { key, path });
  }
}

// What each command copies, tree by tree.
async function* sources(user: Identity, action: string, b: Record<string, unknown>, plans: CopyPlans): AsyncGenerator<{ key: string; tree: Page[]; root?: Page; spaces?: ReadonlyMap<string, string> }> {
  if (action === "space.duplicate") {
    for await (const { space, pages } of spacesToCopy(user, b, plans.spaces)) yield { key: space.id, tree: pages, spaces: new Map(plans.spaces) };
    return;
  }
  const chosen = action === "page.duplicate" ? [String(b.pageId)] : [...new Set((b.pageIds as unknown[]).map(String))].slice(0, PAGES_BULK_MAX);
  const trees: { root: Page; tree: Page[] }[] = [];
  for (const pageId of chosen) {
    const root = await requirePage(user, pageId, true);
    await requireCopyBeside(user, root);
    trees.push({ root, tree: await pageTree(root.id) });
  }
  // Pages inside another selected page come with it.
  const below = new Set(trees.flatMap(({ tree }) => tree.slice(1).map((p) => p.id)));
  for (const { root, tree } of trees) if (!below.has(root.id)) yield { key: root.id, tree, root };
}

// Runs the command's transaction (`apply`) with what could be made ahead.
export async function withCopiesAhead<T>(user: Identity, action: string, b: Record<string, unknown>, apply: () => Promise<T>): Promise<T> {
  const plans: CopyPlans = { trees: new Map(), spaces: new Map() };
  try {
    try {
      sweepIncoming(uploadsDir());
      const room = { texts: TEXTS_MAX, states: STATES_MAX };
      for await (const { key, tree, ...options } of sources(user, action, b, plans)) {
        const plan: CopyPlan = { ids: new Map(), print: "", texts: new Map(), documents: new Map(), files: new Map() };
        plans.trees.set(key, plan);
        if (tree.length) await planTree(user, plan, tree, room, options);
      }
    } catch {
      // The command says what is wrong; what is ready so far still counts.
    }
    return await copyPlans.run(plans, apply);
  } finally {
    for (const plan of plans.trees.values()) for (const { path } of plan.files.values()) rmSync(path, { force: true });
  }
}
export const copiesAhead = (action: string, b: Record<string, unknown>) =>
  action === "page.duplicate" || action === "space.duplicate" || (action === "pages.bulk" && b.operation === "duplicate" && Array.isArray(b.pageIds));
