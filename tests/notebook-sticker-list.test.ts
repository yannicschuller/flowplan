import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { STICKERS } from "../modules/notebooks/ink/stickers";
import { emptyInk, parseInk, serializeInk } from "../modules/shared/ink/model";

test("built-in stickers are named list items with focusable buttons that insert alongside pictures", async (context) => {
  const win = new Window({ url: "https://flowplan.test/" });
  const browser = {
    window: win, document: win.document, localStorage: win.localStorage, navigator: win.navigator, location: win.location, CSS: win.CSS,
    Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement, ShadowRoot: win.ShadowRoot,
    NodeFilter: win.NodeFilter, HTMLInputElement: win.HTMLInputElement, HTMLButtonElement: win.HTMLButtonElement,
    MutationObserver: win.MutationObserver, getComputedStyle: win.getComputedStyle.bind(win),
    requestAnimationFrame: win.requestAnimationFrame.bind(win), cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const restore = Object.entries(browser).map(([key, value]) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    return () => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    };
  });
  context.after(async () => {
    for (const reset of restore) reset();
    await win.happyDOM.close();
  });

  const { act, createElement: h, Fragment } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LocaleProvider } = await import("../modules/i18n/ui/i18n");
  const { StickerPanel } = await import("../modules/notebooks/ui/sticker-panel");
  const { useInkEditor } = await import("../modules/notebooks/ui/ink/use-ink-editor");
  const { useNotebookInsert } = await import("../modules/notebooks/ui/use-notebook-insert");
  const initial = emptyInk();
  const picture = { id: "picture", type: "image", file: crypto.randomUUID(), x: 1, y: 1, w: 20, h: 20 } as const;
  initial.pages.sheet = [picture];
  const current = () => "sheet";
  const onClose = context.mock.fn();
  function Panel() {
    const editor = useInkEditor(initial);
    const insert = useNotebookInsert({
      pageId: "page", editor, current, canEdit: true, sizeOf: () => ({ width: 600, height: 800 }),
      onBusy: assert.fail, onError: assert.fail,
    });
    return h(Fragment, null,
      h(StickerPanel, { open: true, pageId: "page", editor, insert, current, onClose, onError: assert.fail }),
      h("output", null, serializeInk(editor.doc)),
    );
  }

  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(h(LocaleProvider, { locale: "de", children: h(Panel) })));
    const list = document.querySelector(".notebook-sticker-dialog ul.notebook-library-grid");
    assert.ok(list, "built-in sticker list");
    assert.equal(list.getAttribute("role") ?? "list", "list");
    assert.equal(list.children.length, STICKERS.length);
    for (const item of list.children) {
      assert.equal(item.tagName, "LI");
      assert.equal(item.getAttribute("role") ?? "listitem", "listitem");
      const name = item.getAttribute("aria-label");
      assert.ok(name?.trim());
      const button = item.querySelector("button");
      assert.ok(button);
      assert.equal(button.getAttribute("role"), null);
      assert.equal(button.getAttribute("aria-label"), name);
      assert.equal(button.disabled, false);
      assert.equal(button.tabIndex, 0);
    }
    const hearts = list.querySelectorAll('li[aria-label="Herz"]');
    assert.equal(hearts.length, 1);
    const heart = hearts[0].querySelector("button");
    assert.ok(heart);
    heart.focus();
    assert.equal(document.activeElement, heart);
    await act(async () => heart.click());
    assert.equal(onClose.mock.callCount(), 1);
    const saved = host.querySelector("output");
    assert.ok(saved);
    const items = parseInk(saved.textContent).pages.sheet;
    assert.equal(items.length, 2);
    assert.deepEqual(items[0], picture);
    assert.equal(items[1].type, "image");
    assert.equal(items[1].sticker, "heart");
  } finally {
    await act(async () => root.unmount());
  }
});
