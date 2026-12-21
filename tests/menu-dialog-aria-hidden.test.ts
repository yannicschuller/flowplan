// A dialog opened from a menu item, and a question asked in that dialog:
// afterwards the page is back in the accessibility tree. The menu hid the
// page with the aria-hidden package (modules/ui/ui/modal-menu.ts), Base UI's
// dialog hides it with its own counters. When the dialog opened while the
// menu still hid the page, Base UI took those elements for someone else's
// and never removed what the question set on them later: <main> kept
// aria-hidden="true" until a reload (tests/browser/mail-share.spec.ts).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "de";
const globals = {
  window: win,
  document: win.document,
  location: win.location,
  navigator: win.navigator,
  HTMLElement: win.HTMLElement,
  HTMLButtonElement: win.HTMLButtonElement,
  HTMLInputElement: win.HTMLInputElement,
  Element: win.Element,
  Node: win.Node,
  ShadowRoot: win.ShadowRoot,
  Event: win.Event,
  CustomEvent: win.CustomEvent,
  MouseEvent: win.MouseEvent,
  PointerEvent: win.PointerEvent,
  KeyboardEvent: win.KeyboardEvent,
  FocusEvent: win.FocusEvent,
  MutationObserver: win.MutationObserver,
  NodeFilter: win.NodeFilter,
  DOMRect: win.DOMRect,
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
const { act, createElement: h } = React;
const { createRoot } = await import("react-dom/client");
const Dropdown = await import("../modules/ui/ui/dropdown-menu");
const { ConfirmHost, confirmDanger } = await import("../modules/ui/ui/confirm-dialog");
const { Modal } = await import("../modules/ui/ui/ui");

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const click = async (el: HTMLElement) => {
  await act(async () => {
    el.click();
    return undefined;
  });
  await settle();
};

// The app's shell: a live region inside it, as the sidebar has one, so the
// hiding goes down to <main> instead of stopping at the shell.
const shell = document.createElement("div");
shell.className = "app-shell";
shell.innerHTML = `<aside class="sidebar"><p class="sr-only" aria-live="polite"></p></aside><main class="main"><p>Inhalt</p></main>`;
document.body.append(shell);
const main = shell.querySelector("main")!;
const host = document.createElement("div");
shell.append(host);
const root = createRoot(host);

function App() {
  const [open, setOpen] = React.useState(false);
  return h(
    React.Fragment,
    null,
    h(ConfirmHost),
    h(
      Dropdown.Root,
      null,
      h(Dropdown.Trigger, { "aria-label": "Aktionen" }, "…"),
      h(Dropdown.Portal, null, h(Dropdown.Content, null, h(Dropdown.Item, { onSelect: () => setOpen(true) }, "Freigabe verwalten …"))),
    ),
    open &&
      h(Modal, {
        open: true,
        onClose: () => setOpen(false),
        title: "Teilen",
        children: [
          h("button", { key: "remove", type: "button", onClick: async () => {
            await confirmDanger("Ben entfernen?", "Entfernen");
          } }, "Ben entfernen"),
          h("button", { key: "done", type: "button", onClick: () => setOpen(false) }, "Fertig"),
        ],
      }),
  );
}

const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((el) => el.textContent?.trim() === name || el.getAttribute("aria-label") === name)!;

test("a dialog from a menu item, a question in it: <main> is hidden while they are open and shown again after", async () => {
  await act(async () => root.render(h(App)));
  await settle();
  await act(async () => {
    button("Aktionen").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    return undefined;
  });
  await settle();
  assert.ok(document.querySelector("[role=menu]"), "the menu is open");
  assert.equal(main.getAttribute("aria-hidden"), "true", "the open menu hides the page");

  await click(button("Freigabe verwalten …"));
  assert.ok(document.querySelector(".modal[aria-label='Teilen']"), "the dialog is open");
  assert.equal(document.querySelector("[role=menu]"), null, "the menu closed");
  assert.equal(main.getAttribute("aria-hidden"), "true", "the dialog hides the page");

  await click(button("Ben entfernen"));
  assert.ok(document.querySelector("[data-confirm-dialog][data-state=open]"), "the question is open");
  assert.equal(main.getAttribute("aria-hidden"), "true", "the question hides the page");
  await click(button("Abbrechen"));
  assert.equal(main.getAttribute("aria-hidden"), "true", "the dialog still hides the page");

  await click(button("Fertig"));
  assert.equal(document.querySelector(".modal[aria-label='Teilen']"), null, "the dialog closed");
  assert.equal(main.getAttribute("aria-hidden"), null, "the page is back in the accessibility tree");
  assert.equal(shell.querySelector("[aria-hidden=true]:not([aria-hidden] *)")?.outerHTML ?? null, null, "nothing in the shell stays hidden");
});

after(async () => {
  await act(async () => root.unmount());
  for (const name of Object.keys(globals)) {
    const descriptor = previous[name];
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  await win.happyDOM.close();
});
