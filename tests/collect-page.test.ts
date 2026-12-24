// The page and the owner's dialog of a link to collect files (#1661) in a
// small DOM: the steps of a visitor, what is refused before it is sent,
// cancel, try again, a reload; the defaults of a new link. The end-to-end
// run is in tests/browser/collect-links.spec.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";
import type { CollectLink, CollectPage } from "../modules/collect/collect-config";

registerHooks({ load: (url, context, next) => (url.endsWith(".css") ? { format: "module", source: "", shortCircuit: true } : next(url, context)) });
const win = new Window({ url: "https://flowplan.test/collect/t" });
Object.assign(globalThis, {
  window: win,
  document: win.document,
  location: win.location,
  localStorage: win.localStorage,
  sessionStorage: win.sessionStorage,
  HTMLElement: win.HTMLElement,
  HTMLInputElement: win.HTMLInputElement,
  Element: win.Element,
  Node: win.Node,
  NodeFilter: win.NodeFilter,
  Event: win.Event,
  CustomEvent: win.CustomEvent,
  MouseEvent: win.MouseEvent,
  PointerEvent: win.PointerEvent,
  KeyboardEvent: win.KeyboardEvent,
  FocusEvent: win.FocusEvent,
  MutationObserver: win.MutationObserver,
  FormData: win.FormData,
  matchMedia: win.matchMedia.bind(win),
  DOMRect: win.DOMRect,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { CollectClient } = await import("../modules/collect/ui/collect-client");
const { CollectDialog } = await import("../modules/collect/ui/collect-dialog");
const { COLLECT_DEFAULTS } = await import("../modules/collect/collect-config");

const wait = (ms = 20) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
async function mount(element: React.ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(element));
  await wait();
  return { host, unmount: () => act(async () => root.unmount()) };
}
const button = (text: string, scope: ParentNode = document) => [...scope.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || b.textContent || "").trim() === text) as HTMLButtonElement;
const type = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
};
const field = (label: string) => [...document.querySelectorAll("label")].find((l) => l.textContent!.startsWith(label))!.querySelector<HTMLInputElement>("input,textarea")!;

const page: CollectPage = { title: "Fotos", intro: "Bitte alles.", name: "required", email: "off", types: ["image"], files: 3, bytes: 1000, fileBytes: 500, expiresAt: null };
// The server: `hold` leaves parts on their way, `fail` refuses the next start.
const server = { calls: [] as { method: string; path: string; body: Record<string, unknown> }[], hold: false, fail: false, n: 0 };
globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
  const path = String(url).replace("/api/collect/t/", "");
  const body = init.body ? JSON.parse(String(init.body)) : {};
  server.calls.push({ method: init.method || "GET", path, body });
  if (path === "challenge") return Response.json({ challenge: null });
  if (path === "visit") return Response.json(init.method === "GET" ? { files: [{ id: "old", name: "schon da.png", size: 9 }] } : { visit: "v.s" });
  if (path === "files") {
    if (server.fail) {
      server.fail = false;
      return Response.json({ error: "Das hat nicht geklappt. Bitte schicke die Datei noch einmal." }, { status: 500 });
    }
    return Response.json({ id: `f${++server.n}`, partSize: 100 });
  }
  return Response.json({ id: path, name: "bild.png", size: 10 });
}) as typeof fetch;
globalThis.XMLHttpRequest = class {
  upload: { onprogress?: (e: { loaded: number }) => void } = {};
  status = 200;
  responseText = "{}";
  onload?: () => void;
  onabort?: () => void;
  onloadend?: () => void;
  open() {}
  setRequestHeader() {}
  send(part: Blob) {
    if (server.hold) return this.upload.onprogress?.({ loaded: part.size / 2 });
    setTimeout(() => (this.onload?.(), this.onloadend?.()), 0);
  }
  abort() {
    this.onabort?.();
    this.onloadend?.();
  }
} as unknown as typeof XMLHttpRequest;
const png = (name: string, size = 10) => new File([new Uint8Array(size)], name, { type: "image/png" });
async function choose(...files: File[]) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { value: files, configurable: true });
  await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
  await wait();
}
const rows = () => [...document.querySelectorAll<HTMLElement>(".collect-files li")].map((li) => [li.querySelector(".collect-file-name")!.textContent, li.dataset.state]);

test("a visitor: the name, the files, refused before they are sent, cancelled, again, done, reload", async () => {
  const { host, unmount } = await mount(React.createElement(CollectClient, { token: "t", page }));
  assert.equal(host.querySelector("h1")!.textContent, "Fotos");
  assert.equal(host.querySelector('input[type="file"]'), null, "the name first");
  type(field("Dein Name"), "Ada");
  await act(async () => void host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  await wait();
  assert.deepEqual(server.calls.find((c) => c.method === "POST" && c.path === "visit")!.body.name, "Ada");
  assert.equal(sessionStorage.getItem("flowplan-collect:t"), "v.s");
  assert.equal(document.querySelector<HTMLInputElement>('input[type="file"]')!.multiple, true);

  const before = server.calls.length;
  await choose(png("riesig.png", 501), new File(["x"], "text.txt"), png("leer.png", 0));
  assert.deepEqual(rows().map((r) => r[1]), ["refused", "refused", "refused"]);
  assert.equal(server.calls.length, before, "nothing was sent for them");
  for (const name of ["riesig.png", "text.txt", "leer.png"]) await act(async () => void button(`${name} aus der Liste nehmen`).click());

  server.hold = true;
  await choose(png("a.png"), png("b.png"), png("c.png"), png("d.png"));
  assert.deepEqual(rows(), [["a.png", "sending"], ["b.png", "sending"], ["c.png", "waiting"], ["d.png", "refused"]], "two at once, three fit");
  assert.ok(document.body.textContent!.includes("50 %"));
  await act(async () => void button("a.png abbrechen").click());
  await wait();
  assert.ok(server.calls.some((c) => c.method === "DELETE"));
  assert.deepEqual(rows()[1], ["c.png", "sending"]);
  for (const name of ["b.png", "c.png"]) await act(async () => void button(`${name} abbrechen`).click());
  server.hold = false;

  server.fail = true;
  await choose(png("e.png"));
  assert.deepEqual(rows().at(-1), ["e.png", "failed"]);
  await act(async () => void button("e.png noch einmal schicken").click());
  await wait();
  assert.equal(rows().at(-1)![1], "sent");
  await act(async () => void button("Fertig").click());
  await wait();
  assert.equal(host.querySelector("h1")!.textContent, "Danke, alles ist da");
  assert.equal(document.activeElement, host.querySelector("h1"));
  await act(async () => void button("Noch etwas schicken").click());
  assert.ok(document.querySelector('input[type="file"]'));
  await unmount();

  const again = await mount(React.createElement(CollectClient, { token: "t", page }));
  assert.deepEqual(rows(), [["schon da.png", "sent"]], "after a reload");
  await again.unmount();
});

test("the owner's dialog: a new link with sensible defaults, never named after the folder", async () => {
  const sent: Record<string, unknown>[] = [];
  const links: CollectLink[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    if (String(url).includes("/collect-links")) return Response.json({ links });
    if (init.method !== "POST") return Response.json({ allowed: true });
    const body = JSON.parse(String(init.body));
    sent.push(body);
    const link = { id: "l", url: "https://flowplan.test/collect/x", title: String(body.title), intro: "", state: "open", password: false, expiresAt: null, options: COLLECT_DEFAULTS, files: 0, bytes: 0, visits: 0, createdAt: 1, createdBy: null } as CollectLink;
    links.push(link);
    return Response.json(link);
  }) as typeof fetch;
  const { unmount } = await mount(React.createElement(CollectDialog, { folderId: "f", onClose: () => {} }));
  await act(async () => void button("Neuer Link zum Sammeln").click());
  const title = field("Titel");
  assert.equal(title.value, "");
  assert.ok(button("Link erstellen").disabled);
  await act(async () => type(title, "Belege"));
  await act(async () => void document.querySelector("form.collect-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  await wait();
  const [body] = sent.filter((b) => b.action === "collect.create");
  assert.deepEqual([body.title, body.pageId, body.options], ["Belege", "f", COLLECT_DEFAULTS]);
  assert.equal("password" in body, false);
  assert.ok(Math.abs(Number(body.expiresAt) - Date.now() - 30 * 86_400_000) < 2 * 3_600_000 + 60_000);
  assert.equal(document.querySelector<HTMLInputElement>(".collect-url input")!.value, "https://flowplan.test/collect/x");
  assert.ok(document.body.textContent!.includes("nimmt Dateien an"));
  await unmount();
});
