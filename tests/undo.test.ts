// "Rückgängig" (lib/undo.ts, components/toast.tsx): the inverse commands of
// destructive and bulk changes, and the toast that offers them – a button,
// Mod+Z while it shows (not while typing), a live region, about 6 seconds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { placeOf, undoFor, type UndoState } from "../lib/undo";
import type { Bootstrap, Database, Page, Row } from "../lib/types";

const page = (id: string, parent: string | null, extra: Partial<Page> = {}): Page =>
  ({ id, parent_id: parent, space_id: "s", title: id.toUpperCase(), kind: "document", deleted_at: null, position: 0, ...extra }) as Page;
const pages = [page("a", null), page("b", null), page("c", null), page("a1", "a"), page("a2", "a")];
const fields = [
  { id: "title", name: "Name", type: "text" },
  { id: "due", name: "Fällig", type: "date" },
  { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
] as Database["fields"];
const row = (id: string, cells: Record<string, unknown>, version = 1): Row => ({ id, page_id: "db", cells, version }) as Row;
const state = (rows: Row[] = [row("r1", { title: "Eins", due: "2026-11-01", status: "Offen" }), row("r2", { title: "Zwei" })]): UndoState => ({
  boot: { pages, spaces: [{ id: "s" }] } as unknown as Bootstrap,
  data: {
    page: page("db", null, { kind: "database" }),
    database: { page_id: "db", version: 4, fields, views: [] },
    rows,
  },
});

test("a page to the trash comes back with page.restore and reopens", () => {
  const plan = undoFor({ action: "page.delete", pageId: "a" }, state(), "a1")!;
  assert.equal(plan.message, "„A“ in den Papierkorb gelegt");
  assert.deepEqual(plan.commands(state()), [{ action: "page.restore", pageId: "a" }]);
  assert.equal(plan.reopen, "a1", "the open sub-page was trashed with it");
  assert.equal(undoFor({ action: "page.delete", pageId: "b" }, state(), "a")!.reopen, undefined);
  // Several pages: those inside another selected one come back with it.
  const bulk = undoFor({ action: "pages.bulk", operation: "delete", pageIds: ["a", "a1", "c"] }, state())!;
  assert.equal(bulk.message, "3 Seiten in den Papierkorb gelegt");
  assert.deepEqual(bulk.commands(state()), [
    { action: "page.restore", pageId: "a" },
    { action: "page.restore", pageId: "c" },
  ]);
});

test("several archived pages come back together, also when some were skipped", () => {
  const archive = { action: "pages.bulk", workspaceId: "w", operation: "archive", pageIds: ["a", "a1", "c"] };
  const back = [{ action: "pages.bulk", workspaceId: "w", operation: "unarchive", pageIds: ["a", "c"] }];
  const plan = undoFor(archive, state(), null, { count: 2, skipped: 0 })!;
  assert.equal(plan.message, "2 Seiten archiviert");
  assert.deepEqual(plan.commands(state()), back);
  const some = undoFor(archive, state(), null, { count: 1, skipped: 1 })!;
  assert.equal(some.message, "1 Seite archiviert. 1 Seite übersprungen (schreibgeschützt oder ohne Bearbeitungsrechte).");
  assert.deepEqual(some.commands(state()), back);
  // Nothing was archived: the page says why instead of offering undo.
  assert.equal(undoFor(archive, state(), null, { count: 0, skipped: 2 }), null);
});

test("a moved page goes back next to its old neighbour", () => {
  assert.deepEqual(placeOf(pages, "b"), { action: "page.move", pageId: "b", targetId: "a", placement: "after", meta: "auto" });
  assert.deepEqual(placeOf(pages, "a"), { action: "page.move", pageId: "a", targetId: "b", placement: "before", meta: "auto" });
  assert.deepEqual(placeOf([page("x", "p")], "x"), { action: "page.move", pageId: "x", parentId: "p", spaceId: "s", meta: "auto" });
  const plan = undoFor({ action: "page.move", pageId: "a2", targetId: "c", placement: "after", meta: "auto" }, state())!;
  assert.deepEqual(plan.commands(state()), [{ action: "page.move", pageId: "a2", targetId: "a1", placement: "after", meta: "auto" }]);
  // Into another workspace (a space of another workspace): no undo here.
  assert.equal(undoFor({ action: "page.move", pageId: "a", spaceId: "elsewhere", workspaceId: "w" }, state()), null);
  assert.equal(undoFor({ action: "pages.bulk", operation: "move", pageIds: ["b", "c"], parentId: "a" }, state())!.commands(state()).length, 2);
});

test("deleted records come back from the record trash", () => {
  const one = undoFor({ action: "row.delete", pageId: "db", rowId: "r1" }, state())!;
  assert.equal(one.message, "„Eins“ in den Papierkorb gelegt");
  assert.deepEqual(one.commands(state()), [{ action: "row.trash.restore", trashId: "r1" }]);
  const many = undoFor({ action: "rows.bulk", pageId: "db", operation: "delete", rows: [{ id: "r1" }, { id: "r2" }] }, state())!;
  assert.equal(many.message, "2 Einträge in den Papierkorb gelegt");
  assert.equal(many.commands(state()).length, 2);
  assert.equal(undoFor({ action: "rows.bulk", pageId: "db", operation: "duplicate", rows: [{ id: "r1" }] }, state()), null);
});

test("a record titled by a person or a linked record is named in the message (#2081)", () => {
  const named = (type: "person" | "relation", cells: Record<string, unknown>, more: Partial<UndoState["data"]> = {}): UndoState => {
    const s = state([row("r1", { due: "2026-11-01", ...cells })]);
    return {
      boot: { ...s.boot, members: [{ id: "u1", name: "Anna" }] } as unknown as Bootstrap,
      data: { ...s.data!, database: { ...s.data!.database!, fields: [{ id: "who", name: "Wer", type, relationPage: "team" }, fields[1]] as Database["fields"] }, ...more },
    };
  };
  const gone = (s: UndoState) => undoFor({ action: "row.delete", pageId: "db", rowId: "r1" }, s)!.message;
  assert.equal(gone(named("person", { who: "u1" })), "„Anna“ in den Papierkorb gelegt");
  // Somebody who left the workspace, as no title.
  assert.equal(gone(named("person", { who: "u2" })), "Eintrag in den Papierkorb gelegt");
  const team = { related: { team: [row("t1", { name: "Umbau" })] }, relatedSchemas: { team: [{ id: "name", name: "Name", type: "text" }] as Database["fields"] } };
  assert.equal(gone(named("relation", { who: ["t1"] }, team)), "„Umbau“ in den Papierkorb gelegt");
});

test("a bulk edit and a cleared date are put back on the current version", () => {
  const bulk = undoFor(
    { action: "rows.bulk", pageId: "db", operation: "update", rows: [{ id: "r1" }, { id: "r2" }, { id: "r3" }], cells: { status: "Erledigt" } },
    state(),
    null,
    // The old values come with the answer; r3 is not loaded here.
    { previous: [{ id: "r1", version: 2, cells: { status: "Offen" } }, { id: "r2", version: 2, cells: { status: "" } }, { id: "r3", version: 8, cells: { status: "Offen" } }] },
  )!;
  assert.equal(bulk.message, "3 Einträge geändert");
  // After the change and its reload: version 2, or 3 after an automation.
  const after = state([row("r1", { title: "Eins", status: "Erledigt", done: "x" }, 3), row("r2", { title: "Zwei", status: "Erledigt" }, 2)]);
  assert.deepEqual(bulk.commands(after), [
    { action: "row.update", pageId: "db", rowId: "r1", version: 3, base: { status: "Erledigt" }, cells: { status: "Offen" } },
    { action: "row.update", pageId: "db", rowId: "r2", version: 2, base: { status: "Erledigt" }, cells: { status: "" } },
    { action: "row.update", pageId: "db", rowId: "r3", version: 8, base: { status: "Erledigt" }, cells: { status: "Offen" } },
  ]);
  // Someone else changed the value since: the version right after the
  // change makes the server refuse instead of overwriting.
  const changed = state([row("r1", { status: "Offen" }, 5), row("r2", { status: "Erledigt" }, 2)]);
  assert.equal(bulk.commands(changed)[0].version, 2);
  const cleared = undoFor({ action: "row.update", pageId: "db", rowId: "r1", version: 1, cells: { due: null } }, state())!;
  assert.equal(cleared.message, "Datum „Fällig“ entfernt");
  assert.deepEqual(cleared.commands(state([row("r1", { due: null }, 2)])), [
    { action: "row.update", pageId: "db", rowId: "r1", version: 2, cells: { due: "2026-11-01" } },
  ]);
  // Ordinary edits offer no undo (the field shows the change).
  assert.equal(undoFor({ action: "row.update", pageId: "db", rowId: "r1", version: 1, cells: { title: "Neu" } }, state()), null);
});

test("a card moved to another column, a removed property, a resolved comment", () => {
  const move = undoFor({ action: "row.move", pageId: "db", viewId: "v", rowId: "r1", placement: "end", group: { from: '"Offen"', to: '"Erledigt"' } }, state())!;
  assert.equal(move.message, "„Eins“ verschoben");
  assert.deepEqual(move.commands(state([row("r1", { title: "Eins", due: "2026-11-01", status: "Erledigt" }, 2)])), [
    { action: "row.update", pageId: "db", rowId: "r1", version: 2, cells: { status: "Offen" } },
  ]);
  assert.equal(undoFor({ action: "row.move", pageId: "db", viewId: "v", rowId: "r1", placement: "end" }, state()), null, "order only");
  const removed = undoFor({ action: "database.update", pageId: "db", version: 4, fields: fields.slice(0, 2), views: [] }, state())!;
  assert.equal(removed.message, "Eigenschaft „Status“ entfernt");
  const now = state();
  now.data!.database!.version = 5;
  // The values come back from the version kept before the removal.
  assert.deepEqual(removed.commands(now), [{ action: "database.update", pageId: "db", version: 5, fields, views: [], restoreValues: true }]);
  assert.equal(undoFor({ action: "database.update", pageId: "db", version: 4, fields, views: [] }, state()), null, "nothing removed");
  const resolved = undoFor({ action: "comment.resolve", pageId: "db", commentId: "c", resolved: true }, state())!;
  assert.deepEqual(resolved.commands(state()), [{ action: "comment.resolve", pageId: "db", commentId: "c", resolved: false }]);
  assert.equal(undoFor({ action: "comment.resolve", pageId: "db", commentId: "c", resolved: false }, state()), null);
});

// ---------------------------------------------------------------- the toast
const win = new Window();
Object.assign(globalThis, {
  window: win,
  EventTarget: win.EventTarget,
  document: win.document,
  HTMLElement: win.HTMLElement,
  Element: win.Element,
  Node: win.Node,
  KeyboardEvent: win.KeyboardEvent,
});
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(win as unknown as { matchMedia: unknown }).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
(globalThis as unknown as { matchMedia: unknown }).matchMedia = (win as unknown as { matchMedia: unknown }).matchMedia;
const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { Toaster, showToast, showUndo, dismissToast, undoShownSince, toastSerial } = await import("../components/toast");
const { isMacPlatform } = await import("../lib/keymap");
const mod = isMacPlatform() ? { metaKey: true } : { ctrlKey: true };
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const press = (target: EventTarget, init: { key: string; code: string; ctrlKey?: boolean; metaKey?: boolean }) =>
  target.dispatchEvent(new win.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }) as unknown as Event);

test("the undo toast: a focusable button, Mod+Z, live regions, not while typing", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(React.createElement(Toaster)));
  // Rendered into <body>, outside the (possibly inert) shell (#683).
  const polite = document.body.querySelector('[aria-live="polite"]')!,
    assertive = document.body.querySelector('[aria-live="assertive"]')!;
  assert.ok(polite && assertive, "both live regions exist before any toast");
  assert.equal(polite.parentElement, document.body);
  assert.ok(!host.contains(polite));

  let undone = 0;
  const since = toastSerial();
  act(() => void showUndo("„Notizen“ in den Papierkorb gelegt", () => void undone++));
  assert.ok(undoShownSince(since));
  assert.match(polite.textContent || "", /„Notizen“ in den Papierkorb gelegt/);
  const button = [...polite.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Rückgängig"))!;
  assert.ok(button, "a real button – reachable with Tab");
  assert.match(button.getAttribute("aria-keyshortcuts") || "", /Z$/);
  // Mod+Z in a text field belongs to the field.
  const input = document.createElement("input");
  document.body.append(input);
  input.focus();
  act(() => void press(input, { key: "z", code: "KeyZ", ...mod }));
  assert.equal(undone, 0);
  input.blur();
  act(() => void press(document.body, { key: "z", code: "KeyZ", ...mod }));
  assert.equal(undone, 1, "Mod+Z takes the change back");
  assert.equal(polite.textContent, "", "and the toast goes");
  // Pressing again does nothing more.
  act(() => void press(document.body, { key: "z", code: "KeyZ", ...mod }));
  assert.equal(undone, 1);

  // The button does the same; only once.
  act(() => void showUndo("2 Einträge geändert", () => void undone++));
  const again = [...polite.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Rückgängig"))!;
  act(() => (again as unknown as HTMLElement).click());
  assert.equal(undone, 2);

  // Errors go to the assertive region; a toast goes after its time.
  act(() => void showToast({ text: "Nicht gespeichert", tone: "error", duration: 30 }));
  assert.match(assertive.textContent || "", /Nicht gespeichert/);
  assert.equal(polite.textContent, "");
  await act(() => sleep(80));
  assert.equal(assertive.textContent, "");
  // Dismissed by hand.
  act(() => void showToast({ text: "x", tone: "undo", action: { label: "Rückgängig", run: () => {} } }));
  assert.match(polite.textContent || "", /x/);
  act(() => dismissToast());
  assert.equal(polite.textContent, "");
  act(() => root.unmount());
});

// What "Rückgängig" runs (components/run-undo.ts).
test("several steps go as one request; what could not be taken back is said", async () => {
  const { runUndo } = await import("../components/run-undo");
  const { ApiError } = await import("../components/ui");
  const { currentToast } = await import("../components/toast");
  const steps = (n: number) => Array.from({ length: n }, (_, i) => ({ action: "row.trash.restore", trashId: `r${i}` }));
  const sent: Record<string, unknown>[] = [];
  const through = async (command: Record<string, unknown>) => void sent.push(command);
  await runUndo(steps(1), through);
  assert.deepEqual(sent, steps(1), "one as it is");
  sent.length = 0;
  await runUndo(steps(3), through);
  assert.deepEqual(sent, [{ action: "undo.batch", steps: steps(3) }]);
  assert.equal(currentToast()?.text, "Rückgängig gemacht");
  assert.equal(currentToast()?.detail, undefined);
  // More than the server takes at once: in parts. One that is refused as a
  // whole does not stop the next.
  const sizes: number[] = [];
  await runUndo(steps(1100), async (command) => {
    sizes.push((command.steps as unknown[]).length);
    if (sizes.length === 2) throw new ApiError("Eintrag nicht im Papierkorb.", 404);
    return sizes.length === 1 ? { done: 498, skipped: 2, reason: "Datensatz wurde geändert. Bitte neu laden." } : { done: 100, skipped: 0 };
  });
  assert.deepEqual(sizes, [500, 500, 100]);
  assert.match(currentToast()!.detail!, /^Bei 502 hat es nicht geklappt: Datensatz wurde geändert/);
  // Nothing at all, or no answer: the error is the caller's to show.
  await assert.rejects(runUndo(steps(2), async () => { throw new ApiError("Nein.", 403); }), /Nein/);
  await assert.rejects(runUndo(steps(2), async () => { throw new TypeError("fetch failed"); }), /fetch failed/);
  // Steps of other kinds stay single commands, in their order.
  sent.length = 0;
  const mixed = [{ action: "row.snapshot.restore" }, { action: "row.update" }];
  await runUndo(mixed, through);
  assert.deepEqual(sent, mixed);
});
test("a longer undo says that it runs until it is through", async () => {
  const { runUndo } = await import("../components/run-undo");
  const { currentToast } = await import("../components/toast");
  let done = () => {};
  const running = runUndo([{ action: "page.restore" }, { action: "page.restore" }], () => new Promise<void>((resolve) => (done = resolve)));
  await sleep(50);
  assert.notEqual(currentToast()?.text, "Wird zurückgenommen …", "not for a short one");
  await sleep(500);
  assert.equal(currentToast()?.text, "Wird zurückgenommen …");
  done();
  await running;
  assert.equal(currentToast()?.text, "Rückgängig gemacht");
  dismissToast();
  assert.equal(currentToast(), null, "the message of the running one does not come back");
});
