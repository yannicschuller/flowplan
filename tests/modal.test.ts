// Modal (modules/ui/ui/ui.tsx) on Base UI's Dialog with Radix's behaviour:
// its DOM, the focus when it opens and closes, Escape through the layers
// (modules/ui/ui/escape-layers.ts) and keys reaching the document.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
const browser = {
  window: win,
  document: win.document,
  HTMLElement: win.HTMLElement,
  HTMLButtonElement: win.HTMLButtonElement,
  HTMLInputElement: win.HTMLInputElement,
  Element: win.Element,
  Node: win.Node,
  ShadowRoot: win.ShadowRoot,
  NodeFilter: win.NodeFilter,
  Event: win.Event,
  CustomEvent: win.CustomEvent,
  MouseEvent: win.MouseEvent,
  PointerEvent: win.PointerEvent,
  KeyboardEvent: win.KeyboardEvent,
  FocusEvent: win.FocusEvent,
  MutationObserver: win.MutationObserver,
  DOMRect: win.DOMRect,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  ResizeObserver: win.ResizeObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [key, value] of Object.entries(browser)) Object.assign(globalThis, { [key]: value });
const React = await import("react");
const { act, createElement: h } = React;
const { createRoot } = await import("react-dom/client");
const Dropdown = await import("../modules/ui/ui/dropdown-menu");
const { Modal } = await import("../modules/ui/ui/ui");
const { escapeLayerCount } = await import("../modules/ui/ui/escape-layers");

type Node = import("react").ReactNode;
type ModalProps = Parameters<typeof Modal>[0];
const modal = (props: Omit<ModalProps, "children">, ...children: Node[]) => h(Modal, { ...props, children });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
// A failed assertion leaves its menu open, which keeps the run waiting:
// whatever a test mounted goes away after it.
const mounted: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const off of mounted.splice(0)) await off();
});

async function mount(node: Node) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mounted.push(async () => {
    await act(async () => root.unmount());
    host.remove();
    document.body.replaceChildren();
  });
  await act(async () => root.render(node));
  await settle();
  return {
    rerender: async (next: Node) => {
      await act(async () => root.render(next));
      await settle();
    },
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
      document.body.replaceChildren();
    },
  };
}
const key = async (el: Element, k: string) => {
  const event = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
  await act(async () => {
    el.dispatchEvent(event);
    return undefined;
  });
  await settle();
  return event;
};
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');

test("Modal keeps Radix's DOM: data-state, aria-label, aria-modal, the overlay, an h2 title", async () => {
  const { unmount } = await mount(modal({ open: true, onClose: () => {}, title: "Verschieben" }, h("input", { "aria-label": "Ziel" })));
  const d = dialog()!;
  assert.equal(d.getAttribute("data-state"), "open");
  assert.equal(d.getAttribute("aria-label"), "Verschieben");
  assert.equal(d.getAttribute("aria-modal"), "true");
  assert.equal(d.getAttribute("aria-labelledby"), null);
  assert.ok(d.classList.contains("modal"));
  assert.equal(document.querySelector(".modal-overlay")?.getAttribute("data-state"), "open");
  assert.equal(d.querySelector("h2")?.textContent, "Verschieben");
  await unmount();
});

test("an autoFocus field keeps the focus; onOpenAutoFocus is not asked then", async () => {
  let asked = 0;
  const { unmount } = await mount(modal({ open: true, onClose: () => {}, title: "Suche", onOpenAutoFocus: () => asked++ }, h("input", { "aria-label": "Suchen", autoFocus: true })));
  assert.equal(document.activeElement?.getAttribute("aria-label"), "Suchen");
  assert.equal(asked, 0);
  await unmount();
});

test("a Modal rendered only while shown calls onCloseAutoFocus when it goes away with open still true", async () => {
  const calls: Event[] = [];
  const shown = (on: boolean) => (on ? modal({ open: true, onClose: () => {}, title: "Mitte", onCloseAutoFocus: (e: Event) => calls.push(e) }, "x") : null);
  const { rerender, unmount } = await mount(shown(true));
  await rerender(shown(false));
  assert.equal(dialog(), null);
  assert.equal(calls.length, 1);
  await unmount();
});

test("Escape: onEscapeKeyDown first, preventDefault keeps it open, else it closes; a menu inside closes first", async () => {
  const log: string[] = [];
  let keep = true;
  function Host() {
    const [open, setOpen] = React.useState(true);
    return modal(
      {
        open,
        title: "Eintrag",
        onClose: () => (log.push("close"), setOpen(false)),
        onEscapeKeyDown: (e: KeyboardEvent) => {
          log.push("escape");
          if (keep) e.preventDefault();
        },
      },
      h(
        Dropdown.Root,
        null,
        h(Dropdown.Trigger, null, "Status"),
        h(Dropdown.Portal, null, h(Dropdown.Content, null, h(Dropdown.Item, null, "Offen"))),
      ),
    );
  }
  const { unmount } = await mount(h(Host));
  const trigger = dialog()!.querySelector("button[aria-haspopup]");
  assert.ok(trigger instanceof HTMLElement);
  await key(trigger, "Enter");
  assert.ok(document.querySelector('[role="menu"]'));
  assert.equal(escapeLayerCount(), 2);
  await key(document.activeElement!, "Escape");
  assert.equal(document.querySelector('[role="menu"]'), null, "the menu closed");
  assert.ok(dialog(), "the dialog stays");
  assert.deepEqual(log, []);
  await key(document.activeElement ?? document.body, "Escape");
  assert.deepEqual(log, ["escape"]);
  assert.ok(dialog(), "prevented: stays open");
  keep = false;
  await key(document.activeElement ?? document.body, "Escape");
  assert.deepEqual(log, ["escape", "escape", "close"]);
  assert.equal(escapeLayerCount(), 0);
  await unmount();
});

test("arrow keys in a dialog reach the document (Base UI would stop them)", async () => {
  const seen: string[] = [];
  const listener = (e: KeyboardEvent) => seen.push(e.key);
  document.addEventListener("keydown", listener);
  const { unmount } = await mount(modal({ open: true, onClose: () => {}, title: "Sortieren" }, h("button", null, "OK")));
  await key(dialog()!.querySelector("button")!, "ArrowRight");
  document.removeEventListener("keydown", listener);
  assert.deepEqual(seen, ["ArrowRight"]);
  await unmount();
});

test("a dialog opened from a menu item keeps the focus; the menu does not take it back to its trigger", async () => {
  function Host() {
    const [open, setOpen] = React.useState(false);
    return h(
      React.Fragment,
      null,
      h(
        Dropdown.Root,
        null,
        h(Dropdown.Trigger, null, "Seitenaktionen"),
        h(Dropdown.Portal, null, h(Dropdown.Content, null, h(Dropdown.Item, { onSelect: () => setOpen(true) }, "Verschieben"))),
      ),
      modal(
        { open, onClose: () => setOpen(false), title: "Seite verschieben", onOpenAutoFocus: (e: Event) => (e.preventDefault(), document.getElementById("ziel")?.focus()) },
        h("input", { id: "ziel", "aria-label": "Ziel suchen" }),
      ),
    );
  }
  await mount(h(Host));
  const trigger = document.querySelector<HTMLElement>("button[aria-haspopup]")!;
  trigger.focus();
  await key(trigger, "Enter");
  await key(document.activeElement!, "Enter");
  await settle();
  assert.ok(dialog());
  assert.equal(document.activeElement?.id, "ziel");
});

test("a modal menu inside a Modal hides the dialog while open; the dialog's own hiding of the page stays after the menu closes", async () => {
  const outside = document.createElement("main");
  outside.innerHTML = "<p>Seite</p>";
  document.body.append(outside);
  await mount(
    modal(
      { open: true, onClose: () => {}, title: "Eintrag" },
      h("input", { id: "feld", "aria-label": "Titel" }),
      h(Dropdown.Root, null, h(Dropdown.Trigger, null, "Status"), h(Dropdown.Portal, null, h(Dropdown.Content, null, h(Dropdown.Item, null, "Offen")))),
    ),
  );
  const pageHidden = () => outside.getAttribute("aria-hidden");
  assert.equal(pageHidden(), "true", "the dialog hides the page");
  const trigger = dialog()!.querySelector("button[aria-haspopup]");
  assert.ok(trigger instanceof HTMLElement);
  await key(trigger, "Enter");
  const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
  assert.ok(menu);
  assert.equal(dialog()!.closest("[aria-hidden]")?.getAttribute("aria-hidden"), "true", "the menu hides the dialog");
  assert.equal(menu.closest("[aria-hidden]"), null);
  await act(async () => document.getElementById("feld")!.focus());
  await settle();
  assert.ok(menu.contains(document.activeElement), "focus moved into the dialog comes back to the menu");
  await key(document.activeElement!, "Escape");
  assert.equal(document.querySelector('[role="menu"]'), null);
  assert.ok(dialog(), "the dialog stays");
  assert.equal(dialog()!.closest("[aria-hidden]"), null, "the dialog is shown again");
  assert.equal(pageHidden(), "true", "the page stays hidden behind the dialog");
});

test("a dialog opened from an item of a menu that stays open keeps the focus (a later layer, as Radix's FocusScope stack)", async () => {
  function Host() {
    const [open, setOpen] = React.useState(false);
    return h(
      React.Fragment,
      null,
      h(
        Dropdown.Root,
        null,
        h(Dropdown.Trigger, null, "Aktionen"),
        h(Dropdown.Portal, null, h(Dropdown.Content, null, h(Dropdown.Item, { onSelect: (e: Event) => (e.preventDefault(), setOpen(true)) }, "Notiz"))),
      ),
      modal({ open, onClose: () => setOpen(false), title: "Notiz" }, h("input", { id: "notiz", "aria-label": "Notiz", autoFocus: true })),
    );
  }
  await mount(h(Host));
  const trigger = document.querySelector<HTMLElement>("button[aria-haspopup]")!;
  trigger.focus();
  await key(trigger, "Enter");
  await key(document.activeElement!, "Enter");
  await settle();
  assert.ok(dialog());
  assert.equal(document.activeElement?.id, "notiz");
});
