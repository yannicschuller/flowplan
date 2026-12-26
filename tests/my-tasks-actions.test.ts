import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test, type TestContext } from "node:test";
import { Window, type Response as BrowserResponse } from "happy-dom";
import type { Task, Personal } from "../modules/tasks/ui/my-tasks-data";
import type { PageReminder } from "../modules/notifications/page-reminders";
import type { AddResult } from "../modules/tasks/ui/my-tasks-add";
import { readRecent, type MoveTarget } from "../modules/database-model/move-targets";

const task = { pageId: "notes", rowId: null, index: 0, text: "Plan", checked: false, assigned: true, due: null, title: "Notes", icon: "" };
type TaskResponse =
  | { tasks: Task[]; personal?: Personal }
  | { error: string }
  | { ok: boolean }
  | { targets: MoveTarget[] }
  | { done: number; skipped: number; undo: { kind: string }[] }
  | { databases: { id: string; title: string; icon: string; space: string }[]; target: Personal["target"] }
  | { target: Personal["target"] }
  | AddResult;
let reminders: PageReminder[] = [];
const pending: { action: string; body: string; respond: (data: TaskResponse, code: number) => void }[] = [];
const win = new Window({
  url: "https://flowplan.test/",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest({ request, window }) {
      const body = await request.text();
      const action = body ? JSON.parse(body).action : new URL(request.url).pathname;
      if (action === "pageReminder.list") return window.Response.json({ reminders });
      if (action === "tasks.seen") return window.Response.json({});
      return new Promise<BrowserResponse>((resolve) => {
        pending.push({ action, body, respond: (data, code) => resolve(window.Response.json(data, { status: code })) });
      });
    },
  } } },
});
win.document.documentElement.lang = "en";
const browser = {
  window: win, document: win.document, location: win.location, localStorage: win.localStorage,
  fetch: win.fetch.bind(win), Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement,
  HTMLInputElement: win.HTMLInputElement, HTMLSelectElement: win.HTMLSelectElement, HTMLOptGroupElement: win.HTMLOptGroupElement,
  Event: win.Event, CustomEvent: win.CustomEvent, MouseEvent: win.MouseEvent, KeyboardEvent: win.KeyboardEvent,
  PointerEvent: win.PointerEvent, FocusEvent: win.FocusEvent, MutationObserver: win.MutationObserver,
  ResizeObserver: win.ResizeObserver, CSS: win.CSS, getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win), cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [name, value] of Object.entries(browser)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else Reflect.deleteProperty(globalThis, name);
  });
}
after(() => win.happyDOM.close());
const hooks = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { notifyManager } = await import("@tanstack/react-query");
const { QueryBoundary } = await import("../modules/ui/ui/query-boundary");
const { currentToast, dismissToast } = await import("../modules/ui/ui/toast");
const { MyTasks } = await import("../modules/tasks/ui/my-tasks");
hooks.deregister();

async function answer(action: string, data: TaskResponse, code = 200) {
  const request = pending.shift();
  assert.equal(request?.action, action);
  assert.ok(request);
  await act(async () => request.respond(data, code));
  if (action === "/api/tasks/targets") {
    await act(async () => new Promise<void>((resolve) => notifyManager.schedule(resolve)));
  }
  return request.body;
}

async function mount(t: TestContext, target: Personal["target"] = { kind: "page" }) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const errors: string[] = [];
  let changes = 0;
  localStorage.setItem("flowplan.myTasks.filters", JSON.stringify({ source: "documents", done: true }));
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    dismissToast();
    reminders = [];
    localStorage.clear();
    assert.deepEqual(pending.splice(0).map((r) => r.action), []);
  });
  await act(async () => root.render(h(QueryBoundary, {
    accountId: "member",
    children: h(MyTasks, {
      workspaceId: "work", onOpen() {}, onError: (message) => errors.push(message), onChanged: () => { changes++; },
    }),
  })));
  await answer("/api/tasks", { tasks: [task], personal: { pageId: "notes", pageTitle: "Tasks", canAdd: true, target } });
  return { host, errors, changes: () => changes };
}

test("a refused tick rolls back, retry offers undo and undo reloads the original task", async (t) => {
  const { host, errors, changes } = await mount(t);
  const tick = () => {
    const field = host.querySelector<HTMLInputElement>("li[data-task-key] input[type=checkbox]");
    assert.ok(field, host.textContent);
    return field;
  };
  await act(async () => tick().click());
  assert.equal(tick().checked, true);
  const first = await answer("tasks.batch", { error: "Conflict" }, 409);
  const target = { pageId: "notes", rowId: null, index: 0, text: "Plan" };
  assert.deepEqual(JSON.parse(first).items, [{ kind: "task", ...target }]);
  assert.equal(JSON.parse(first).op.kind, "done");
  assert.equal(tick().checked, false);
  assert.deepEqual(errors, ["Conflict"]);
  assert.equal(currentToast(), null);
  await act(async () => tick().click());
  await answer("tasks.batch", { done: 0, skipped: 1, undo: [] });
  assert.equal(tick().checked, false);
  assert.equal(errors.length, 2);
  assert.equal(currentToast(), null);
  await act(async () => tick().click());
  const steps = [{ kind: "task.update", ...target, status: "open" }];
  const retry = await answer("tasks.batch", { done: 1, skipped: 0, undo: steps });
  assert.equal(retry, first);
  assert.equal(changes(), 0);
  await answer("/api/tasks", { tasks: [{ ...task, checked: true }] });
  assert.equal(changes(), 1);
  const undo = currentToast()?.action;
  assert.ok(undo);
  await act(async () => undo.run());
  const body = await answer("tasks.batch.undo", { ok: true });
  assert.deepEqual(JSON.parse(body).undo, [{ kind: "task.update", pageId: "notes", rowId: null, index: 0, text: "Plan", status: "open" }]);
  await answer("/api/tasks", { tasks: [task] });
  assert.equal(tick().checked, false);
  assert.equal(changes(), 2);
});

test("a failed batch move keeps the selection and only a successful retry adds a recent destination", async (t) => {
  const { host, errors } = await mount(t);
  const row = host.querySelector("li[data-task-key]");
  assert.ok(row);
  await act(async () => {
    row.dispatchEvent(new MouseEvent("click", { ctrlKey: true, bubbles: true, cancelable: true }));
  });
  const open = [...host.querySelectorAll(".my-tasks-bulk button")].find((b) => b.textContent.includes("Move to page"));
  assert.ok(open instanceof HTMLElement, host.textContent);
  await act(async () => open.click());
  await answer("task.moveTargets", { targets: [{ value: "page:dest", kind: "page", level: 0, path: [], label: "Next" }] });
  const option = document.querySelector<HTMLElement>(".move-target-option");
  assert.ok(option, document.body.textContent);
  await act(async () => option.click());
  const move = document.querySelector<HTMLButtonElement>(".my-task-move-modal button.primary");
  assert.ok(move);
  await act(async () => move.click());
  assert.equal(move.disabled, true);
  const first = await answer("tasks.batch", { error: "Locked" }, 409);
  assert.deepEqual(errors, ["Locked"]);
  assert.equal(move.disabled, false);
  assert.deepEqual(readRecent("work"), []);
  await act(async () => move.click());
  const retry = await answer("tasks.batch", { done: 1, skipped: 0, undo: [{ kind: "task.move.undo" }] });
  assert.equal(retry, first);
  await answer("/api/tasks", { tasks: [] });
  assert.deepEqual(readRecent("work"), ["page:dest"]);
  assert.equal(currentToast()?.tone, "undo");
  assert.equal(host.querySelector(".my-tasks-bulk"), null);
});

test("failed add keeps the draft, retry reports the missing database and reloads the personal page", async (t) => {
  const { host, errors, changes } = await mount(t, { kind: "database", id: "old", title: "Old board", icon: "", problem: null });
  const input = host.querySelector<HTMLInputElement>(".my-tasks-add input[type=text]");
  assert.ok(input);
  await act(async () => {
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!.call(input, "New entry");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const submit = () => act(async () => {
    input.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await submit();
  assert.equal(input.disabled, true);
  const original = await answer("task.add", { error: "Try later" }, 409);
  assert.deepEqual(errors, ["Try later"]);
  assert.equal(input.value, "New entry");
  assert.equal(input.disabled, false);
  await submit();
  const retry = await answer("task.add", { target: "page", fallback: "missing" });
  assert.equal(JSON.parse(retry).text, JSON.parse(original).text);
  assert.equal(input.value, "");
  assert.match(host.textContent, /Old board.*no longer exists.*Tasks/);
  await answer("/api/tasks", { tasks: [task, { ...task, index: 1, text: "New entry" }] });
  assert.equal(input.disabled, false);
  assert.equal(changes(), 1);
});

test("Alt+Down retries a failed target read and never selects an unconfirmed destination", async (t) => {
  const { host, errors } = await mount(t);
  const input = host.querySelector<HTMLInputElement>(".my-tasks-add input[type=text]");
  assert.ok(input);
  const cycle = () => act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true }));
  });
  await cycle();
  await answer("/api/tasks/targets", { error: "Read failed" }, 409);
  assert.deepEqual(errors, ["Read failed"]);
  assert.equal(pending.length, 0);
  await cycle();
  const board = { id: "board", title: "New board", icon: "", space: "Team" };
  await answer("/api/tasks/targets", { databases: [board], target: { kind: "page" } });
  await answer("task.target", { error: "Write failed" }, 409);
  assert.deepEqual(errors, ["Read failed", "Write failed"]);
  assert.doesNotMatch(host.textContent, /New board/);
  await cycle();
  const saved = await answer("task.target", { target: { kind: "database", ...board, problem: null } });
  assert.equal(JSON.parse(saved).databaseId, "board");
  assert.match(host.textContent, /New board/);
});

test("a refused reminder deletion restores the row and retry removes it", async (t) => {
  reminders = [{
    id: "alarm", workspaceId: "work", pageId: "notes", rowId: null, title: "Notes",
    note: "Review", icon: "", at: "2030-06-01T12:00:00Z", timeZone: "UTC",
  }];
  const { host, errors } = await mount(t);
  const remove = () => act(async () => {
    const button = host.querySelector<HTMLButtonElement>('.my-reminders button[aria-label^="Delete"]');
    assert.ok(button, host.textContent);
    button.click();
  });
  await remove();
  assert.equal(host.querySelector(".my-reminders"), null);
  await answer("pageReminder.delete", { error: "Refused" }, 409);
  assert.deepEqual(errors, ["Refused"]);
  assert.match(host.textContent, /Review/);
  await remove();
  reminders = [];
  const body = await answer("pageReminder.delete", { ok: true });
  assert.equal(JSON.parse(body).id, "alarm");
  assert.equal(host.querySelector(".my-reminders"), null);
});

test("a target picker load failure offers retry without submitting the form or dropping the missing target", async (t) => {
  const target = { kind: "database", id: "old", title: "Old board", icon: "", problem: "missing" } as const;
  const { host, errors } = await mount(t, target);
  const chip = host.querySelector<HTMLButtonElement>(".my-tasks-target > button");
  assert.ok(chip);
  await act(async () => chip.click());
  await answer("/api/tasks/targets", { error: "Unavailable" }, 409);
  assert.deepEqual(errors, ["Unavailable"]);
  const retry = host.querySelector<HTMLButtonElement>(".my-tasks-target-panel button");
  assert.ok(retry, host.textContent);
  assert.equal(retry.type, "button");
  assert.equal(retry.textContent, "Retry");
  await act(async () => retry.click());
  await answer("/api/tasks/targets", { databases: [{ id: "new", title: "New board", icon: "", space: "Team" }], target });
  const panel = host.querySelector(".my-tasks-target-panel");
  assert.ok(panel);
  assert.match(panel.textContent, /New board/);
  assert.match(panel.textContent, /Old board/);
  assert.equal(chip.textContent, "Old board");
});
