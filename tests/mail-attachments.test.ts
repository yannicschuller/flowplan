// The attachments of an open mail (components/mail/mail-reader.tsx,
// omitted-row.tsx): previews are made once and only for pictures, and what
// a large mail left on the server comes with its progress, once, and can be
// given up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";

registerHooks({
  resolve: (specifier, context, next) => (specifier === "next/error" ? { url: "stub:next-error", shortCircuit: true } : next(specifier, context)),
  load: (url, context, next) => {
    const source = url === "stub:next-error" ? "export const catchError = (view) => view; export default null;" : /\.css(\?|$)/.test(url) ? "" : null;
    return source === null ? next(url, context) : { format: "module", shortCircuit: true, source };
  },
});
const win = new Window({ url: "https://flowplan.test/" });
const NAMES = ["localStorage", "sessionStorage", "HTMLElement", "HTMLInputElement", "SVGElement", "Element", "Node", "NodeFilter", "Event", "CustomEvent", "MouseEvent", "PointerEvent", "KeyboardEvent", "FocusEvent", "MutationObserver", "DOMRect", "DOMParser"] as const;
Object.assign(globalThis, {
  window: win,
  document: win.document,
  location: win.location,
  ...Object.fromEntries(NAMES.map((name) => [name, win[name]])),
  matchMedia: win.matchMedia.bind(win),
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  IS_REACT_ACT_ENVIRONMENT: true,
});
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MailReader } = await import("../components/mail/mail-reader");
const { OmittedRow } = await import("../components/mail/omitted-row");
const { MailCtx } = await import("../components/mail/use-mail");
const { mailRuntime } = await import("../components/mail/runtime");

const wait = (ms = 20) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
const host = () => {
  const el = document.createElement("div");
  document.body.append(el);
  return { el, root: createRoot(el) };
};

test("previews are made once, for the pictures alone, whatever changes around the mail", async (t) => {
  const made: string[] = [];
  const gone: string[] = [];
  t.mock.method(URL, "createObjectURL", (blob: Blob) => (made.push(blob.type), `blob:${made.length}`));
  t.mock.method(URL, "revokeObjectURL", (url: string) => void gone.push(url));
  const boot = { relay: "/x", ai: false, oauth: {}, connections: 4, dailyMb: 0 };
  const ctx = { boot, userId: "me", phone: false, dark: false, members: [], spaces: [], databases: [], notifyError() {}, navigate() {} };
  const runtime = mailRuntime(boot as never, "me");
  const file = (filename: string, mimeType: string) => ({ filename, mimeType, content: new Uint8Array(10), contentId: null, related: false, disposition: "attachment" });
  const attachments = [file("a.png", "image/png"), file("b.zip", "application/zip"), file("c.pdf", "application/pdf")];
  Object.assign(runtime, { message: async () => ({ text: "Hallo", html: null, from: null, to: [], cc: [], headers: [], attachments, date: new Date(0) }) });
  const envelope = { account: "one", folder: "INBOX", uid: 1, subject: "Bilder", from: [], to: [], date: 0, flags: ["\\Seen"], messageId: null };
  const { el, root } = host();
  await act(async () => root.render(h(MailCtx.Provider, { value: ctx as never }, h(MailReader, { envelope, onReply() {}, onLink() {}, onClosed() {} } as never))));
  await wait();
  assert.equal(el.querySelector(".mail-attachment-preview")?.getAttribute("src"), "blob:1");
  for (let unread = 1; unread <= 3; unread++) await act(async () => (runtime as unknown as { set(patch: object): void }).set({ unread: { "one\u0000INBOX": unread } }));
  assert.deepEqual([made, gone], [["image/png"], []]);
  await act(async () => root.unmount());
  assert.deepEqual(gone, ["blob:1"]);
});

// A 20 MB file, its pieces given by the test.
async function row(options: { mimeType?: string } = {}) {
  const loads: { signal: AbortSignal; onProgress: (done: number, total: number) => void; done: PromiseWithResolvers<Uint8Array> }[] = [];
  const errors: unknown[] = [];
  const saved: number[] = [];
  const file = { section: "2", filename: "plan.zip", mimeType: options.mimeType ?? "application/zip", encoding: "base64", size: 20 << 20, encodedSize: 27 << 20 };
  const { el, root } = host();
  const view = h(OmittedRow, {
    file, name: "plan", size: "20.0 MB",
    load: (_file, o) => {
      const done = Promise.withResolvers<Uint8Array>();
      o.signal.addEventListener("abort", () => done.reject(o.signal.reason));
      loads.push({ ...o, done });
      return done.promise;
    },
    onError: (e) => errors.push(e),
    opener: (withBytes) => h("button", { className: "open", onClick: () => withBytes((b) => saved.push(-b.length)) }),
    save: (b) => saved.push(b.length),
  });
  await act(async () => root.render(view));
  const click = (selector: string) => act(async () => el.querySelector<HTMLElement>(selector)!.click());
  return { el, loads, errors, saved, click, close: () => act(async () => root.unmount()) };
}

test("a large attachment is fetched once, with its progress, and not again while the mail is open", async () => {
  const { el, loads, saved, click, close } = await row();
  await click("[aria-label='plan herunterladen']");
  await click("[aria-label='plan herunterladen']");
  await click(".open");
  assert.equal(loads.length, 1, "further clicks wait for it");
  assert.equal(el.querySelector("[role=progressbar]"), null, "nothing flashes up");
  loads[0].onProgress(27 << 18, 27 << 20);
  await wait(450);
  const bar = el.querySelector("[role=progressbar]")!;
  assert.deepEqual([bar.getAttribute("aria-valuenow"), bar.getAttribute("aria-valuetext")], ["25", "5\u00a0MB von 20\u00a0MB"]);
  await act(async () => loads[0].onProgress(27 << 19, 27 << 20));
  assert.match(el.textContent!, /10\sMB von 20\sMB/);
  await act(async () => loads[0].done.resolve(new Uint8Array(7)));
  assert.deepEqual([el.querySelector("[role=progressbar]"), saved], [null, [7]]);
  await click(".open");
  assert.deepEqual([loads.length, saved], [1, [7, -7]]);
  await close();
});

test("its button gives up at once and quietly, and it can be fetched again", async () => {
  const { el, loads, errors, saved, click, close } = await row();
  await click("[aria-label='plan herunterladen']");
  await wait(450);
  await click("[aria-label='Abbrechen']");
  assert.deepEqual([loads[0].signal.aborted, el.querySelector("[role=progressbar]"), errors, saved], [true, null, [], []]);
  await click("[aria-label='plan herunterladen']");
  await act(async () => loads[1].done.reject(new Error("weg")));
  assert.equal(errors.length, 1);
  await close();
});

test("leaving the mail: what was to open is given up, a download still comes", async () => {
  const viewed = await row({ mimeType: "application/pdf" });
  await viewed.click(".open");
  await viewed.close();
  assert.equal(viewed.loads[0].signal.aborted, true);
  const kept = await row();
  await kept.click("[aria-label='plan herunterladen']");
  await kept.close();
  await act(async () => kept.loads[0].done.resolve(new Uint8Array(3)));
  assert.deepEqual([kept.loads[0].signal.aborted, kept.saved], [false, [3]]);
});
