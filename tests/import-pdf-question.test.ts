// The PDF question in the import assistant (#936, modules/import-export/ui/import-wizard.tsx):
// a PDF dropped on the first step is recognised and goes straight to "Was &
// wohin" with the server's preview (the source "auto", file pages first);
// "Optionen" asks "Als Datei-Seite" (chosen) or "Als Notizbuch zum
// Beschriften". Another answer previews the kept upload again with pdfAs;
// the import sends the answer and the result opens the page. GoodNotes
// chosen as the source: no question. The server is a fake XMLHttpRequest
// (POST /api/import/source) and fetch (the job's outcome); the server side
// is in tests/pdf-import-choice.test.ts.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { setInterval } from "node:timers/promises";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
// A German page: the texts below are the German ones, not the default language.
win.document.documentElement.lang = "de";
const browser = {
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
  IS_REACT_ACT_ENVIRONMENT: true,
};

// The server: every POST answers with a job; the job's outcome is a preview
// (or the import's result) for the pdfAs the POST named.
const sent: URLSearchParams[] = [];
type UploadEvents = { onprogress: ((event: ProgressEvent) => void) | null; onload: (() => void) | null; addEventListener(): void };
class FakeRequest {
  status = 0;
  response: { job: string } | null = null;
  responseType = "";
  url = "";
  upload: UploadEvents = {
    onprogress: null, onload: null, addEventListener() {},
  };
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
    asked === "file" ? { ...base, pages: 1, pdfAs: "file" } : { ...base, pages: 0, notebooks: 1, sheets: 3, ...(!!asked && { pdfAs: asked }) };
  return query.get("dryRun") === "1" ? preview : { ...preview, rootIds: ["p1"], rows: 0 };
};
const globals = {
  ...browser,
  XMLHttpRequest: FakeRequest,
  fetch: async (url: string) => {
    const job = Number(new URL(url, "https://flowplan.test").searchParams.get("id"));
    return new Response(JSON.stringify({ status: "done", result: outcome(sent[job]) }), { status: 200, headers: { "content-type": "application/json" } });
  },
};
const previous = Object.getOwnPropertyDescriptors(globalThis);
for (const [name, value] of Object.entries(globals)) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true, enumerable: true });
}
after(async () => {
  for (const name of Object.keys(globals)) {
    const descriptor = previous[name];
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  await win.happyDOM.close();
});

const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { ImportWizard } = await import("../modules/import-export/ui/import-wizard");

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
        onClose: () => {
          closed = true;
        },
        onAnki: () => {},
        onSlack: () => {},
      }),
    ),
  );
  return { closed: () => closed, unmount: async () => act(async () => root.unmount()) };
}
// Waits (real time: the page polls the job after a second) until `ready`.
async function until(ready: () => boolean, ms = 8000) {
  const end = Date.now() + ms;
  const ticks = setInterval(50);
  try {
    while (!ready()) {
      if (Date.now() > end) throw new Error("timed out");
      await act(async () => {
        await ticks.next();
      });
    }
  } finally {
    await ticks.return?.();
  }
}
const dialog = () => document.querySelector<HTMLElement>(".step-dialog")!;
const text = () => dialog()?.textContent || "";
const button = (name: string) => [...dialog().querySelectorAll("button")].find((b) => b.textContent?.trim() === name)!;
const currentStep = () => dialog().querySelector('li[aria-current="step"]')?.textContent || "";
async function pick(name: string) {
  const input = dialog().querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: [new win.File(["%PDF-1.7"], name, { type: "application/pdf" })] });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return undefined;
  });
}
const radios = () => [...dialog().querySelectorAll<HTMLInputElement>('input[name="import-pdf-as"]')];
const found = () => dialog().querySelector('[aria-label="Vorschau des Imports"]');

test("a dropped PDF: recognised, previewed as file pages; notebook previews again and is what the import sends", async () => {
  sent.length = 0;
  const { unmount } = await mount();
  assert.match(currentStep(), /Quelle/);
  await pick("Bericht.pdf");
  // The quick path: straight to "Was & wohin" with the preview.
  await until(() => /1 Seiten/.test(found()?.textContent || ""));
  assert.match(currentStep(), /Was & wohin/);
  assert.equal(sent[0].get("source"), "auto");
  assert.equal(sent[0].get("pdfAs"), "file", "file pages by default");
  assert.equal(sent[0].get("dryRun"), "1");
  assert.match(found()!.textContent || "", /PDF: Bericht/);

  // Options: the question, file page first.
  await act(async () => {
    button("Weiter").click();
    return undefined;
  });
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
  await act(async () => {
    notebook.click();
    return undefined;
  });
  await until(() => sent.length === 2 && !button("Jetzt importieren").disabled);
  assert.equal(sent[1].get("pdfAs"), "notebook");
  assert.equal(sent[1].get("dryRun"), "1");
  assert.equal(sent[1].get("upload"), "u1");
  assert.ok(radios()[1].checked);

  // The import names the answer; the result offers to open the page.
  await act(async () => {
    button("Jetzt importieren").click();
    return undefined;
  });
  await until(() => sent.length === 3 && /Import abgeschlossen/.test(text()));
  assert.equal(sent[2].get("pdfAs"), "notebook");
  assert.equal(sent[2].get("dryRun"), null);
  assert.equal(sent[2].get("upload"), "u1");
  await act(async () => {
    button("Öffnen").click();
    return undefined;
  });
  assert.equal(win.location.hash, "#page=p1", "the imported page opens");
  await unmount();
});

test("GoodNotes chosen as the source: notebooks without the question", async () => {
  sent.length = 0;
  const { unmount } = await mount();
  const tile = dialog().querySelector<HTMLInputElement>('label[data-source="goodnotes"] input')!;
  await act(async () => {
    tile.click();
    return undefined;
  });
  await act(async () => {
    button("Weiter").click();
    return undefined;
  });
  assert.match(currentStep(), /Datei/);
  await pick("Heft.pdf");
  await until(() => /Notizbücher/.test(found()?.textContent || ""));
  assert.equal(sent[0].get("source"), "goodnotes");
  assert.equal(sent[0].get("pdfAs"), null);
  assert.match(found()!.textContent || "", /GoodNotes: Bericht/);
  await act(async () => {
    button("Weiter").click();
    return undefined;
  });
  assert.equal(dialog().querySelector("fieldset.import-wizard-pdf-as"), null);
  await unmount();
});
