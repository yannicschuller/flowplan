// The question before closing the import (#1088): its two buttons said
// "Abbrechen" both. Now the safe one stays ("Weiter importieren") and the
// other cancels ("Import abbrechen"); a question whose action is itself
// called "Abbrechen" gets "Zurück" on its safe button, and no other
// question names both buttons alike.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "de";
const globals = {
  window: win,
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
  IS_REACT_ACT_ENVIRONMENT: true,
};

const previous = Object.getOwnPropertyDescriptors(globalThis);
for (const [name, value] of Object.entries(globals)) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true, enumerable: true });
}

const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { ConfirmHost, confirmDanger, dismissLabel } = await import("../modules/ui/ui/confirm-dialog");
const { StepDialog } = await import("../modules/ui/ui/step-dialog");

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
  await act(async () => {
    answer = confirmDanger("Den Import abbrechen?", "Import abbrechen", { dismiss: "Weiter importieren" });
  });
  assert.deepEqual(confirmButtons(), ["Weiter importieren", "Import abbrechen"]);
  const keep = [...document.querySelectorAll<HTMLButtonElement>("[data-confirm-dialog] button")][0];
  await act(async () => keep.click());
  assert.equal(await answer, false);
  // Without a label, the action "Abbrechen": the safe one is "Zurück".
  await act(async () => {
    answer = confirmDanger("Abbrechen?", "Abbrechen");
  });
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
        onClose: () => {
          closed = true;
        },
        dirty: true,
        discardText: "Den Import abbrechen? Die gewählte Datei und die Verbindung werden vergessen.",
        discardLabel: "Import abbrechen",
        keepLabel: "Weiter importieren",
      }),
    ),
  );
  const close = document.querySelector<HTMLButtonElement>(".step-dialog button[aria-label='Schließen']");
  assert.ok(close, "the dialog's close button");
  await act(async () => close!.click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  assert.deepEqual(confirmButtons(), ["Weiter importieren", "Import abbrechen"]);
  await act(async () => document.querySelector<HTMLButtonElement>("[data-confirm-dialog] button[type=submit]")!.click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  assert.equal(closed, true);
  await act(async () => dialogRoot.unmount());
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
  for (const dir of ["modules", "app", "src"]) walk(join(import.meta.dirname, "..", dir));
  const offenders: string[] = [];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    if (/discardLabel=\{t\("Abbrechen", "Cancel"\)\}/.test(source)) offenders.push(`${file}: discardLabel`);
    if (/confirm(?:Danger|Ask)\([^;]*?,\s*t\("Abbrechen", "Cancel"\)\s*\)/s.test(source)) offenders.push(`${file}: confirm`);
  }
  assert.deepEqual(offenders, []);
  assert.match(readFileSync(join(import.meta.dirname, "..", "modules", "import-export", "ui", "import-wizard.tsx"), "utf8"), /keepLabel=\{t\("Weiter importieren", "Keep importing"\)\}/);
});

test.after(async () => {
  await act(async () => root.unmount());
});
after(async () => {
  for (const name of Object.keys(globals)) {
    const descriptor = previous[name];
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  await win.happyDOM.close();
});
