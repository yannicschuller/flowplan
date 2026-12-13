import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import { DEFAULT_PAPER } from "../modules/shared/notebook-paper";
import { emptyInk } from "../modules/shared/ink/model";
import { addChunk, pendingSessions, removeSession, saveSession } from "../modules/notebooks/ui/audio-store";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "en";
win.localStorage.setItem("flowplan-notebook-thumbs", "1");
const browser = {
  window: win, document: win.document, navigator: win.navigator, location: win.location,
  localStorage: win.localStorage, sessionStorage: win.sessionStorage, HTMLElement: win.HTMLElement,
  Element: win.Element, Node: win.Node, ResizeObserver: win.ResizeObserver, MutationObserver: win.MutationObserver,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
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
after(() => hooks.deregister());
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { default: NotebookView } = await import("../modules/notebooks/ui/notebook-view");
const sheets = ["one", "two"].map((id, position) => ({ id, position, paper: {}, background: null, ink: emptyInk(), version: 0 }));
const notebook = { paper: DEFAULT_PAPER, sheets, canEdit: true };
const info = { canEdit: true, room: null, recordings: [], chunkBytes: 4096 };

async function mount(t: TestContext, respond: (url: string, init: RequestInit) => Promise<Response>) {
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/recordings") && !init.body) return Response.json(info);
    return respond(url, init);
  });
  const errors: string[] = [];
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const unmount = async () => {
    if (!host.isConnected) return;
    await act(async () => root.unmount());
    host.remove();
  };
  t.after(unmount);
  await act(async () => root.render(createElement(NotebookView, {
    pageId: "page", userId: "owner", editable: true, title: "Book", notebook,
    onError: (message) => { errors.push(message); },
  })));
  return { errors, unmount };
}

async function click(selector: string) {
  const button = document.querySelector<HTMLButtonElement>(selector);
  assert.ok(button, selector);
  await act(async () => button.click());
}

test("a rejected bookmark rolls back without removing another pending bookmark", async (t) => {
  const first = Promise.withResolvers<Response>();
  const second = Promise.withResolvers<Response>();
  const { errors } = await mount(t, async (url, init) => {
    if (url !== "/api/command") return Response.json([]);
    const command = JSON.parse(String(init.body));
    assert.equal(command.action, "notebook.sheet.meta");
    return command.sheetIds[0] === "one" ? first.promise : second.promise;
  });
  for (const index of [1, 2]) {
    await click(".notebook-thumb:nth-child(" + index + ") .notebook-thumb-more > button");
    await click(".notebook-thumb-more [role=menuitem]");
  }
  assert.equal(document.querySelectorAll(".notebook-thumb .notebook-ribbon").length, 2);
  await act(async () => first.reject(new Error("Save failed")));
  assert.deepEqual(errors, ["Save failed"]);
  assert.equal(document.querySelectorAll(".notebook-thumb .notebook-ribbon").length, 1);
  assert.ok(document.querySelector(".notebook-thumb:nth-child(2) .notebook-ribbon"));
  await act(async () => second.reject(new DOMException("Cancelled", "AbortError")));
  assert.deepEqual(errors, ["Save failed"]);
  assert.equal(document.querySelectorAll(".notebook-thumb .notebook-ribbon").length, 0);
});

test("a refused restore keeps Undo available until the sheet is restored", async (t) => {
  const commands: string[] = [];
  const { errors } = await mount(t, async (url, init) => {
    if (url !== "/api/command") return Response.json([]);
    const command = JSON.parse(String(init.body));
    commands.push(command.action);
    if (command.action === "notebook.sheet.delete")
      return Response.json({ ...notebook, sheets: [sheets[1]], trashed: ["trash"] });
    assert.deepEqual(command.trashIds, ["trash"]);
    if (commands.length === 2) throw new Error("Restore failed");
    return Response.json({ ...notebook, created: ["one"] });
  });
  await click(".notebook-thumb-more > button");
  await click(".notebook-thumb-more .danger");
  assert.equal(document.querySelectorAll(".notebook-sheet").length, 1);
  await click(".notebook-notice .text-button");
  assert.deepEqual(errors, ["Restore failed"]);
  await click(".notebook-notice .text-button");
  assert.deepEqual(commands, ["notebook.sheet.delete", "notebook.trash.restore", "notebook.trash.restore"]);
  assert.equal(document.querySelectorAll(".notebook-sheet").length, 2);
  assert.equal(document.querySelector(".notebook-notice .text-button"), null);
});

function microphone(t: TestContext) {
  class Recorder {
    static isTypeSupported() { return true; }
    start() { throw new Error("Recorder unavailable"); }
  }
  let stopped = 0;
  const stream = { getAudioTracks: () => [], getTracks: () => [{ stop: () => { stopped++; } }] };
  const permission = Promise.withResolvers<typeof stream>();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "MediaRecorder");
  Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: Recorder });
  Object.defineProperty(win, "isSecureContext", { configurable: true, value: true });
  Object.defineProperty(win.navigator, "mediaDevices", { configurable: true, value: { getUserMedia: () => permission.promise } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "MediaRecorder", previous);
    else Reflect.deleteProperty(globalThis, "MediaRecorder");
    Reflect.deleteProperty(win, "isSecureContext");
    Reflect.deleteProperty(win.navigator, "mediaDevices");
  });
  return { grant: () => permission.resolve(stream), stopped: () => stopped };
}

test("leaving while microphone permission is pending releases a late stream", async (t) => {
  const mic = microphone(t);
  const { unmount, errors } = await mount(t, async () => Response.json([]));
  await click(".notebook-audio-button");
  await click(".notebook-audio-record");
  assert.ok(document.querySelector(".notebook-audio-bar[role=status]"));
  await unmount();
  await act(async () => mic.grant());
  assert.equal(mic.stopped(), 1);
  assert.deepEqual(errors, []);
});

test("a recorder that fails to start releases the microphone and permits retry", async (t) => {
  const mic = microphone(t);
  mic.grant();
  const { errors } = await mount(t, async () => Response.json([]));
  await click(".notebook-audio-button");
  await click(".notebook-audio-record");
  assert.deepEqual(errors, ["Recorder unavailable"]);
  assert.equal(mic.stopped(), 1);
  assert.deepEqual(await pendingSessions("owner", "page"), []);
  await click(".notebook-audio-button");
  await click(".notebook-audio-record");
  assert.equal(mic.stopped(), 2);
  assert.deepEqual(errors, ["Recorder unavailable", "Recorder unavailable"]);
});

test("an interrupted recording stays on the device until the server confirms the upload", async (t) => {
  const session = await addChunk({
    id: "pending", pageId: "page", userId: "owner", mime: "audio/webm", name: "Note",
    startedAt: 1, updatedAt: 1, bytes: 0, chunks: 0, durationMs: 1000, state: "stopped",
  }, new Blob(["audio"]));
  t.after(() => removeSession(session.id));
  let complete = false;
  const { errors } = await mount(t, async (url) => {
    if (url.endsWith("?upload=pending")) {
      if (!complete) return Response.json({ error: "Upload refused" }, { status: 403 });
      return Response.json({ size: session.bytes, finished: true, recording: { ...session, fileId: "file", createdAt: 1 } });
    }
    return Response.json([]);
  });
  await click(".notebook-audio-bar .primary");
  assert.ok(document.querySelector(".notebook-audio-bar[role=alert]"));
  assert.deepEqual(await pendingSessions("owner", "page"), [session]);
  complete = true;
  await click(".notebook-audio-bar[role=alert] button");
  assert.deepEqual(await pendingSessions("owner", "page"), []);
  assert.equal(document.querySelector(".notebook-audio-bar"), null);
  assert.deepEqual(errors, []);
});

test("missing local audio chunks cannot finalize a partial upload as saved", async (t) => {
  const session = {
    id: "incomplete", pageId: "page", userId: "owner", mime: "audio/webm", name: "Note",
    startedAt: 1, updatedAt: 1, bytes: 800, chunks: 2, durationMs: 1000, state: "stopped" as const,
  };
  await saveSession(session);
  t.after(() => removeSession(session.id));
  const writes: string[] = [];
  await mount(t, async (url, init) => {
    if (init.body) writes.push(url);
    return Response.json({ size: 400, finished: false });
  });
  await click(".notebook-audio-bar .primary");
  assert.deepEqual(writes, []);
  assert.ok(document.querySelector(".notebook-audio-bar[role=alert]"));
  assert.deepEqual(await pendingSessions("owner", "page"), [session]);
});
