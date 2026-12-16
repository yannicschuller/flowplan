// The dropdown menu facade (modules/ui/ui/dropdown-menu.tsx): Base UI underneath,
// Radix's API and DOM on top, so the app's CSS, scripts and specs keep
// working. Each test checks one piece of the Radix contract in a small DOM.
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
const { escapeLayerCount } = await import("../modules/ui/ui/escape-layers");

type Node = import("react").ReactNode;
type RootProps = Omit<import("../modules/ui/ui/dropdown-menu").DropdownMenuProps, "children">;
type ContentProps = Partial<import("../modules/ui/ui/dropdown-menu").DropdownMenuContentProps>;

// Lets Base UI's microtasks, frames and timers run.
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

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
    host,
    rerender: (next: Node) => act(async () => root.render(next)),
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
      document.body.replaceChildren();
    },
  };
}

const key = async (el: Element, k: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
  await act(async () => {
    el.dispatchEvent(event);
    return undefined;
  });
  await settle();
  return event;
};
const click = async (el: HTMLElement) => {
  await act(async () => {
    el.click();
    return undefined;
  });
  await settle();
};
const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const items = () => [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
const item = (text: string) => items().find((el) => el.textContent?.includes(text))!;
const trigger = (host: HTMLElement) => host.querySelector<HTMLElement>("button")!;
async function open(host: HTMLElement) {
  await key(trigger(host), "Enter");
  assert.ok(menu(), "the menu is open");
}

function basic(extra: { onSelect?: (e: Event) => void; content?: ContentProps; root?: RootProps } = {}) {
  return h(
    Dropdown.Root,
    extra.root ?? {},
    h(Dropdown.Trigger, { "aria-label": "Mehr" }, "…"),
    h(
      Dropdown.Portal,
      null,
      h(
        Dropdown.Content,
        { className: "dropdown", style: { zIndex: 60 }, ...extra.content },
        h(Dropdown.Label, { className: "dropdown-label" }, "Seite"),
        h(Dropdown.Item, { className: "dropdown-item", onSelect: extra.onSelect }, "Umbenennen"),
        h(Dropdown.Item, { className: "dropdown-item", disabled: true }, "Gesperrt"),
        h(Dropdown.Separator, { className: "dropdown-separator" }),
        h(Dropdown.Item, { className: "dropdown-item" }, "Löschen"),
      ),
    ),
  );
}

test("trigger and content carry Radix's attributes: data-state, aria-*, the wrapper and its custom properties", async () => {
  const { host, unmount } = await mount(basic());
  const button = trigger(host);
  assert.equal(button.getAttribute("data-state"), "closed");
  assert.equal(button.getAttribute("aria-haspopup"), "menu");
  assert.equal(button.getAttribute("aria-expanded"), "false");
  assert.equal(button.getAttribute("type"), "button");
  await open(host);
  assert.equal(button.getAttribute("data-state"), "open");
  assert.equal(button.getAttribute("aria-expanded"), "true");
  const content = menu()!;
  assert.equal(content.getAttribute("data-state"), "open");
  assert.equal(content.getAttribute("data-side"), "bottom");
  assert.equal(content.getAttribute("data-align"), "center");
  assert.ok(content.classList.contains("dropdown"));
  assert.equal(content.style.getPropertyValue("--radix-dropdown-menu-content-available-height"), "var(--available-height)");
  assert.equal(content.style.getPropertyValue("--radix-dropdown-menu-content-transform-origin"), "var(--transform-origin)");
  const wrapper = content.closest<HTMLElement>("[data-radix-popper-content-wrapper]");
  assert.ok(wrapper, "the wrapper Radix put around the content");
  assert.equal(wrapper!.style.zIndex, "60", "the content's z-index on the wrapper");
  assert.equal(wrapper!.style.position, "fixed");
  assert.ok(document.querySelector(".dropdown-label:not([role])"), "a label is a plain div");
  assert.equal(document.querySelector(".dropdown-separator")?.getAttribute("role"), "separator");
  assert.equal(item("Gesperrt").getAttribute("data-disabled"), "");
  assert.equal(item("Gesperrt").getAttribute("aria-disabled"), "true");
  await unmount();
});

test("an item's onSelect runs and the menu closes; preventDefault() in onSelect keeps it open", async () => {
  const selected: Event[] = [];
  let keep = false;
  const { host, unmount } = await mount(
    basic({
      onSelect: (e) => {
        selected.push(e);
        if (keep) e.preventDefault();
      },
    }),
  );
  await open(host);
  keep = true;
  await click(item("Umbenennen"));
  assert.equal(selected.length, 1);
  assert.equal(selected[0].type, "menu.itemSelect");
  const selectedItem = selected[0].target;
  assert.ok(selectedItem instanceof HTMLElement);
  assert.equal(selectedItem.textContent, "Umbenennen", "dispatched on the item");
  assert.ok(menu(), "kept open");
  keep = false;
  await click(item("Umbenennen"));
  assert.equal(selected.length, 2);
  assert.equal(menu(), null, "closed");
  assert.equal(trigger(host).getAttribute("data-state"), "closed");
  await unmount();
});

test("a disabled item selects nothing; a click whose default was prevented selects nothing", async () => {
  let selected = 0;
  const { host, unmount } = await mount(
    h(
      Dropdown.Root,
      null,
      h(Dropdown.Trigger, null, "…"),
      h(
        Dropdown.Portal,
        null,
        h(
          Dropdown.Content,
          null,
          h(Dropdown.Item, { disabled: true, onSelect: () => selected++ }, "Aus"),
          h(Dropdown.Item, { asChild: true, onSelect: () => selected++ }, h("a", { href: "#x", onClick: (e: { preventDefault(): void }) => e.preventDefault() }, "Link")),
        ),
      ),
    ),
  );
  await open(host);
  await click(item("Aus"));
  const link = item("Link");
  assert.equal(link.tagName, "A", "asChild renders the child itself");
  assert.equal(link.getAttribute("role"), "menuitem");
  await click(link);
  assert.equal(selected, 0);
  assert.ok(menu(), "still open");
  await unmount();
});

function choices(state: { checked: boolean; value: string }, log: string[], keepOpen = false) {
  return h(
    Dropdown.Root,
    null,
    h(Dropdown.Trigger, null, "…"),
    h(
      Dropdown.Portal,
      null,
      h(
        Dropdown.Content,
        null,
        h(
          Dropdown.CheckboxItem,
          {
            checked: state.checked,
            onSelect: (e: Event) => {
              log.push("select");
              if (keepOpen) e.preventDefault();
            },
            onCheckedChange: (c: boolean) => log.push(`checked ${c}`),
          },
          h(Dropdown.ItemIndicator, { className: "check" }, "✓"),
          "Tags",
        ),
        h(
          Dropdown.RadioGroup,
          { value: state.value, onValueChange: (v: string) => log.push(`value ${v}`) },
          h(Dropdown.RadioItem, { value: "a" }, h(Dropdown.ItemIndicator, { className: "dot" }, "•"), "A"),
          h(Dropdown.RadioItem, { value: "b" }, h(Dropdown.ItemIndicator, { className: "dot" }, "•"), "B"),
        ),
      ),
    ),
  );
}

test("checkbox and radio items: roles, data-state, indicator, and they close the menu as in Radix", async () => {
  const log: string[] = [];
  const { host, rerender, unmount } = await mount(choices({ checked: true, value: "a" }, log));
  await open(host);
  const box = item("Tags");
  assert.equal(box.getAttribute("role"), "menuitemcheckbox");
  assert.equal(box.getAttribute("aria-checked"), "true");
  assert.equal(box.getAttribute("data-state"), "checked");
  assert.equal(box.querySelector(".check")?.getAttribute("data-state"), "checked");
  const [a, b] = [item("A"), item("B")];
  assert.equal(a.getAttribute("role"), "menuitemradio");
  assert.equal(a.getAttribute("data-state"), "checked");
  assert.equal(b.getAttribute("data-state"), "unchecked");
  assert.ok(a.querySelector(".dot") && !b.querySelector(".dot"), "the indicator only in the chosen one");
  await click(box);
  assert.deepEqual(log, ["select", "checked false"]);
  assert.equal(menu(), null, "a checkbox item closes the menu (Base UI would keep it open)");
  await rerender(choices({ checked: false, value: "a" }, log));
  await open(host);
  assert.equal(item("Tags").getAttribute("data-state"), "unchecked");
  await click(item("B"));
  assert.deepEqual(log.slice(2), ["value b"]);
  assert.equal(menu(), null, "a radio item closes the menu");
  await unmount();
});

test("onSelect with preventDefault() keeps a checkbox item's menu open, the change still happens", async () => {
  const log: string[] = [];
  const { host, unmount } = await mount(choices({ checked: false, value: "a" }, log, true));
  await open(host);
  await click(item("Tags"));
  assert.deepEqual(log, ["select", "checked true"]);
  assert.ok(menu(), "kept open");
  await unmount();
});

test("keys: Enter opens on the first item, arrows move without looping by default, Escape closes and gives the trigger the focus", async () => {
  const { host, unmount } = await mount(basic());
  const button = trigger(host);
  button.focus();
  await open(host);
  assert.equal(document.activeElement, item("Umbenennen"), "the first item has the focus");
  assert.equal(item("Umbenennen").getAttribute("data-highlighted"), "");
  await key(document.activeElement!, "ArrowDown");
  await key(document.activeElement!, "ArrowDown");
  assert.equal(document.activeElement, item("Löschen"));
  assert.equal(item("Löschen").getAttribute("data-highlighted"), "");
  await key(document.activeElement!, "ArrowDown");
  assert.equal(document.activeElement, item("Löschen"), "loop is off, as in Radix");
  const tab = await key(document.activeElement!, "Tab");
  assert.ok(tab.defaultPrevented, "Tab does nothing in a menu");
  const escape = await key(document.activeElement!, "Escape");
  assert.ok(escape.defaultPrevented);
  assert.equal(menu(), null);
  assert.equal(escapeLayerCount(), 0);
  assert.equal(document.activeElement, button, "focus back on the trigger");
  // ↓ on the trigger opens it too, again with the focus on the first item.
  await key(button, "ArrowDown");
  assert.ok(menu());
  assert.equal(document.activeElement, item("Umbenennen"));
  await unmount();
});

test("loop on the content wraps the arrows around", async () => {
  const { host, unmount } = await mount(basic({ content: { loop: true } }));
  trigger(host).focus();
  await open(host);
  await key(document.activeElement!, "ArrowUp");
  assert.equal(document.activeElement, item("Löschen"));
  await unmount();
});

test("onCloseAutoFocus: called on close; preventDefault() keeps the focus off the trigger", async () => {
  const calls: Event[] = [];
  let prevent = true;
  const { host, unmount } = await mount(
    basic({
      content: {
        onCloseAutoFocus: (e: Event) => {
          calls.push(e);
          if (prevent) e.preventDefault();
        },
      },
    }),
  );
  const button = trigger(host);
  button.focus();
  await open(host);
  await click(item("Löschen"));
  assert.equal(calls.length, 1);
  assert.notEqual(document.activeElement, button, "prevented: not back on the trigger");
  prevent = false;
  button.focus();
  await open(host);
  await click(item("Löschen"));
  assert.equal(calls.length, 2);
  assert.equal(document.activeElement, button);
  await unmount();
});

test("onEscapeKeyDown with preventDefault() keeps the menu open; a controlled menu reports the change", async () => {
  const changes: boolean[] = [];
  function Controlled() {
    const [open, setOpen] = React.useState(false);
    return basic({
      root: { open, onOpenChange: (v: boolean) => (changes.push(v), setOpen(v)) },
      content: { onEscapeKeyDown: (e: KeyboardEvent) => e.preventDefault() },
    });
  }
  const { host, unmount } = await mount(h(Controlled));
  await open(host);
  assert.deepEqual(changes, [true]);
  await key(document.activeElement!, "Escape");
  assert.ok(menu(), "kept open");
  await click(item("Löschen"));
  assert.deepEqual(changes, [true, false]);
  assert.equal(menu(), null);
  await unmount();
});

test("Escape goes to the layer opened last only, before the element in focus sees it", async () => {
  const seen: boolean[] = [];
  const { host, unmount } = await mount(basic());
  await open(host);
  assert.equal(escapeLayerCount(), 1);
  const listener = (e: Event) => seen.push(e.defaultPrevented);
  document.body.addEventListener("keydown", listener);
  await key(document.activeElement!, "Escape");
  document.body.removeEventListener("keydown", listener);
  assert.deepEqual(seen, [true], "already handled when it reaches the page");
  await unmount();
});

test("a submenu: data-state on its trigger, opens to the right with the arrow key, Escape closes the whole menu", async () => {
  let picked = 0;
  const { host, unmount } = await mount(
    h(
      Dropdown.Root,
      null,
      h(Dropdown.Trigger, null, "…"),
      h(
        Dropdown.Portal,
        null,
        h(
          Dropdown.Content,
          { "aria-label": "Haupt" },
          h(Dropdown.Item, null, "Erstes"),
          h(
            Dropdown.Sub,
            null,
            h(Dropdown.SubTrigger, { className: "page-menu-sub-trigger" }, "Verschieben nach …"),
            h(Dropdown.Portal, null, h(Dropdown.SubContent, { "aria-label": "Ziele", sideOffset: 4 }, h(Dropdown.Item, { onSelect: () => picked++ }, "Archiv"))),
          ),
        ),
      ),
    ),
  );
  const button = trigger(host);
  button.focus();
  await open(host);
  const sub = item("Verschieben nach");
  assert.equal(sub.getAttribute("data-state"), "closed");
  assert.equal(sub.getAttribute("aria-haspopup"), "menu");
  await key(document.activeElement!, "ArrowDown");
  assert.equal(document.activeElement, sub);
  await key(sub, "ArrowRight");
  assert.equal(sub.getAttribute("data-state"), "open");
  const subMenu = document.querySelector<HTMLElement>('[role="menu"][aria-label="Ziele"]')!;
  assert.ok(subMenu);
  assert.equal(subMenu.getAttribute("data-state"), "open");
  assert.equal(subMenu.getAttribute("data-side"), "right");
  assert.equal(escapeLayerCount(), 2);
  await key(document.activeElement!, "Escape");
  assert.equal(menu(), null, "the whole menu closed");
  assert.equal(escapeLayerCount(), 0);
  assert.equal(document.activeElement, button);
  assert.equal(picked, 0);
  await unmount();
});

test("a submenu's onEscapeKeyDown with preventDefault() keeps the menu open (Radix)", async () => {
  const { host } = await mount(
    h(
      Dropdown.Root,
      null,
      h(Dropdown.Trigger, null, "…"),
      h(
        Dropdown.Portal,
        null,
        h(
          Dropdown.Content,
          { "aria-label": "Haupt" },
          h(
            Dropdown.Sub,
            null,
            h(Dropdown.SubTrigger, null, "Verschieben nach …"),
            h(
              Dropdown.Portal,
              null,
              h(Dropdown.SubContent, { "aria-label": "Ziele", onEscapeKeyDown: (e: KeyboardEvent) => e.preventDefault() }, h(Dropdown.Item, null, "Archiv")),
            ),
          ),
        ),
      ),
    ),
  );
  trigger(host).focus();
  await open(host);
  const sub = item("Verschieben nach");
  await key(sub, "ArrowRight");
  assert.ok(document.querySelector('[role="menu"][aria-label="Ziele"]'), "the submenu is open");
  await key(document.activeElement!, "Escape");
  assert.ok(menu(), "the menu stays open");
  assert.ok(document.querySelector('[role="menu"][aria-label="Ziele"]'), "the submenu stays open");
});

test("Ctrl + main button on the trigger (macOS context-menu gesture) does not open the menu; a plain press does", async () => {
  const { host } = await mount(basic());
  const press = async (ctrlKey: boolean) => {
    await act(async () => {
      trigger(host).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, ctrlKey }));
      return undefined;
    });
    await settle();
  };
  await press(true);
  assert.equal(menu(), null, "Ctrl-press leaves it closed");
  await press(false);
  assert.ok(menu(), "a plain press opens it");
});

const anchored = () =>
  h(
    Dropdown.Root,
    { open: true, modal: false, onOpenChange: () => {} },
    h(Dropdown.Trigger, { asChild: true }, h("span", { "aria-hidden": true, className: "context-anchor" })),
    h(Dropdown.Portal, null, h(Dropdown.Content, null, h(Dropdown.Item, null, "Kopieren"))),
  );

test("with the keyboard in use a menu opened by a state change focuses its first item (Radix)", async () => {
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", bubbles: true }));
    return undefined;
  });
  const { unmount } = await mount(anchored());
  assert.equal(document.activeElement, item("Kopieren"));
  await unmount();
});

test("a trigger on a span keeps its own role and tab stop; a controlled menu opens at it", async () => {
  await act(async () => {
    document.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    return undefined;
  });
  const { unmount } = await mount(
    h(
      Dropdown.Root,
      { open: true, modal: false, onOpenChange: () => {} },
      h(Dropdown.Trigger, { asChild: true }, h("span", { "aria-hidden": true, className: "context-anchor" })),
      h(Dropdown.Portal, null, h(Dropdown.Content, null, h(Dropdown.Item, null, "Kopieren"))),
    ),
  );
  const anchor = document.querySelector<HTMLElement>(".context-anchor")!;
  assert.equal(anchor.getAttribute("role"), null);
  assert.equal(anchor.getAttribute("tabindex"), null);
  assert.equal(anchor.getAttribute("data-state"), "open");
  assert.ok(menu(), "open from the start");
  assert.equal(document.activeElement, menu(), "a programmatic opening focuses the menu itself");
  await unmount();
});

test("a menu rendered only while shown calls onCloseAutoFocus when it goes away with open still true", async () => {
  const calls: Event[] = [];
  function Host({ shown }: { shown: boolean }) {
    return shown
      ? h(
          Dropdown.Root,
          { open: true, onOpenChange: () => {} },
          h(Dropdown.Trigger, null, "…"),
          h(Dropdown.Portal, null, h(Dropdown.Content, { onCloseAutoFocus: (e: Event) => calls.push(e) }, h(Dropdown.Item, null, "Eins"))),
        )
      : null;
  }
  const { rerender, unmount } = await mount(h(Host, { shown: true }));
  assert.ok(menu());
  await rerender(h(Host, { shown: false }));
  await settle();
  assert.equal(menu(), null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].type, "focusScope.autoFocusOnUnmount");
  await unmount();
});

// Radix's modal menu (modal={true}, the default): hideOthers(content) from
// the aria-hidden package – everything outside the content leaves the
// accessibility tree, the trigger too, a live region and later layers (an
// open submenu) not – and a focus trap (FocusScope trapped): focus moved
// outside comes back into the menu, which stays open. Elements are compared
// with === (a failing assert.equal on happy-dom nodes never finishes printing).
function withSub(root: RootProps = {}) {
  return h(
    Dropdown.Root,
    root,
    h(Dropdown.Trigger, null, "…"),
    h(
      Dropdown.Portal,
      null,
      h(
        Dropdown.Content,
        { "aria-label": "Haupt" },
        h(Dropdown.Item, null, "Erstes"),
        h(
          Dropdown.Sub,
          null,
          h(Dropdown.SubTrigger, null, "Verschieben nach …"),
          h(Dropdown.Portal, null, h(Dropdown.SubContent, { "aria-label": "Ziele" }, h(Dropdown.Item, null, "Archiv"))),
        ),
      ),
    ),
  );
}
function page() {
  const main = document.createElement("main");
  main.innerHTML = '<input id="outside"><div id="live" aria-live="polite"></div><div id="kept" aria-hidden="true"></div>';
  document.body.append(main);
  return main;
}
const outsideInput = () => document.querySelector<HTMLInputElement>("#outside")!;

test("a modal menu hides everything else from assistive tech, the trigger too, and shows it again on close (Radix)", async () => {
  page();
  const { host } = await mount(withSub());
  const button = trigger(host);
  button.focus();
  await open(host);
  const content = menu()!;
  assert.equal(outsideInput().getAttribute("aria-hidden"), "true", "the page behind the menu");
  assert.equal(host.getAttribute("aria-hidden"), "true", "the trigger's tree, as hideOthers(content) did");
  assert.equal(document.querySelector("#live")?.closest("[aria-hidden]"), null, "a live region stays, its ancestors with it");
  assert.equal(content.closest("[aria-hidden]"), null, "the content itself");
  await key(item("Erstes"), "ArrowDown");
  await key(item("Verschieben nach"), "ArrowRight");
  const subMenu = document.querySelector<HTMLElement>('[role="menu"][aria-label="Ziele"]')!;
  assert.ok(subMenu);
  assert.equal(subMenu.closest("[aria-hidden]"), null, "an open submenu stays visible");
  await key(document.activeElement!, "Escape");
  assert.equal(menu(), null);
  assert.equal(outsideInput().getAttribute("aria-hidden"), null);
  assert.equal(host.getAttribute("aria-hidden"), null);
  assert.equal(document.querySelector("#kept")?.getAttribute("aria-hidden"), "true", "an attribute the page set itself stays");
});

test("a modal menu takes focus moved outside back and stays open; focus into its submenu stays there (Radix)", async () => {
  page();
  const { host } = await mount(withSub());
  trigger(host).focus();
  await open(host);
  const first = item("Erstes");
  assert.ok(document.activeElement === first);
  await act(async () => outsideInput().focus());
  await settle();
  assert.ok(menu(), "still open");
  assert.ok(document.activeElement === first, "back on the element that had the focus");
  await key(first, "ArrowDown");
  await key(item("Verschieben nach"), "ArrowRight");
  const archive = item("Archiv");
  await act(async () => archive.focus());
  await settle();
  assert.ok(document.activeElement === archive, "the submenu is part of the menu");
  await key(archive, "Escape");
  assert.equal(menu(), null);
  await act(async () => outsideInput().focus());
  assert.ok(document.activeElement === outsideInput(), "no trap once closed");
});

test("a menu with modal={false} hides nothing and lets the focus go", async () => {
  page();
  const { host } = await mount(withSub({ modal: false }));
  trigger(host).focus();
  await open(host);
  assert.equal(outsideInput().getAttribute("aria-hidden"), null);
  assert.equal(host.getAttribute("aria-hidden"), null);
  await act(async () => outsideInput().focus());
  await settle();
  assert.ok(document.activeElement === outsideInput(), "the focus left the menu");
});

test("a field that an item's onSelect focuses keeps the focus as the menu closes (Radix does not focus a clicked item)", async () => {
  const field = document.createElement("input");
  field.setAttribute("aria-label", "Name der Gruppe");
  document.body.append(field);
  let blurred = 0;
  field.addEventListener("blur", () => blurred++);
  const { host } = await mount(
    basic({
      root: { modal: false },
      onSelect: () => field.focus(),
      content: { onCloseAutoFocus: (e: Event) => e.preventDefault() },
    }),
  );
  await open(host);
  await click(item("Umbenennen"));
  assert.equal(menu(), null, "closed");
  assert.ok(document.activeElement === field, "the field keeps the focus");
  assert.equal(blurred, 0, "the field never lost it");
});
