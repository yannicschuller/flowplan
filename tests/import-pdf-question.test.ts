// The PDF question in the import preview (#936, components/import-sources.tsx):
// a PDF the server only recognised (the source "auto") gets a preview with
// `pdfAs`, and the preview asks "Als Datei-Seite" (chosen) or "Als Notizbuch
// zum Beschriften". Another answer previews the kept upload again with
// pdfAs; the import sends the answer. GoodNotes chosen: no question. The
// server is a fake XMLHttpRequest (POST /api/import/source) and fetch (the
// job's outcome); the server side is in tests/pdf-import-choice.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
Object.assign(globalThis, {
  window: win,
  document: win.document,
  location: win.location,
  HTMLElement: win.HTMLElement,
  HTMLInputElement: win.HTMLInputElement,
  HTMLSelectElement: win.HTMLSelectElement,
  Element: win.Element,
  Node: win.Node,
  Event: win.Event,
  CustomEvent: win.CustomEvent,
  MouseEvent: win.MouseEvent,
  KeyboardEvent: win.KeyboardEvent,
  FocusEvent: win.FocusEvent,
  MutationObserver: win.MutationObserver,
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

// The server: every POST answers with a job; the job's outcome is a preview
// (or the import's result) for the pdfAs the POST named.
const sent: URLSearchParams[] = [];
class FakeRequest {
  status = 0;
  response: unknown = null;
  responseType = "";
  url = "";
  upload = { onprogress: null as unknown, onload: null as (() => void) | null, addEventListener() {} };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader() {}
  addEventListener() {}
  send() {
    const query = new URL(this.url, "https://flowplan.test").searchParams;
    sent.push(query);
    setTimeout(() => {
      this.upload.onload?.();
      this.status = 202;
      this.response = { job: String(sent.length - 1) };
      this.onload?.();
    }, 0);
  }
}
const outcome = (query: URLSearchParams) => {
  const asked = query.get("source") === "auto" ? query.get("pdfAs") || "file" : null;
  const base = { source: "goodnotes", title: "Bericht", folders: 0, files: 1, bytes: 2048, tags: 0, warnings: [], upload: "u1" };
  const preview =
    asked === "file" ? { ...base, pages: 1, pdfAs: "file" } : { ...base, pages: 0, notebooks: 1, sheets: 3, ...(asked ? { pdfAs: asked } : {}) };
  return query.get("dryRun") === "1" ? preview : { ...preview, rootIds: ["p1"], rows: 0 };
};
Object.assign(globalThis, {
  XMLHttpRequest: FakeRequest,
  fetch: async (url: string) => {
    const job = Number(new URL(url, "https://flowplan.test").searchParams.get("id"));
    return new Response(JSON.stringify({ status: "done", result: outcome(sent[job]) }), { status: 200, headers: { "content-type": "application/json" } });
  },
});

const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { ImportSources } = await import("../components/import-sources");

let mounts = 0;
async function mount() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const errors: string[] = [];
  // A workspace of its own: the panel's state outlives it (import-state.ts).
  const workspaceId = `w${++mounts}`;
  await act(async () =>
    root.render(
      React.createElement(ImportSources, { workspaceId, spaces: [{ id: "s1", name: "Bereich" }], canWrite: true, onRefresh: () => {}, onError: (m: string) => void errors.push(m) }),
    ),
  );
  return { host, errors, unmount: async () => act(async () => root.unmount()) };
}
// Waits (real time: the page polls the job after a second) until `ready`.
async function until(ready: () => unknown, ms = 8000) {
  const end = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > end) throw new Error("timed out");
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
  }
}
async function pick(host: HTMLElement, name: string) {
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: [new win.File(["%PDF-1.7"], name, { type: "application/pdf" })] });
  await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
}
const radios = (host: HTMLElement) => [...host.querySelectorAll<HTMLInputElement>('input[name="import-pdf-as"]')];
const preview = (host: HTMLElement) => host.querySelector(".import-sources-preview");

test("a recognised PDF: the preview asks, file page first; notebook previews again and is what the import sends", async () => {
  sent.length = 0;
  const { host, errors, unmount } = await mount();
  await pick(host, "Bericht.pdf");
  await until(() => preview(host));
  assert.equal(sent[0].get("source"), "auto");
  assert.equal(sent[0].get("pdfAs"), "file", "file pages by default");
  const fieldset = host.querySelector("fieldset.import-sources-pdf-as")!;
  assert.ok(fieldset, "the question is shown");
  assert.equal(fieldset.querySelector("legend")?.textContent, "PDF importieren als");
  const [file, notebook] = radios(host);
  assert.ok(file.checked);
  assert.ok(!notebook.checked);
  assert.match(file.closest("label")!.textContent || "", /Als Datei-Seite/);
  assert.match(notebook.closest("label")!.textContent || "", /Als Notizbuch zum Beschriften/);
  assert.ok(file.closest("label")!.classList.contains("chosen"));
  assert.match(preview(host)!.textContent || "", /PDF: Bericht/);
  assert.match(preview(host)!.textContent || "", /1 Seiten/);

  // As a notebook: the kept upload is previewed again, without the file.
  await act(async () => void notebook.click());
  await until(() => sent.length === 2 && preview(host) && /Notizbücher/.test(preview(host)!.textContent || ""));
  assert.equal(sent[1].get("pdfAs"), "notebook");
  assert.equal(sent[1].get("dryRun"), "1");
  assert.equal(sent[1].get("upload"), "u1");
  assert.ok(radios(host)[1].checked);
  assert.match(preview(host)!.textContent || "", /1 Notizbücher mit 3 Blättern/);

  // The import names the answer.
  const start = [...host.querySelectorAll("button")].find((b) => b.textContent === "Importieren")!;
  await act(async () => void start.click());
  await until(() => sent.length === 3 && host.querySelector(".ws-result"));
  assert.equal(sent[2].get("pdfAs"), "notebook");
  assert.equal(sent[2].get("dryRun"), null);
  assert.equal(sent[2].get("upload"), "u1");
  assert.equal(win.location.hash, "#page=p1", "the imported page opens");
  assert.deepEqual(errors, []);
  await unmount();
});

test("GoodNotes chosen: notebooks without the question", async () => {
  sent.length = 0;
  const { host, errors, unmount } = await mount();
  const select = host.querySelector<HTMLSelectElement>("#import-source")!;
  await act(async () => {
    select.value = "goodnotes";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await pick(host, "Heft.pdf");
  await until(() => preview(host));
  assert.equal(sent[0].get("source"), "goodnotes");
  assert.equal(sent[0].get("pdfAs"), null);
  assert.equal(host.querySelector("fieldset.import-sources-pdf-as"), null);
  assert.match(preview(host)!.textContent || "", /GoodNotes: Bericht/);
  assert.deepEqual(errors, []);
  await unmount();
});
