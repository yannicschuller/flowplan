// The page and the owner's dialog of a link to collect files (#1661) in a
// small DOM: the steps of a visitor, what is refused before it is sent,
// cancel, try again, a reload; the defaults of a new link. The end-to-end
// run is in tests/browser/collect-links.spec.ts.
import { after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { z } from "zod";
import { COLLECT_DEFAULTS, type CollectLink, type CollectPage } from "../modules/collect/collect-config";

const members = z.record(z.string(), z.json());
type Call = { method: string; path: string; body: z.infer<typeof members> };
// The server: `hold` leaves parts on their way, `fail` refuses the next start.
const calls: Call[] = [];
const links: CollectLink[] = [];
const server = { hold: false, fail: false, n: 0 };
const win = new Window({
  url: "https://flowplan.test/collect/t",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest({ request, window }) {
      const { pathname } = new URL(request.url);
      const path = pathname.replace("/api/collect/t/", "");
      const sent = await request.text();
      const body = members.parse(sent ? JSON.parse(sent) : {});
      calls.push({ method: request.method, path, body });
      if (path === "/api/pages/f/collect-links") return window.Response.json({ links });
      if (path === "/api/public-sharing") return window.Response.json({ allowed: true });
      if (path === "/api/command") {
        const link: CollectLink = { id: "l", url: "https://flowplan.test/collect/x", title: String(body.title), intro: "", state: "open", password: false, expiresAt: null, options: COLLECT_DEFAULTS, files: 0, bytes: 0, visits: 0, createdAt: 1, createdBy: null };
        links.push(link);
        return window.Response.json(link);
      }
      if (path === "challenge") return window.Response.json({ challenge: null });
      if (path === "visit") return window.Response.json(request.method === "GET" ? { files: [{ id: "old", name: "schon da.png", size: 9 }] } : { visit: "v.s" });
      if (path === "files") {
        if (server.fail) {
          server.fail = false;
          return window.Response.json({ error: "Das hat nicht geklappt. Bitte schicke die Datei noch einmal." }, { status: 500 });
        }
        return window.Response.json({ id: `f${++server.n}`, partSize: 100 });
      }
      return window.Response.json({ id: path, name: "bild.png", size: 10 });
    },
  } } },
});

class RequestEvents extends EventTarget implements XMLHttpRequestEventTarget {
  onabort: XMLHttpRequest["onabort"] = null;
  onerror: XMLHttpRequest["onerror"] = null;
  onload: XMLHttpRequest["onload"] = null;
  onloadend: XMLHttpRequest["onloadend"] = null;
  onprogress: XMLHttpRequest["onprogress"] = null;
  onloadstart = null;
  ontimeout = null;
}
const progressEvent = (type: string, loaded = 0): ProgressEvent => Object.assign(new Event(type), { loaded, total: 0, lengthComputable: false });
class PartRequest extends RequestEvents implements XMLHttpRequest {
  readonly UNSENT = 0;
  readonly OPENED = 1;
  readonly HEADERS_RECEIVED = 2;
  readonly LOADING = 3;
  readonly DONE = 4;
  onreadystatechange = null;
  readyState = 0;
  response = null;
  responseType: XMLHttpRequestResponseType = "";
  responseURL = "";
  responseXML = null;
  responseText = "{}";
  status = 200;
  statusText = "";
  timeout = 0;
  withCredentials = false;
  upload = new RequestEvents();
  getAllResponseHeaders() { return ""; }
  getResponseHeader() { return null; }
  overrideMimeType() { throw new Error("Unexpected MIME override"); }
  open() {}
  setRequestHeader() {}
  send(part: Blob) {
    if (server.hold) {
      this.upload.onprogress?.call(this, progressEvent("progress", part.size / 2));
      return;
    }
    setTimeout(() => {
      this.onload?.(progressEvent("load"));
      this.onloadend?.(progressEvent("loadend"));
    }, 0);
  }
  abort() {
    this.onabort?.(progressEvent("abort"));
    this.onloadend?.(progressEvent("loadend"));
  }
}

const browser = {
  window: win, document: win.document, location: win.location, localStorage: win.localStorage, sessionStorage: win.sessionStorage,
  fetch: win.fetch.bind(win), XMLHttpRequest: PartRequest, FormData: win.FormData,
  Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement, ShadowRoot: win.ShadowRoot, NodeFilter: win.NodeFilter,
  HTMLInputElement: win.HTMLInputElement, HTMLButtonElement: win.HTMLButtonElement, HTMLTextAreaElement: win.HTMLTextAreaElement,
  HTMLSelectElement: win.HTMLSelectElement, HTMLOptGroupElement: win.HTMLOptGroupElement,
  Event: win.Event, CustomEvent: win.CustomEvent, MouseEvent: win.MouseEvent, PointerEvent: win.PointerEvent,
  KeyboardEvent: win.KeyboardEvent, FocusEvent: win.FocusEvent, MutationObserver: win.MutationObserver, ResizeObserver: win.ResizeObserver,
  DOMRect: win.DOMRect, matchMedia: win.matchMedia.bind(win), getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win), cancelAnimationFrame: win.cancelAnimationFrame.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [key, value] of Object.entries(browser)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else Reflect.deleteProperty(globalThis, key);
  });
}
after(() => win.happyDOM.close());

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { defaultScheduler, notifyManager } = await import("@tanstack/react-query");
const { QueryBoundary } = await import("../modules/ui/ui/query-boundary");
const { LocaleProvider } = await import("../modules/i18n/ui/i18n");
const { CollectClient } = await import("../modules/collect/ui/collect-client");
const { CollectDialog } = await import("../modules/collect/ui/collect-dialog");

// Every answer the page asked for has come, and what it set off has been drawn.
const wait = () =>
  act(async () => {
    await new Promise<void>((done) => { setTimeout(done, 20); });
    await win.happyDOM.waitUntilComplete();
  });
async function mount(t: TestContext, element: React.ReactElement) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  let mounted = true;
  const unmount = async () => {
    if (!mounted) return;
    mounted = false;
    await act(async () => root.unmount());
    host.remove();
  };
  notifyManager.setScheduler(queueMicrotask);
  t.after(async () => {
    await unmount();
    notifyManager.setScheduler(defaultScheduler);
  });
  await act(async () => root.render(h(QueryBoundary, { accountId: "u", children: h(LocaleProvider, { locale: "de", children: element }) })));
  await wait();
  return { host, unmount };
}
function present<T>(value: T | null | undefined, what: string): T {
  assert.ok(value !== null && value !== undefined, what);
  return value;
}
const button = (text: string) => present([...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || b.textContent).trim() === text), text);
const click = (text: string) => act(async () => button(text).click());
const type = (input: HTMLInputElement, value: string) =>
  act(async () => {
    present(Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set, "value").call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const field = (label: string) => present([...document.querySelectorAll("label")].find((l) => l.textContent.startsWith(label))?.querySelector("input"), label);
const submit = (selector: string) => act(async () => present(document.querySelector(selector), selector).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
const picker = () => document.querySelector<HTMLInputElement>('input[type="file"]');
const headline = () => document.querySelector("h1");

const page: CollectPage = { title: "Fotos", intro: "Bitte alles.", name: "required", email: "off", types: ["image"], files: 3, bytes: 1000, fileBytes: 500, expiresAt: null };
const png = (name: string, size = 10) => new File([new Uint8Array(size)], name, { type: "image/png" });
async function choose(...files: File[]) {
  const input = present(picker(), "the file input");
  Object.defineProperty(input, "files", { value: files, configurable: true });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  await wait();
}
const rows = () => [...document.querySelectorAll<HTMLElement>(".collect-files li")].map((li) => [li.querySelector(".collect-file-name")?.textContent, li.dataset.state]);

test("a visitor: the name, the files, refused before they are sent, cancelled, again, done, reload", async (t) => {
  const { unmount } = await mount(t, h(CollectClient, { token: "t", page }));
  assert.equal(headline()?.textContent, "Fotos");
  assert.equal(picker(), null, "the name first");
  await type(field("Dein Name"), "Ada");
  await submit("form");
  await wait();
  assert.deepEqual(calls.find((c) => c.method === "POST" && c.path === "visit")?.body.name, "Ada");
  assert.equal(sessionStorage.getItem("flowplan-collect:t"), "v.s");
  assert.equal(picker()?.multiple, true);

  const before = calls.length;
  await choose(png("riesig.png", 501), new File(["x"], "text.txt"), png("leer.png", 0));
  assert.deepEqual(rows().map((r) => r[1]), ["refused", "refused", "refused"]);
  assert.equal(calls.length, before, "nothing was sent for them");
  for (const name of ["riesig.png", "text.txt", "leer.png"]) await click(`${name} aus der Liste nehmen`);

  server.hold = true;
  await choose(png("a.png"), png("b.png"), png("c.png"), png("d.png"));
  assert.deepEqual(rows(), [["a.png", "sending"], ["b.png", "sending"], ["c.png", "waiting"], ["d.png", "refused"]], "two at once, three fit");
  assert.ok(document.body.textContent.includes("50 %"));
  await click("a.png abbrechen");
  await wait();
  assert.ok(calls.some((c) => c.method === "DELETE"));
  assert.deepEqual(rows()[1], ["c.png", "sending"]);
  for (const name of ["b.png", "c.png"]) await click(`${name} abbrechen`);
  server.hold = false;

  server.fail = true;
  await choose(png("e.png"));
  assert.deepEqual(rows().at(-1), ["e.png", "failed"]);
  await click("e.png noch einmal schicken");
  await wait();
  assert.equal(rows().at(-1)?.[1], "sent");
  await click("Fertig");
  await wait();
  assert.equal(headline()?.textContent, "Danke, alles ist da");
  assert.equal(document.activeElement, headline());
  await click("Noch etwas schicken");
  assert.ok(picker());
  await unmount();

  const again = await mount(t, h(CollectClient, { token: "t", page }));
  assert.deepEqual(rows(), [["schon da.png", "sent"]], "after a reload");
  await again.unmount();
});

test("the owner's dialog: a new link with sensible defaults, never named after the folder", async (t) => {
  await mount(t, h(CollectDialog, { folderId: "f", onClose: () => {} }));
  await click("Neuer Link zum Sammeln");
  const title = field("Titel");
  assert.equal(title.value, "");
  assert.ok(button("Link erstellen").disabled);
  await type(title, "Belege");
  await submit("form.collect-form");
  await wait();
  const [{ body }] = calls.filter((c) => c.body.action === "collect.create");
  assert.deepEqual([body.title, body.pageId, body.options], ["Belege", "f", COLLECT_DEFAULTS]);
  assert.equal("password" in body, false);
  assert.ok(Math.abs(Number(body.expiresAt) - Date.now() - 30 * 86_400_000) < 2 * 3_600_000 + 60_000);
  assert.equal(document.querySelector<HTMLInputElement>(".collect-url input")?.value, "https://flowplan.test/collect/x");
  assert.ok(document.body.textContent.includes("nimmt Dateien an"));
});
