// Cut, copy and paste in the text menu's right-click row
// (lib/text-menu-clipboard.ts): the browser's own command first, the
// desktop app's as a second way; paste from the desktop app or the
// clipboard API into the editor's paste handling.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cutOrCopy, emptyContent, pasteContent, pasteSource, readClipboard } from "../lib/text-menu-clipboard";

test("cut and copy: the browser's command when it runs, the desktop app's otherwise", async () => {
  const asked: string[] = [];
  const desktop = {
    cut: async () => (asked.push("cut"), true),
    copy: async () => (asked.push("copy"), true),
  };
  assert.equal(await cutOrCopy("copy", () => true, desktop), true);
  assert.deepEqual(asked, [], "the browser copied, the app is not asked");
  assert.equal(await cutOrCopy("cut", () => false, desktop), true);
  assert.deepEqual(asked, ["cut"]);
  // A command that throws counts as not run.
  assert.equal(
    await cutOrCopy("copy", () => {
      throw new Error("blocked");
    }, desktop),
    true,
  );
  assert.deepEqual(asked, ["cut", "copy"]);
  // Neither: a failure, also when the app refuses or fails.
  assert.equal(await cutOrCopy("copy", () => false), false);
  assert.equal(await cutOrCopy("copy", () => false, { copy: async () => false }), false);
  assert.equal(await cutOrCopy("copy", () => false, { copy: () => Promise.reject(new Error("x")) }), false);
});

test("paste comes from the desktop app first, then the clipboard API, else nowhere", () => {
  const paste = async () => true;
  const read = async () => [];
  const readText = async () => "";
  assert.equal(pasteSource({ paste }, { read, readText }), "desktop");
  assert.equal(pasteSource({}, { read }), "clipboard");
  assert.equal(pasteSource(undefined, { readText }), "clipboard");
  // An older desktop app without `edit`, a page without the API (http, old browsers).
  assert.equal(pasteSource(undefined, undefined), null);
  assert.equal(pasteSource({ cut: paste }, {}), null);
});

const item = (data: Record<string, Blob | string>) => ({
  types: Object.keys(data),
  getType: async (type: string) => {
    const value = data[type];
    return typeof value === "string" ? new Blob([value], { type }) : value;
  },
});

test("reading the clipboard: its HTML, text and images", async () => {
  const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
  const content = await readClipboard({
    read: async () => [item({ "text/html": "<b>fett</b>", "text/plain": "fett" }), item({ "image/png": png, "text/plain": "second" }), item({ "application/x-other": "x" })] as never,
  });
  assert.equal(content.html, "<b>fett</b>");
  assert.equal(content.text, "fett", "the first text");
  assert.equal(content.files.length, 1);
  assert.equal(content.files[0].type, "image/png");
  assert.equal(content.files[0].name, "image.png");
  // Only text where the browser has no read().
  assert.deepEqual(await readClipboard({ readText: async () => "nur Text" }), { html: "", text: "nur Text", files: [] });
  // A refusal reaches the caller (it says how to paste with the keys).
  await assert.rejects(readClipboard({ read: () => Promise.reject(new DOMException("denied", "NotAllowedError")) }));
  assert.equal(emptyContent({ html: "", text: "", files: [] }), true);
  assert.equal(emptyContent({ html: "", text: " ", files: [] }), false);
});

// A stand-in for the editor's view: what reached it.
function view() {
  const seen: { events: Event[]; html: string[]; text: string[] } = { events: [], html: [], text: [] };
  return {
    seen,
    view: {
      dom: { dispatchEvent: (event: Event) => (seen.events.push(event), true) } as unknown as HTMLElement,
      pasteHTML: (html: string) => (seen.html.push(html), true),
      pasteText: (text: string) => (seen.text.push(text), true),
    },
  };
}

test("pasting: a paste event with the content, as from the keys", () => {
  class FakeTransfer {
    data = new Map<string, string>();
    files: File[] = [];
    items = { add: (file: File) => void this.files.push(file) };
    setData(type: string, value: string) {
      this.data.set(type, value);
    }
  }
  class FakeClipboardEvent extends Event {
    clipboardData: FakeTransfer | null;
    constructor(type: string, init: EventInit & { clipboardData?: FakeTransfer | null }) {
      super(type, init);
      this.clipboardData = init.clipboardData ?? null;
    }
  }
  // Firefox: an empty one of its own.
  class EmptiedClipboardEvent extends FakeClipboardEvent {
    clipboardData = new FakeTransfer();
  }
  const g = globalThis as Record<string, unknown>;
  const before = { DataTransfer: g.DataTransfer, ClipboardEvent: g.ClipboardEvent };
  g.DataTransfer = FakeTransfer;
  g.ClipboardEvent = FakeClipboardEvent;
  try {
    const { seen, view: v } = view();
    const image = new File([new Uint8Array([1])], "image.png", { type: "image/png" });
    assert.equal(pasteContent(v, { html: "<b>fett</b>", text: "fett", files: [image] }), true);
    assert.equal(seen.events.length, 1);
    const event = seen.events[0] as FakeClipboardEvent;
    assert.equal(event.type, "paste");
    assert.equal(event.bubbles, true);
    assert.equal(event.cancelable, true);
    assert.equal(event.clipboardData?.data.get("text/html"), "<b>fett</b>");
    assert.equal(event.clipboardData?.data.get("text/plain"), "fett");
    assert.deepEqual(event.clipboardData?.files, [image]);
    assert.deepEqual(seen.html, [], "not pasted twice");
    g.ClipboardEvent = EmptiedClipboardEvent;
    assert.equal(pasteContent(v, { html: "", text: "", files: [image] }), true);
    assert.deepEqual((seen.events.pop() as FakeClipboardEvent).clipboardData?.files, [image]);
    // Nothing on the clipboard: nothing happens.
    assert.equal(pasteContent(v, { html: "", text: "", files: [] }), false);
    assert.equal(seen.events.length, 1);
  } finally {
    g.DataTransfer = before.DataTransfer;
    g.ClipboardEvent = before.ClipboardEvent;
  }
});

test("pasting where a paste event carries no data (Safari, no DataTransfer): the editor's paste logic", () => {
  const g = globalThis as Record<string, unknown>;
  const before = { DataTransfer: g.DataTransfer, ClipboardEvent: g.ClipboardEvent };
  // A ClipboardEvent that drops its data, as Safari's does.
  g.DataTransfer = class {
    setData() {}
    items = { add() {} };
  };
  g.ClipboardEvent = class extends Event {
    clipboardData = null;
  };
  try {
    const { seen, view: v } = view();
    assert.equal(pasteContent(v, { html: "<i>x</i>", text: "x", files: [] }), true);
    assert.deepEqual(seen.html, ["<i>x</i>"]);
    assert.deepEqual(seen.events, []);
    assert.equal(pasteContent(v, { html: "", text: "nur Text", files: [] }), true);
    assert.deepEqual(seen.text, ["nur Text"]);
    // No DataTransfer at all.
    g.DataTransfer = undefined;
    assert.equal(pasteContent(v, { html: "", text: "y", files: [] }), true);
    assert.deepEqual(seen.text, ["nur Text", "y"]);
  } finally {
    g.DataTransfer = before.DataTransfer;
    g.ClipboardEvent = before.ClipboardEvent;
  }
});
