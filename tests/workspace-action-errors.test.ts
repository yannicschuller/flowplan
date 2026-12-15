import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { offlineEntryById, offlineEntryCommand, offlineEntryHasText, withoutOfflineEntry } from "../modules/journal/journal-offline";
import { isSidebarToolId, setSidebarToolShown } from "../modules/shared/sidebar-tools-pref";
import { hiddenSidebarTools, saveHiddenSidebarTools, setHiddenSidebarToolsFromServer } from "../modules/ui/sidebar-tools-pref-client";
import { idempotencyKeyOf, keyed } from "../modules/platform/idempotency-key";

const source = ["modules/app-shell/ui/workspace-app.tsx", "modules/app-shell/ui/background-tasks.ts", "modules/app-shell/ui/use-offline-journal.ts"].map((file) => readFileSync(file, "utf8")).join("\n");
function section(start: string, end: string) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, start);
  return stripTypeScriptTypes(source.slice(from, to).replace(/^export /gm, ""));
}

const actionsCode = [
  section("function runWorkspaceAction(", "const preloadFailed ="),
  section("const refreshFailed =", "\n"),
].join("\n");

test("workspace events return immediately, report a rejection once and keep cancellation and offline refresh quiet", async () => {
  const reports: Error[] = [];
  const warnings: string[][] = [];
  const actions: { runWorkspaceAction: (task: Promise<unknown>) => void; refreshFailed: (cause: Error) => void } =
    runInNewContext(actionsCode + "\n({ runWorkspaceAction, refreshFailed })", {
      Error, reportError: (error: Error) => reports.push(error),
      deviceOffline: () => false, isTransient: (cause: Error) => cause instanceof TypeError,
      console: { warn: (...args: string[]) => warnings.push(args) },
    });
  const failure = new Error("Private page title");
  const cancelled = new DOMException("cancelled", "AbortError");
  const save = Promise.withResolvers<void>();
  assert.equal(actions.runWorkspaceAction(save.promise), undefined);
  actions.runWorkspaceAction(Promise.reject(cancelled));
  actions.runWorkspaceAction(Promise.resolve(null));
  assert.equal(reports.length, 0);
  save.reject(failure);
  await Promise.resolve();
  assert.deepEqual(reports, [failure]);
  actions.refreshFailed(cancelled);
  actions.refreshFailed(new TypeError("offline"));
  assert.deepEqual(warnings, []);
  actions.refreshFailed(failure);
  assert.deepEqual(warnings, [["Workspace background task failed", "refresh"]]);
});

test("undoing a hidden tool rolls back and reports the rejected settings save", async (t) => {
  const before = hiddenSidebarTools();
  t.after(() => setHiddenSidebarToolsFromServer(before));
  setHiddenSidebarToolsFromServer([]);
  const failure = new Error("Save refused");
  const offered = Promise.withResolvers<() => void>();
  const reported = Promise.withResolvers<Error>();
  const code = section("const saveSidebarTools =", "const customizeSidebarTools =");
  const hide: (id: string) => void = runInNewContext(actionsCode + "\n" + code + "\nhideSidebarTool", {
    Error, hiddenSidebarTools, saveHiddenSidebarTools, setSidebarToolShown, isSidebarToolId,
    sidebarTools: [], t: (text: string) => text, notifyError: assert.fail,
    showUndo: (_text: string, undo: () => void) => offered.resolve(undo),
    reportError: reported.resolve,
    mutate: async ({ show }: { show: string[] }) => {
      if (show.includes("graph")) throw failure;
      return { hidden: ["graph"] };
    },
  });
  hide("graph");
  const undo = await offered.promise;
  assert.deepEqual(hiddenSidebarTools(), ["graph"]);
  assert.equal(undo(), undefined);
  assert.deepEqual(hiddenSidebarTools(), []);
  assert.equal(await reported.promise, failure);
  assert.deepEqual(hiddenSidebarTools(), ["graph"]);
});

test("offline journal shares one save, releases a rejected attempt and keeps edits made during retry", async () => {
  const entry = { id: "draft", journalId: "journal", date: "2026-12-12", html: "first", key: "first-key", at: 1 };
  let entries = [entry];
  const keys: (string | undefined)[] = [];
  let reads = 0;
  let refreshes = 0;
  const code = section("const offlineFlushes =", "// Every entry written offline");
  const flush: (id: string) => Promise<string | null> = runInNewContext(code + "\nflushOfflineDay", {
    useRef: <T>(current: T) => ({ current }), useCallback: <T>(fn: T) => fn,
    currentId: { current: null }, bootRef: { current: { workspace: { id: "workspace" }, user: { id: "user" } } },
    dataRef: { current: null }, html: { current: "" }, screenRef: { current: null }, openPageRef: { current: assert.fail },
    readOfflineJournal() {
      if (++reads === 1) throw new Error("read failed");
      return entries;
    },
    writeOfflineJournal(next: typeof entries) { entries = next; },
    offlineEntryById, offlineEntryCommand, offlineEntryHasText, withoutOfflineEntry, keyed,
    localDay: () => entry.date, localZone: () => "UTC",
    api: async (_url: string, body: ReturnType<typeof offlineEntryCommand>) => {
      keys.push(idempotencyKeyOf(body));
      return { dayId: "saved" };
    },
    keepOfflineText: assert.fail, refreshInBackground: () => { refreshes++; }, notify: assert.fail, t: assert.fail,
  });
  const first = flush(entry.id);
  assert.equal(flush(entry.id), first);
  await assert.rejects(first, /read failed/);
  assert.deepEqual(entries, [entry]);
  const retry = flush(entry.id);
  assert.equal(flush(entry.id), retry);
  const newer = { ...entry, html: "second", key: "second-key" };
  entries = [newer];
  assert.equal(await retry, "saved");
  assert.deepEqual(entries, [newer]);
  assert.equal(await flush(entry.id), "saved");
  assert.equal(entries.length, 0);
  assert.deepEqual(keys, [entry.key, newer.key]);
  assert.equal(refreshes, 2);
});
