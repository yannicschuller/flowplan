import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import { MAX_CELL_FILES } from "../modules/database-model/file-cells";
import type { Field, Row } from "../modules/shared/types";
import type { ShownError } from "../modules/ui/ui/ui";

const win = new Window({ url: "https://flowplan.test/" });
const browser = {
  window: win, document: win.document, HTMLElement: win.HTMLElement, Element: win.Element,
  HTMLInputElement: win.HTMLInputElement, IS_REACT_ACT_ENVIRONMENT: true,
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

const { act, createElement: h, StrictMode } = await import("react");
const { createRoot } = await import("react-dom/client");
const styles = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { CellInput } = await import("../modules/databases/ui/cell-input");
styles.deregister();
const { InlineCellEditor } = await import("../modules/databases/ui/inline-cell-editor");
const { setErrorToaster } = await import("../modules/ui/ui/ui");

type Props = React.ComponentProps<typeof CellInput>;

function editor(t: TestContext, field: Field) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const errors: ShownError[] = [];
  const stop = setErrorToaster((view) => errors.push(view));
  const close = () => act(async () => root.render(null));
  t.after(async () => {
    await act(async () => root.unmount());
    stop();
    host.remove();
  });
  const show = (value: Props["value"], onChange: Props["onChange"], extra: Partial<Props> = {}, inline = false) =>
    act(async () => {
      const cell = h(CellInput, { field, value, onChange, members: [], related: {}, ...extra });
      root.render(h(StrictMode, null, inline ? h(InlineCellEditor, { children: cell, onClose: () => root.render(null) }) : cell));
    });
  const input = (selector = "input") => {
    const node = host.querySelector<HTMLInputElement>(selector);
    assert.ok(node);
    return node;
  };
  const edit = (text: string, el = input()) => act(async () => {
    el.focus();
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!.call(el, text);
    el.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  const key = (key: string, isComposing = false, el = input()) => act(async () => {
    el.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, isComposing }));
  });
  return { host, errors, show, close, edit, input, key };
}

test("a pending alias edit survives equivalent props and IME Enter, then closes with the latest callback", async (t) => {
  const { show, input, edit, key, close, errors } = editor(t, { id: "a", name: "Aliases", type: "aliases" });
  const saved: unknown[] = [];
  await show(["A"], () => assert.fail("stale callback"));
  await edit("A, 東京");
  const el = input();
  el.setSelectionRange(3, 4);
  await show(["A"], async (value) => {
    saved.push(value);
    throw new Error("save failed");
  });
  assert.equal(input(), el);
  assert.deepEqual([el.selectionStart, el.selectionEnd], [3, 4]);
  await key("Enter", true);
  assert.deepEqual(saved, []);
  await close();
  assert.deepEqual(saved, [["A", "東京"]]);
  assert.equal(errors.length, 1);
});

test("an earlier save's echo cannot erase a newer draft, and inline Escape drops it", async (t) => {
  const { show, edit, key, input, close } = editor(t, { id: "t", name: "Title", type: "text" });
  const saved: unknown[] = [];
  const save: Props["onChange"] = (v) => { saved.push(v); };
  await show("old", save, {}, true);
  await edit("first");
  await key("Enter");
  await edit("second");
  await show("first", save, {}, true);
  assert.equal(input().value, "second");
  await key("Escape");
  await close();
  assert.deepEqual(saved, ["first"]);
});

test("checklist additions clear immediately even when a void callback returns a value", async (t) => {
  const { show, edit, input, errors } = editor(t, { id: "c", name: "List", type: "checklist" });
  const saved: unknown[] = [];
  for (const result of [undefined, 1, { saved: true }]) {
    const save: (value: Props["value"]) => void = (value) => {
      saved.push(value);
      return result;
    };
    await show([], save);
    await edit("item");
    const el = input();
    await act(async () => {
      el.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      assert.equal(el.value, "");
      assert.equal(el.readOnly, false);
    });
  }
  assert.deepEqual(saved, Array(3).fill([{ text: "item", done: false }]));
  assert.deepEqual(errors, []);
});

test("a rejected checklist save from another realm reports once and keeps the draft", async (t) => {
  const { show, edit, input, key, errors, close } = editor(t, { id: "c", name: "List", type: "checklist" });
  const request = win.Promise.withResolvers<boolean>();
  assert.equal(request.promise instanceof Promise, false);
  const saved: unknown[] = [];
  await show([], (value) => {
    saved.push(value);
    return request.promise;
  });
  await edit("item");
  await key("Enter");
  assert.equal(input().readOnly, true);
  await key("Enter");
  await act(async () => request.reject(new Error("offline")));
  assert.equal(input().readOnly, false);
  assert.equal(input().value, "item");
  await close();
  assert.equal(errors.length, 1);
  assert.deepEqual(saved, [[{ text: "item", done: false }]]);
});

test("a failed checklist addition keeps its text for retry and IME Enter never submits", async (t) => {
  const { show, edit, key, input, errors } = editor(t, { id: "c", name: "List", type: "checklist" });
  const saved: unknown[] = [];
  await show([], async (v) => {
    saved.push(v);
    if (saved.length === 1) throw new Error("offline");
  });
  await edit("東京");
  await key("Enter", true);
  assert.deepEqual(saved, []);
  await key("Enter");
  assert.equal(input().value, "東京");
  assert.equal(errors.length, 1);
  await key("Enter");
  assert.equal(input().value, "");
  assert.deepEqual(saved, Array(2).fill([{ text: "東京", done: false }]));
});

test("a refused relation save restores the latest selection, even after a remote update", async (t) => {
  const { show, host, errors } = editor(t, { id: "r", name: "Related", type: "relation", relationPage: "p" });
  const rows: Row[] = ["A", "B", "C"].map((id, position) => ({
    id, page_id: "p", cells: { title: id }, position, version: 1,
    created_at: "2026-01-01", updated_at: "2026-01-01", created_by: "owner", updated_by: "owner",
  }));
  const request = Promise.withResolvers<boolean>();
  const render = (ids: string[]) => show(ids, () => request.promise, { related: { p: rows } });
  await render(["A"]);
  const boxes = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  await act(async () => boxes[1].click());
  await render(["A"]);
  assert.ok(boxes[1].checked && boxes[1].disabled);
  await render(["C"]);
  await act(async () => request.reject(new Error("save failed")));
  assert.deepEqual(boxes.map((box) => box.checked), [false, false, true]);
  assert.equal(boxes[1].disabled, false);
  assert.equal(errors.length, 1);
});

test("failed link saves keep the URL for retry and block overlapping submissions", async (t) => {
  const { show, input, key, edit, errors } = editor(t, { id: "f", name: "Files", type: "files" });
  const url = "https://example.org/file";
  const request = Promise.withResolvers<boolean>();
  const saved: unknown[] = [];
  await show([], (next) => {
    saved.push(next);
    return saved.length === 1 ? request.promise : Promise.resolve(true);
  });
  await edit(url);
  await key("Enter");
  await key("Enter");
  await act(async () => request.reject(new Error("save failed")));
  assert.equal(input().value, url);
  assert.equal(errors.length, 1);
  await key("Enter");
  assert.equal(input().value, "");
  assert.deepEqual(saved, [[url], [url]]);
});

test("a partial upload can retry the failed cell save without uploading the files again", async (t) => {
  const { show, input, host, errors } = editor(t, { id: "f", name: "Files", type: "files" });
  const saved: unknown[] = [];
  const uploaded: string[] = [];
  const upload = async (file: File) => {
    uploaded.push(file.name);
    if (file.name === "b") throw new Error("upload failed");
    return "https://example.org/a";
  };
  const save: Props["onChange"] = async (value) => {
    saved.push(value);
    if (saved.length === 1) throw new Error("save failed");
  };
  await show([], save, { upload });
  const picker = input('input[type="file"]');
  Object.defineProperty(picker, "files", { configurable: true, value: [new win.File([], "a"), new win.File([], "b")] });
  await act(async () => { picker.dispatchEvent(new window.Event("change", { bubbles: true })); });
  assert.match(host.querySelector('[role="alert"]')?.textContent || "", /upload failed/);
  assert.equal(errors.length, 1);
  await show(["https://example.org/c"], save, { upload });
  const retry = host.querySelector<HTMLButtonElement>(".files-input > button");
  assert.ok(retry);
  await act(async () => retry.click());
  assert.deepEqual(uploaded, ["a", "b"]);
  assert.deepEqual(saved, [["https://example.org/a"], ["https://example.org/c", "https://example.org/a"]]);
  assert.equal(host.querySelector(".files-input > button"), null);
});

test("change commits stay synchronous, and a refused required value resets without a duplicate save", async (t) => {
  const { show, input, edit, host, close } = editor(t, { id: "t", type: "text", name: "Name", required: true });
  const saved: unknown[] = [];
  await show("old", (v) => { saved.push(v); }, { commit: "change", keepRequired: true });
  await act(async () => {
    const el = input();
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!.call(el, "new");
    el.dispatchEvent(new window.Event("input", { bubbles: true }));
    assert.deepEqual(saved, ["new"]);
  });
  await edit("");
  assert.ok(host.querySelector('[role="alert"]'));
  assert.equal(input().value, "old");
  await show("updated", () => assert.fail(), { keepRequired: true });
  assert.equal(host.querySelector('[role="alert"]'), null);
  await close();
  assert.deepEqual(saved, ["new"]);
});

async function slowUpload(t: TestContext) {
  const cell = editor(t, { id: "f", name: "Files", type: "files" });
  const request = Promise.withResolvers<string>();
  const upload = t.mock.fn(() => request.promise);
  const saved: unknown[] = [];
  const render = (urls: string[], disabled = false) =>
    cell.show(urls, (v) => { saved.push(v); }, { upload, disabled });
  await cell.show([], () => { saved.push("stale"); }, { upload });
  const picker = cell.input('input[type="file"]');
  Object.defineProperty(picker, "files", { configurable: true, value: [new win.File([], "a")] });
  await act(async () => { picker.dispatchEvent(new window.Event("change", { bubbles: true })); });
  const finish = () => act(async () => request.resolve("https://example.org/a"));
  return { ...cell, render, saved, upload, finish, request };
}

test("a slow upload appends to the latest files using the latest form callback", async (t) => {
  const { render, finish, saved } = await slowUpload(t);
  await render(["https://example.org/b"]);
  await finish();
  assert.deepEqual(saved, [["https://example.org/b", "https://example.org/a"]]);
});

test("losing edit permission during upload reports once and retry uses the uploaded URL", async (t) => {
  const { render, finish, saved, host, errors, upload } = await slowUpload(t);
  await render([], true);
  await finish();
  assert.deepEqual(saved, []);
  assert.equal(host.querySelectorAll('[role="alert"]').length, 1);
  assert.deepEqual(errors, []);
  assert.equal(host.querySelectorAll(".files-input > button").length, 0);
  await render(["https://example.org/b"]);
  const retry = host.querySelector<HTMLButtonElement>(".files-input > button");
  assert.ok(retry);
  await act(async () => retry.click());
  assert.equal(upload.mock.callCount(), 1);
  assert.deepEqual(saved, [["https://example.org/b", "https://example.org/a"]]);
  assert.equal(host.querySelectorAll('[role="alert"], .files-input > button').length, 0);
});

test("a URL already attached while uploading needs no write, error or retry", async (t) => {
  const { render, finish, saved, host, errors } = await slowUpload(t);
  await render(["https://example.org/a"], true);
  await finish();
  assert.equal(host.querySelectorAll('[role="alert"]').length, 0);
  await render(["https://example.org/a"]);
  assert.equal(host.querySelectorAll(".files-input > button").length, 0);
  assert.deepEqual(errors, []);
  assert.deepEqual(saved, []);
});

test("a full cell reports the limit once even when disabled", async (t) => {
  const { render, finish, saved, host, errors } = await slowUpload(t);
  await render(Array.from({ length: MAX_CELL_FILES }, (_, i) => `https://example.org/${i}`), true);
  await finish();
  assert.equal(host.querySelectorAll('[role="alert"]').length, 1);
  assert.deepEqual(errors, []);
  assert.deepEqual(saved, []);
});

test("a full cell reports the limit after the editor closes", async (t) => {
  const { render, close, finish, saved, errors } = await slowUpload(t);
  await render(Array.from({ length: MAX_CELL_FILES }, (_, i) => `https://example.org/${i}`));
  await close();
  await finish();
  assert.equal(errors.length, 1);
  assert.deepEqual(saved, []);
});

test("disabling a cell during a rejected save does not report the failure twice", async (t) => {
  const { show, finish, host, errors } = await slowUpload(t);
  const save = Promise.withResolvers<boolean>();
  await show([], () => save.promise);
  await finish();
  await show([], () => assert.fail(), { disabled: true });
  await act(async () => save.reject(new Error("save failed")));
  assert.equal(errors.length, 1);
  assert.equal(host.querySelectorAll('[role="alert"]').length, 0);
});

test("a slow upload cannot write to a replacement file field", async (t) => {
  const { show, finish, saved, errors } = await slowUpload(t);
  await show([], (v) => { saved.push(v); }, { field: { id: "g", name: "Other", type: "files" } });
  await finish();
  assert.deepEqual(saved, []);
  assert.equal(errors.length, 1);
});

test("closing the editor during upload reports the unsaved file without a stale write", async (t) => {
  const { close, finish, saved, errors } = await slowUpload(t);
  await close();
  await finish();
  assert.deepEqual(saved, []);
  assert.equal(errors.length, 1);
});

test("an upload failure after closing the editor is still reported once", async (t) => {
  const { close, request, saved, errors } = await slowUpload(t);
  await close();
  await act(async () => request.reject(new Error("upload failed")));
  assert.deepEqual(saved, []);
  assert.equal(errors.length, 1);
});

test("failed number paste and change commits report once each and do not resubmit on close", async (t) => {
  const { show, input, edit, close, errors } = editor(t, { id: "n", name: "Weight", type: "number", unit: "kg" });
  const saved: unknown[] = [];
  await show(1, async (v) => {
    saved.push(v);
    throw new Error("failed");
  }, { commit: "change" });
  const paste = new window.Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(paste, "clipboardData", { value: { getData: () => "12 kg" } });
  await act(async () => { input().dispatchEvent(paste); });
  assert.ok(paste.defaultPrevented);
  await edit("13");
  await close();
  assert.deepEqual(saved, [12, 13]);
  assert.equal(errors.length, 2);
});

test("a failed blur can retry on Enter and unmount never duplicates a submitted change", async (t) => {
  const { show, input, edit, key, close, errors } = editor(t, { id: "n", name: "Name", type: "text" });
  const saved: unknown[] = [];
  await show("old", async (v) => {
    saved.push(v);
    if (saved.length === 1) throw new Error("failed");
  });
  await edit("new");
  await act(async () => input().blur());
  assert.equal(errors.length, 1);
  assert.equal(input().value, "new");
  await act(async () => input().focus());
  await key("Enter");
  await close();
  assert.deepEqual(saved, ["new", "new"]);
});
