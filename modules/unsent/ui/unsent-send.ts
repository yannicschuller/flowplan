"use client";
// Sends what waits on this device while its page is closed (#1561):
// modules/unsent/unsent-sender.ts with the requests. Loaded by modules/unsent/ui/unsent-sync.ts
// once something waits. One window at a time where the browser has locks; two
// at once do no harm.
import type { XmlFragment } from "yjs";
import type { z } from "zod";
import type { UnsentEntry } from "@/modules/unsent/unsent";
import { reasonOf, sendUnsent, type SendResult } from "@/modules/unsent/unsent-sender";
import { IDEMPOTENCY_CODES, IDEMPOTENCY_HEADER } from "@/modules/platform/idempotency-key";
import { ACCOUNT_CHANGED, ACCOUNT_HEADER } from "@/modules/shared/account-header";
import { hasPendingUploads, isPendingPage, isPendingRow } from "@/modules/ui/offline-pending";
import { emptyInk, type InkItem } from "@/modules/shared/ink/model";
import { deviceLabel } from "@/modules/shared/device-name";
import { tr } from "@/modules/i18n/locale-tag";
import * as e2ee from "@/modules/auth/e2ee";
import { openSpace, spaceKey } from "@/modules/auth/ui/e2ee-store";
import { deletePart, heldHere, otherNotes, readPart, UNSENT_EVENT, unsentStorage, type BoardPart, type InkPart, type SealedPart } from "./unsent-store";
import { announceRescue, UNSENT_MARK, type RescueOutcome } from "./rescue-notice";
import { showToast } from "@/modules/ui/ui/toast";
import { endedSession, sessionEnded } from "@/modules/ui/ui/ui";

// The request or store failed: said once here, the note stays and is tried again.
const missed = (message: string) => () => {
  console.warn(message);
  return null;
};
const base64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

type XmlNode = ReturnType<XmlFragment["toArray"]>[number];
type Generation = { generation?: string } | null;
type AnswerBody = { code?: string; outcome?: RescueOutcome; whiteboard?: Generation; workflow?: { draft?: Generation } | null };
type Answer = { ok: true; body: AnswerBody } | { ok: false; status: number; result: SendResult };
// One request as the person the text belongs to: signed in as someone else
// meanwhile (another tab), the server refuses it (modules/shared/account-header.ts).
async function request(userId: string, url: string, body: z.core.$loose["in"] | null, key?: string): Promise<Answer> {
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    headers: { "Content-Type": "application/json", [ACCOUNT_HEADER]: userId, "X-Flowplan-Offline": "1", ...(!!key && { [IDEMPOTENCY_HEADER]: key }) },
    ...(!!body && { body: JSON.stringify(body) }),
  });
  const data: AnswerBody | null = await response.json().catch(missed("Unsent changes got no readable answer"));
  const failed = (result: SendResult): Answer => ({ ok: false, status: response.status, result });
  // No answer of Flowplan's (a proxy while the server restarts).
  if (!data) return failed({ wait: true, all: true });
  if (response.ok) return { ok: true, body: data };
  if (response.status === 401) endedSession(url, 401);
  if (response.status === 401 || response.status === 429 || data.code === ACCOUNT_CHANGED) return failed({ wait: true, all: true });
  if (data.code === IDEMPOTENCY_CODES.processing) return failed({ wait: true });
  const reason = reasonOf(response.status);
  return failed(reason === "wait" ? { wait: true } : { refused: reason });
}

// Reads an editor's store; `finish` leaves it as a saved copy or removes it.
async function openDocument(name: string) {
  const [Y, { IndexeddbPersistence }] = await Promise.all([import("yjs"), import("y-indexeddb")]);
  const doc = new Y.Doc();
  const store = new IndexeddbPersistence(name, doc);
  const opened = await Promise.race([
    store.whenSynced.then(() => true),
    store._db.then(
      () => new Promise<boolean>(() => {}),
      () => false,
    ),
  ]);
  return {
    doc,
    opened,
    update: () => (doc.store.clients.size ? Y.encodeStateAsUpdate(doc) : null),
    close: async (remove = false) => {
      await (remove ? store.clearData() : store.destroy()).catch(missed("Document storage could not be closed"));
      doc.destroy();
    },
    saved: () => store.set(UNSENT_MARK, 0).catch(missed("Document sync marker unavailable")),
  };
}
async function sendDocument(userId: string, entry: UnsentEntry): Promise<SendResult> {
  const stored = await openDocument(entry.name);
  let remove = false;
  try {
    if (!stored.opened) return { wait: true };
    const update = stored.update();
    if (!update) {
      remove = true;
      return { empty: true };
    }
    const target = { pageId: entry.pageId, ...(!!entry.rowId && { rowId: entry.rowId }), update: base64(update) };
    const row = entry.rowId ? "row." : "";
    const answer = await request(userId, "/api/command", { action: `${row}document.sync`, generation: entry.generation, ...target });
    if (answer.ok) return { done: true };
    if (answer.status !== 409 || !("refused" in answer.result)) return answer.result;
    // Replaced meanwhile (a version restored …, #943): merged where it fits,
    // otherwise kept as a version of its own (modules/documents/document-rescue.ts).
    const rescued = await request(userId, "/api/command", { action: `${row}document.rescue`, ...target, device: deviceLabel(navigator.userAgent).slice(0, 100) });
    if (!rescued.ok) return rescued.result;
    remove = true;
    announceRescue(rescued.body.outcome ?? "none");
    return { done: true };
  } finally {
    await stored.close(remove);
  }
}
async function sendPart(userId: string, entry: UnsentEntry): Promise<SendResult> {
  const { pageId, rowId, generation, surface, spaceId } = entry;
  if (entry.kind === "board" || entry.kind === "workflow") {
    const read = await readPart<BoardPart>(entry.key);
    if (!read) return { wait: true };
    if (!read.part) return { empty: true };
    const part = read.part;
    const { update } = part.content;
    const answer = await request(userId, "/api/command", { action: entry.kind === "board" ? "whiteboard.sync" : "workflow.sync", pageId, generation, update: base64(update) });
    if (answer.ok) return { done: true };
    if (answer.status !== 409 || !("refused" in answer.result)) return answer.result;
    // Locked, or replaced by another generation it can not be merged into?
    const page = await request(userId, `/api/pages/${pageId}`, null);
    const body = page.ok ? page.body : null;
    const now = entry.kind === "board" ? body?.whiteboard?.generation : body?.workflow?.draft?.generation;
    return { refused: now && now !== generation ? "replaced" : "readonly" };
  }
  if (entry.kind === "ink") {
    const read = await readPart<InkPart & { items: InkItem[] }>(entry.key);
    if (!read) return { wait: true };
    if (!read.part) return { empty: true };
    const part = read.part;
    const { base, items } = part.content;
    const doc = emptyInk();
    if (items.length) doc.pages[surface!] = items;
    const url = `/api/pages/${pageId}/ink?surface=${encodeURIComponent(surface!)}${rowId ? `&row=${encodeURIComponent(rowId)}` : ""}`;
    const answer = await request(userId, url, { base, doc, knows: ["image"] }, part.rev);
    return answer.ok ? { done: true } : answer.result;
  }
  // An encrypted page: the ciphertext as it is; only a renewed space key
  // needs this device unlocked, to encrypt it anew.
  const read = await readPart<SealedPart>(entry.key);
  if (!read) return { wait: true };
  if (!read.part) return { empty: true };
  const part = read.part;
  const sealed = part.content;
  const append = (version: number, data: string, key: string) => request(userId, "/api/command", { action: "e2ee.append", pageId, version, data }, key);
  let answer = await append(sealed.version, sealed.data, part.rev);
  if (answer.ok) return { done: true };
  if (answer.status !== 409 || !("refused" in answer.result) || !spaceId) return answer.result;
  try {
    if (!(await openSpace(spaceId, true))) return { refused: "key" };
    const before = spaceKey(spaceId, sealed.version),
      now = spaceKey(spaceId);
    if (!before || !now || now.version === sealed.version) return { refused: "key" };
    const plain = await e2ee.decryptContent(before, e2ee.fromBase64(sealed.data), e2ee.contentContext("update", pageId, sealed.version));
    const again = e2ee.toBase64(await e2ee.encryptContent(now, plain, e2ee.contentContext("update", pageId, now.version)));
    answer = await append(now.version, again, `${part.rev}-${now.version}`);
    return answer.ok ? { done: true } : answer.status === 409 && "refused" in answer.result ? { refused: "key" } : answer.result;
  } catch {
    // Not unlocked in this window: it waits.
    return { refused: "key" };
  }
}

let sending: Promise<void> | null = null;
async function round(userId: string, force: boolean) {
  const notes = unsentStorage();
  if (!notes || !navigator.onLine || sessionEnded()) return;
  const result = await sendUnsent({
    store: notes,
    userId,
    now: Date.now,
    force,
    stopped: () => !navigator.onLine || sessionEnded(),
    // Made offline and not created yet, or pictures first (modules/offline/ui/offline-queue.tsx).
    held: (e) => heldHere(e) || isPendingPage(e.pageId) || (!!e.rowId && isPendingRow(e.pageId, e.rowId)) || (e.kind === "document" && hasPendingUploads(e.pageId)),
    send: (e) => (e.kind === "document" ? sendDocument(userId, e) : sendPart(userId, e)),
    sent: async (e) => {
      if (e.kind !== "document") return await deletePart(e.key);
      if (otherNotes(e.name)) return;
      // The editor's own mark: nothing unsent in this store any more.
      const known = typeof indexedDB.databases === "function" ? (await indexedDB.databases()).some((d) => d.name === e.name) : true;
      if (!known) return;
      const stored = await openDocument(e.name);
      if (stored.opened) await stored.saved();
      await stored.close();
    },
  });
  window.dispatchEvent(new Event(UNSENT_EVENT));
  const refused = result.refused.filter((e) => e.reason !== "locked" && e.reason !== "key");
  if (refused.length)
    showToast({
      text: tr("Änderungen konnten nicht gesendet werden", "Changes could not be sent"),
      detail: tr("Sie bleiben auf diesem Gerät. Den Grund findest du oben unter „Nicht gesendet“.", "They stay on this device. You find the reason at the top under “Not sent”."),
      tone: "error",
      duration: 12_000,
    });
}
export function sendUnsentNow(userId: string, force = false) {
  sending ??= (async () => {
    const locks: LockManager | undefined = navigator.locks;
    if (locks) await locks.request(`flowplan:unsent:${userId}`, { ifAvailable: true }, async (lock) => {
      if (lock) await round(userId, force);
    });
    else await round(userId, force);
  })()
    .catch(() => console.warn("Unsent changes wait for the next try"))
    .finally(() => {
      sending = null;
    });
  return sending;
}

// The text of a document that can not be sent, for the person to copy.
export async function unsentText(name: string): Promise<string> {
  const [{ XmlElement, XmlText }, stored] = await Promise.all([import("yjs"), openDocument(name)]);
  try {
    if (!stored.opened) return "";
    const lines: string[] = [];
    const read = (node: XmlNode): string => {
      if (node instanceof XmlText) {
        const delta: { insert: string | object }[] = node.toDelta();
        return delta.map((d) => (d.insert instanceof Object ? "" : d.insert)).join("");
      }
      if (!(node instanceof XmlElement)) return "";
      const children = node.toArray();
      if (children.some((c) => c instanceof XmlText)) lines.push(children.map(read).join(""));
      else children.forEach(read);
      return "";
    };
    stored.doc.getXmlFragment("default").toArray().forEach(read);
    return lines.join("\n");
  } finally {
    await stored.close();
  }
}
