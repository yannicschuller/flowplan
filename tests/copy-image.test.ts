import assert from "node:assert/strict";
import { after, test } from "node:test";
import { copyImage } from "../modules/documents/copy-image";

const initial = ["fetch", "ClipboardItem", "navigator"].map((key) => ({
  key, descriptor: Object.getOwnPropertyDescriptor(globalThis, key),
}));
after(() => {
  for (const { key, descriptor } of initial) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

function setup(opts: { write?: () => Promise<void>; canShare?: boolean; type?: string; missing?: boolean }) {
  const calls = { write: 0, share: 0 };
  const browser = {
    fetch: async () => opts.missing ? new Response("no", { status: 404 }) : new Response(new Blob(["x"], { type: opts.type || "image/png" })),
    ClipboardItem: class { constructor(public items: ConstructorParameters<typeof ClipboardItem>[0]) {} },
    navigator: {
      clipboard: { write: async () => { calls.write++; await opts.write?.(); } },
      canShare: () => !!opts.canShare,
      share: async () => { calls.share++; },
    },
  };
  for (const [key, value] of Object.entries(browser))
    Object.defineProperty(globalThis, key, { configurable: true, writable: key !== "navigator", value });
  return calls;
}

test("a PNG goes straight to the clipboard", async () => {
  const calls = setup({});
  assert.equal(await copyImage("/uploads/a.png"), "copied");
  assert.equal(calls.write, 1);
});

test("without clipboard access the share sheet is used", async () => {
  const calls = setup({ write: async () => { throw new Error("denied"); }, canShare: true });
  assert.equal(await copyImage("/uploads/a.png"), "shared");
  assert.equal(calls.share, 1);
});

test("without both the device is reported as unsupported", async () => {
  setup({ write: async () => { throw new Error("denied"); } });
  assert.equal(await copyImage("/uploads/a.png"), "unsupported");
});

test("a failed download is an error", async () => {
  setup({ missing: true });
  await assert.rejects(copyImage("/uploads/missing.png"));
});
