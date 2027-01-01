// The PDF question in the import assistant (#936, components/import-wizard.tsx):
// a PDF dropped on the first step is recognised and goes straight to "Was &
// wohin" with the server's preview (the source "auto", file pages first);
// "Optionen" asks "Als Datei-Seite" (chosen) or "Als Notizbuch zum
// Beschriften". Another answer previews the kept upload again with pdfAs;
// the import sends the answer and the result opens the page. GoodNotes
// chosen as the source: no question. The server is a fake XMLHttpRequest
// (POST /api/import/source) and fetch (the job's outcome); the server side
// is in tests/pdf-import-choice.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";

// The marketplace's part of the wizard brings its styles, which Node does not read.
registerHooks({ load: (url, context, next) => (url.endsWith(".css") ? { format: "module", source: "", shortCircuit: true } : next(url, context)) });

const win = new Window({ url: "https://flowplan.test/" });
Object.assign(globalThis, {
  window: win,
  EventTarget: win.EventTarget,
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
const { ImportWizard } = await import("../components/import-wizard");

async function mount() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let closed = false;
  await act(async () =>
    root.render(
      React.createElement(ImportWizard, {
        workspace: { id: "w1", name: "Arbeit" },
        spaces: [{ id: "s1", name: "Bereich" }],
        canWrite: true,
        importLimit: null,
        mutate: async () => null,
        onRefresh: () => {},
        onClose: () => void (closed = true),
        onAnki: () => {},
        onSlack: () => {},
      }),
    ),
  );
  return { closed: () => closed, unmount: async () => act(async () => root.unmount()) };
}
// Waits (real time: the page polls the job after a second) until `ready`.
async function until(ready: () => unknown, ms = 8000) {
  const end = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > end) throw new Error("timed out");
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
  }
}
const dialog = () => document.querySelector<HTMLElement>(".step-dialog")!;
const text = () => dialog()?.textContent || "";
const button = (name: string) => [...dialog().querySelectorAll("button")].find((b) => b.textContent?.trim() === name)!;
const currentStep = () => dialog().querySelector('li[aria-current="step"]')?.textContent || "";
async function pick(name: string) {
  const input = dialog().querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: [new win.File(["%PDF-1.7"], name, { type: "application/pdf" })] });
  await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
}
const radios = () => [...dialog().querySelectorAll<HTMLInputElement>('input[name="import-pdf-as"]')];
const found = () => dialog().querySelector('[aria-label="Vorschau des Imports"]');

test("a dropped PDF: recognised, previewed as file pages; notebook previews again and is what the import sends", async () => {
  sent.length = 0;
  const { unmount } = await mount();
  assert.match(currentStep(), /Quelle/);
  await pick("Bericht.pdf");
  // The quick path: straight to "Was & wohin" with the preview.
  await until(() => /1 Seite/.test(found()?.textContent || ""));
  assert.match(currentStep(), /Was & wohin/);
  assert.equal(sent[0].get("source"), "auto");
  assert.equal(sent[0].get("pdfAs"), "file", "file pages by default");
  assert.equal(sent[0].get("dryRun"), "1");
  assert.match(found()!.textContent || "", /PDF: Bericht/);

  // Options: the question, file page first.
  await act(async () => void button("Weiter").click());
  assert.match(currentStep(), /Optionen/);
  const fieldset = dialog().querySelector("fieldset.import-wizard-pdf-as")!;
  assert.ok(fieldset, "the question is shown");
  assert.equal(fieldset.querySelector("legend")?.textContent, "PDF importieren als");
  const [file, notebook] = radios();
  assert.ok(file.checked);
  assert.ok(!notebook.checked);
  assert.match(file.closest("label")!.textContent || "", /Als Datei-Seite/);
  assert.match(notebook.closest("label")!.textContent || "", /Als Notizbuch zum Beschriften/);

  // As a notebook: the kept upload is previewed again, without the file.
  await act(async () => void notebook.click());
  await until(() => sent.length === 2 && !button("Jetzt importieren").disabled);
  assert.equal(sent[1].get("pdfAs"), "notebook");
  assert.equal(sent[1].get("dryRun"), "1");
  assert.equal(sent[1].get("upload"), "u1");
  assert.ok(radios()[1].checked);

  // The import names the answer; the result offers to open the page.
  await act(async () => void button("Jetzt importieren").click());
  await until(() => sent.length === 3 && /Import abgeschlossen/.test(text()));
  assert.equal(sent[2].get("pdfAs"), "notebook");
  assert.equal(sent[2].get("dryRun"), null);
  assert.equal(sent[2].get("upload"), "u1");
  await act(async () => void button("Öffnen").click());
  assert.equal(win.location.hash, "#page=p1", "the imported page opens");
  await unmount();
});

test("GoodNotes chosen as the source: notebooks without the question", async () => {
  sent.length = 0;
  const { unmount } = await mount();
  const tile = dialog().querySelector<HTMLInputElement>('label[data-source="goodnotes"] input')!;
  await act(async () => void tile.click());
  await act(async () => void button("Weiter").click());
  assert.match(currentStep(), /Datei/);
  await pick("Heft.pdf");
  await until(() => /Notizb(uch|ücher)/.test(found()?.textContent || ""));
  assert.equal(sent[0].get("source"), "goodnotes");
  assert.equal(sent[0].get("pdfAs"), null);
  assert.match(found()!.textContent || "", /GoodNotes: Bericht/);
  await act(async () => void button("Weiter").click());
  assert.equal(dialog().querySelector("fieldset.import-wizard-pdf-as"), null);
  await unmount();
});
