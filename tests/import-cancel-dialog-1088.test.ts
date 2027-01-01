// The question before closing the import (#1088): its two buttons said
// "Abbrechen" both. Now the safe one stays ("Weiter importieren") and the
// other cancels ("Import abbrechen"); a question whose action is itself
// called "Abbrechen" gets "Zurück" on its safe button, and no other
// question names both buttons alike.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
Object.assign(globalThis, {
  window: win,
  EventTarget: win.EventTarget,
  document: win.document,
  location: win.location,
  HTMLElement: win.HTMLElement,
  HTMLInputElement: win.HTMLInputElement,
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

const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { ConfirmHost, confirmDanger, dismissLabel } = await import("../components/confirm-dialog");
const { StepDialog } = await import("../components/step-dialog");
const { default: ImportMapping } = await import("../components/import-mapping");

const de = (german: string) => german;
const en = (_: string, english: string) => english;

test("the safe button: its own label, else Abbrechen – Zurück when the action is called Abbrechen", () => {
  assert.equal(dismissLabel("Löschen", undefined, de), "Abbrechen");
  assert.equal(dismissLabel("Delete", undefined, en), "Cancel");
  assert.equal(dismissLabel("Abbrechen", undefined, de), "Zurück");
  assert.equal(dismissLabel("Cancel", undefined, en), "Back");
  assert.equal(dismissLabel("Import abbrechen", "Weiter importieren", de), "Weiter importieren");
  // A label the same as the action's is never taken.
  assert.equal(dismissLabel("Abbrechen", "Abbrechen", de), "Zurück");
});

const host = document.createElement("div");
document.body.append(host);
const root = createRoot(host);
await act(async () => root.render(React.createElement(ConfirmHost)));
const confirmButtons = () => [...document.querySelectorAll("[data-confirm-dialog] button")].map((b) => b.textContent?.trim());

test("a question asked with a label for the safe button shows two different buttons", async () => {
  let answer: Promise<boolean> | undefined;
  await act(async () => void (answer = confirmDanger("Den Import abbrechen?", "Import abbrechen", { dismiss: "Weiter importieren" })));
  assert.deepEqual(confirmButtons(), ["Weiter importieren", "Import abbrechen"]);
  const keep = [...document.querySelectorAll<HTMLButtonElement>("[data-confirm-dialog] button")][0];
  await act(async () => keep.click());
  assert.equal(await answer, false);
  // Without a label, the action "Abbrechen": the safe one is "Zurück".
  await act(async () => void (answer = confirmDanger("Abbrechen?", "Abbrechen")));
  assert.deepEqual(confirmButtons(), ["Zurück", "Abbrechen"]);
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>("[data-confirm-dialog] button")][0].click());
  assert.equal(await answer, false);
});

test("closing the import assistant with a file chosen: Weiter importieren / Import abbrechen", async () => {
  const dialogHost = document.createElement("div");
  document.body.append(dialogHost);
  const dialogRoot = createRoot(dialogHost);
  let closed = false;
  await act(async () =>
    dialogRoot.render(
      React.createElement(StepDialog, {
        title: "Importieren",
        steps: [{ id: "a", label: "Quelle", content: React.createElement("p", null, "x") }],
        onSubmit: () => {},
        onClose: () => void (closed = true),
        dirty: true,
        discardText: "Den Import abbrechen? Die gewählte Datei und die Verbindung werden vergessen.",
        discardLabel: "Import abbrechen",
        keepLabel: "Weiter importieren",
      }),
    ),
  );
  const close = document.querySelector<HTMLButtonElement>(".step-dialog [aria-label='Schließen'], .step-dialog .modal-close");
  assert.ok(close, "the dialog's close button");
  await act(async () => close!.click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  assert.deepEqual(confirmButtons(), ["Weiter importieren", "Import abbrechen"]);
  await act(async () => document.querySelector<HTMLButtonElement>("[data-confirm-dialog] button[type=submit]")!.click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  assert.equal(closed, true);
  await act(async () => dialogRoot.unmount());
});

test("closing the progress of a large import asks first; it goes on until the answer is to cancel", async () => {
  const mappingHost = document.createElement("div");
  document.body.append(mappingHost);
  const mappingRoot = createRoot(mappingHost);
  let signal: AbortSignal | undefined;
  await act(async () =>
    mappingRoot.render(
      React.createElement(ImportMapping, {
        pageId: "p",
        data: { columns: ["Name"], rows: Array.from({ length: 5_001 }, (_, i) => ({ Name: `Zeile ${i}` })) },
        fields: [{ id: "title", name: "Name", type: "text" }],
        canCreate: true,
        onImport: (_mapped, _progress, given) => {
          signal = given;
          return new Promise<void>(() => {});
        },
        onClose: () => assert.fail("closed without an answer"),
        onError: (message: string) => assert.fail(message),
      }),
    ),
  );
  const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  const close = async () => {
    const button = [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] [aria-label='Schließen'], [role=dialog] .modal-close")].at(-1);
    assert.ok(button, "the progress has a close button");
    await act(async () => button!.click());
    await settle();
    assert.deepEqual(confirmButtons(), ["Weiter importieren", "Import abbrechen"]);
  };
  await close();
  await act(async () => document.querySelector<HTMLButtonElement>("[data-confirm-dialog] button")!.click());
  await settle();
  assert.equal(signal?.aborted, false);
  await close();
  await act(async () => document.querySelector<HTMLButtonElement>("[data-confirm-dialog] button[type=submit]")!.click());
  await settle();
  assert.equal(signal?.aborted, true);
  await act(async () => mappingRoot.unmount());
});

test("the import fails while the question is open: a late yes does not stop the next one", async () => {
  const mappingHost = document.createElement("div");
  document.body.append(mappingHost);
  const mappingRoot = createRoot(mappingHost);
  const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find((b) => b.textContent?.trim() === text);
  const signals: AbortSignal[] = [];
  let fail = (_: Error) => {};
  await act(async () =>
    mappingRoot.render(
      React.createElement(ImportMapping, {
        pageId: "p",
        data: { columns: ["Name", "Farbe"], rows: Array.from({ length: 5_001 }, (_, i) => ({ Name: `Zeile ${i}`, Farbe: "Rot" })) },
        fields: [{ id: "title", name: "Name", type: "text" }],
        canCreate: true,
        onImport: (_mapped, _progress, signal) => {
          signals.push(signal);
          return new Promise<void>((_, reject) => (fail = reject));
        },
        onClose: () => assert.fail("closed"),
        onError: () => {},
      }),
    ),
  );
  const start = async () => {
    const form = document.querySelector<HTMLFormElement>("[role=dialog] form");
    assert.ok(form, "the columns are asked about");
    await act(async () => form!.requestSubmit());
    await settle();
  };
  await start();
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] [aria-label='Schließen'], [role=dialog] .modal-close")].at(-1)!.click());
  await settle();
  await act(async () => fail(new Error("Keine Verbindung")));
  await act(async () => document.querySelector<HTMLButtonElement>("[data-confirm-dialog] button[type=submit]")!.click());
  await settle();
  await start();
  assert.equal(signals.length, 2);
  assert.equal(signals[1].aborted, false);
  assert.equal(button("Abbrechen")?.disabled, false);
  await act(async () => mappingRoot.unmount());
});

// Every confirm question and step dialog in the app: the confirming label
// is never "Abbrechen"/"Cancel" without a safe label of its own.
test("no confirm question names both its buttons alike", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name)) files.push(path);
    }
  };
  for (const dir of ["components", "app", "lib"]) walk(join(import.meta.dirname, "..", dir));
  const offenders: string[] = [];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    if (/discardLabel=\{t\("Abbrechen", "Cancel"\)\}/.test(source)) offenders.push(`${file}: discardLabel`);
    if (/confirm(?:Danger|Ask)\([^;]*?,\s*t\("Abbrechen", "Cancel"\)\s*\)/s.test(source)) offenders.push(`${file}: confirm`);
  }
  assert.deepEqual(offenders, []);
  assert.match(readFileSync(join(import.meta.dirname, "..", "components", "import-wizard.tsx"), "utf8"), /keepLabel=\{t\("Weiter importieren", "Keep importing"\)\}/);
});

test.after(async () => {
  await act(async () => root.unmount());
});

test("a small import that waits for the server says so and can be cancelled; closing the columns ends it too (#2081)", async () => {
  for (const waiting of [true, false]) {
    const mappingHost = document.createElement("div");
    document.body.append(mappingHost);
    const mappingRoot = createRoot(mappingHost);
    const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find((b) => b.textContent?.trim() === text);
    let signal: AbortSignal | undefined;
    let report = (_: { done: number; total: number; waiting?: boolean }) => {};
    let closed = 0;
    await act(async () =>
      mappingRoot.render(
        React.createElement(ImportMapping, {
          pageId: "p",
          data: { columns: ["Name", "Farbe"], rows: [{ Name: "Zeile", Farbe: "Rot" }] },
          fields: [{ id: "title", name: "Name", type: "text" }],
          canCreate: true,
          onImport: (_mapped, progress, given) => {
            [report, signal] = [progress, given];
            return new Promise<void>(() => {});
          },
          onClose: () => void closed++,
          onError: (message: string) => assert.fail(message),
        }),
      ),
    );
    await act(async () => document.querySelector<HTMLFormElement>("[role=dialog] form")!.requestSubmit());
    await settle();
    await act(async () => report({ done: 0, total: 1, waiting }));
    assert.equal(!!document.querySelector(".import-progress"), waiting);
    if (waiting) assert.match(document.querySelector(".import-progress [role=status]")!.textContent!, /Keine Verbindung zum Server|No connection to the server/);
    await act(async () => button("Abbrechen")!.click());
    assert.equal(signal?.aborted, true);
    assert.equal(closed, waiting ? 0 : 1);
    await act(async () => mappingRoot.unmount());
  }
});
