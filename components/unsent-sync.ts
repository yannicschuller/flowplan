"use client";
// Sends what waits on this device while its page is closed (#1561):
// lib/unsent-sender.ts with the requests. Runs once the app is open – after
// a reload or restart too –, when the connection or the live channel comes
// back, after an unlock and every few seconds while something waits. One
// window at a time where the browser has locks; two at once do no harm.
import { useCallback, useEffect, useRef, useState } from "react";
import type { UnsentEntry, WaitingPage } from "@/lib/unsent";
import { isUnsentKey, unsentEntries, waitingPages } from "@/lib/unsent";
import { reasonOf, sendUnsent, type SendResult } from "@/lib/unsent-sender";
import { IDEMPOTENCY_CODES, IDEMPOTENCY_HEADER } from "@/lib/idempotency-key";
import { ACCOUNT_CHANGED, ACCOUNT_HEADER } from "@/lib/account-header";
import { hasPendingUploads, isPendingPage, isPendingRow } from "@/lib/offline-pending";
import { emptyInk, type InkItem } from "@/lib/ink/model";
import { deviceLabel } from "@/lib/device-name";
import { tr } from "@/lib/locale-tag";
import * as e2ee from "@/lib/e2ee";
import { openSpace, spaceKey, useE2ee } from "./e2ee-store";
import { announceRescue, UNSENT_MARK, type RescueOutcome } from "./unsent-rescue";
import { deletePart, dropEntry, heldHere, noteEarlierStores, otherNotes, readPart, restoreNotes, setUnsentAccount, UNSENT_EVENT, type BoardPart, type InkPart, type SealedPart } from "./unsent-store";
import { showToast } from "./toast";
import { endedSession, sessionEnded } from "./ui";

const EVERY_MS = 10_000;

const base64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

type Answer = { ok: true; body: Record<string, unknown> } | { ok: false; status: number; result: SendResult };
// One request as the person the text belongs to: signed in as someone else
// meanwhile (another tab), the server refuses it (lib/account-header.ts).
async function request(userId: string, url: string, body: unknown, key?: string): Promise<Answer> {
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    headers: { "Content-Type": "application/json", [ACCOUNT_HEADER]: userId, "X-Flowplan-Offline": "1", ...(key ? { [IDEMPOTENCY_HEADER]: key } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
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
    (store as unknown as { _db: Promise<unknown> })._db.then(
      () => new Promise<boolean>(() => {}),
      () => false,
    ),
  ]);
  return {
    doc,
    opened,
    update: () => (doc.store.clients.size ? Y.encodeStateAsUpdate(doc) : null),
    close: async (remove = false) => {
      await (remove ? store.clearData() : store.destroy()).catch(() => {});
      doc.destroy();
    },
    saved: () => store.set(UNSENT_MARK, 0).catch(() => {}),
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
    const target = { pageId: entry.pageId, ...(entry.rowId ? { rowId: entry.rowId } : {}), update: base64(update) };
    const row = entry.rowId ? "row." : "";
    const answer = await request(userId, "/api/command", { action: `${row}document.sync`, generation: entry.generation, ...target });
    if (answer.ok) return { done: true };
    if (answer.status !== 409 || !("refused" in answer.result)) return answer.result;
    // Replaced meanwhile (a version restored …, #943): merged where it fits,
    // otherwise kept as a version of its own (lib/document-rescue.ts).
    const rescued = await request(userId, "/api/command", { action: `${row}document.rescue`, ...target, device: deviceLabel(navigator.userAgent).slice(0, 100) });
    if (!rescued.ok) return rescued.result;
    remove = true;
    announceRescue(rescued.body.outcome as RescueOutcome);
    return { done: true };
  } finally {
    await stored.close(remove);
  }
}
async function sendPart(userId: string, entry: UnsentEntry): Promise<SendResult> {
  const part = await readPart(entry.key);
  if (!part) return { empty: true };
  const { pageId, rowId, generation, surface, spaceId } = entry;
  if (entry.kind === "board" || entry.kind === "workflow") {
    const { update } = part.content as BoardPart;
    const answer = await request(userId, "/api/command", { action: entry.kind === "board" ? "whiteboard.sync" : "workflow.sync", pageId, generation, update: base64(update) });
    if (answer.ok) return { done: true };
    if (answer.status !== 409 || !("refused" in answer.result)) return answer.result;
    // Locked, or replaced by another generation it can not be merged into?
    const page = await request(userId, `/api/pages/${pageId}`, null);
    const body = page.ok ? (page.body as { whiteboard?: { generation?: string } | null; workflow?: { draft?: { generation?: string } | null } | null }) : null;
    const now = entry.kind === "board" ? body?.whiteboard?.generation : body?.workflow?.draft?.generation;
    return { refused: now && now !== generation ? "replaced" : "readonly" };
  }
  if (entry.kind === "ink") {
    const { base, items } = part.content as InkPart;
    const doc = emptyInk();
    if (items.length) doc.pages[surface!] = items as InkItem[];
    const url = `/api/pages/${pageId}/ink?surface=${encodeURIComponent(surface!)}${rowId ? `&row=${encodeURIComponent(rowId)}` : ""}`;
    const answer = await request(userId, url, { base, doc, knows: ["image"] }, part.rev);
    return answer.ok ? { done: true } : answer.result;
  }
  // An encrypted page: the ciphertext as it is; only a renewed space key
  // needs this device unlocked, to encrypt it anew.
  const sealed = part.content as SealedPart;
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

const store = () => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};
let sending: Promise<void> | null = null;
async function round(userId: string, force: boolean) {
  const notes = store();
  if (!notes || !navigator.onLine || sessionEnded()) return;
  const result = await sendUnsent({
    store: notes,
    userId,
    now: Date.now,
    force,
    stopped: () => !navigator.onLine || sessionEnded(),
    // Made offline and not created yet, or pictures first (components/offline-queue.tsx).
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
    const locks = (navigator as { locks?: LockManager }).locks;
    if (locks) await locks.request(`flowplan:unsent:${userId}`, { ifAvailable: true }, async (lock) => void (lock && (await round(userId, force))));
    else await round(userId, force);
  })()
    .catch(() => {})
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
    const read = (node: unknown): string => {
      if (node instanceof XmlText) return (node.toDelta() as { insert: unknown }[]).map((d) => (typeof d.insert === "string" ? d.insert : "")).join("");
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
export async function discardUnsent(userId: string, page: WaitingPage) {
  const notes = store();
  if (!notes) return;
  for (const e of unsentEntries(notes, userId)) {
    if (!page.keys.includes(e.key) || heldHere(e)) continue;
    await dropEntry(e);
    if (e.kind === "document" && !otherNotes(e.name)) indexedDB.deleteDatabase(e.name);
  }
}

// In the open workspace: sends, and the pages that wait.
export function useUnsentSync(userId: string, titleOf: (pageId: string) => string | undefined, online: boolean) {
  const titles = useRef(titleOf);
  titles.current = titleOf;
  // While rendering: editors of this render keep their notes for this account.
  if (typeof window !== "undefined") setUnsentAccount(userId, (id) => titles.current(id));
  const [waiting, setWaiting] = useState<WaitingPage[]>([]);
  const unlocked = useE2ee().unlocked;
  const look = useCallback(() => {
    const notes = store();
    const next = notes ? waitingPages(unsentEntries(notes, userId), Date.now(), online && navigator.onLine) : [];
    setWaiting((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
  }, [userId, online]);
  useEffect(() => {
    let soon: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      soon ??= setTimeout(() => {
        soon = undefined;
        look();
      }, 1000);
    };
    const other = (e: StorageEvent) => {
      if (e.key === null || isUnsentKey(e.key, userId)) later();
    };
    // Without anything waiting this reads localStorage and asks nothing.
    const send = () => {
      const notes = store();
      if (notes && unsentEntries(notes, userId).length) void sendUnsentNow(userId);
      later();
    };
    void Promise.all([restoreNotes(userId), noteEarlierStores(userId)]).then(send);
    const timer = setInterval(send, EVERY_MS);
    window.addEventListener("online", send);
    window.addEventListener("flowplan:workspace-changed", send);
    window.addEventListener(UNSENT_EVENT, later);
    window.addEventListener("storage", other);
    look();
    return () => {
      clearTimeout(soon);
      clearInterval(timer);
      window.removeEventListener("online", send);
      window.removeEventListener("flowplan:workspace-changed", send);
      window.removeEventListener(UNSENT_EVENT, later);
      window.removeEventListener("storage", other);
    };
  }, [userId, look]);
  // Unlocked here: encrypted changes that waited for the key go now.
  useEffect(() => {
    if (!unlocked) return;
    const notes = store();
    if (notes && unsentEntries(notes, userId).some((e) => e.reason === "key")) void sendUnsentNow(userId, true);
  }, [unlocked, userId]);
  return waiting;
}
