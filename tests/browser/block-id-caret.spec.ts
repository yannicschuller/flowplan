import { expect, test } from "@playwright/test";
import type { Editor } from "@tiptap/core";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

for (const action of ["move", "extend"] as const) {
  test(`assigning a block ID preserves a pending ${action === "move" ? "left arrow" : "backward selection"}`, async ({ page }) => {
    await page.request.post("/api/auth/demo", { headers: { origin } });
    const boot = await (await page.request.get("/api/bootstrap")).json();
    const created = await page.request.post("/api/command", {
      headers: { origin },
      data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Block ID ${Date.now()}`, kind: "document" },
    });
    expect(created.ok(), await created.text()).toBe(true);
    const { id } = await created.json();
    await page.goto(`/#page=${id}`);
    const editor = page.getByLabel("Dokumentinhalt", { exact: true });
    await editor.click();

    const { before, after } = await editor.evaluate((el, action) => {
      const { editor }: Element & { editor?: Editor } = el;
      if (!editor) throw new Error("Missing ProseMirror editor");
      // Run the zero-delay timers scheduled by this edit after the browser
      // moves the caret, but before selectionchange reaches ProseMirror.
      const timers: (() => void)[] = [];
      const original = window.setTimeout;
      window.setTimeout = new Proxy(original, {
        apply(target, receiver, args) {
          const [callback, delay, ...rest] = args;
          if (delay !== 0 || !(callback instanceof Function)) return target.call(receiver, callback, delay, ...rest);
          timers.push(() => callback(...rest));
          return -timers.length;
        },
      });
      try {
        editor.chain().insertContent('<p data-indent="1">Wort</p>').setTextSelection(2).run();
      } finally {
        window.setTimeout = original;
      }
      const dom = window.getSelection()!;
      const snapshot = () => ({
        hasId: !!el.querySelector("p")!.getAttribute("data-block-id"),
        dom: [editor.view.posAtDOM(dom.anchorNode!, dom.anchorOffset), editor.view.posAtDOM(dom.focusNode!, dom.focusOffset)],
        model: [editor.state.selection.anchor, editor.state.selection.head],
      });
      dom.modify(action, "left", "character");
      const before = snapshot();
      for (const run of timers) run();
      return { before, after: snapshot() };
    }, action);

    // ProseMirror positions 1 and 2 are just before and after the W.
    const expected = action === "move" ? [1, 1] : [2, 1];
    expect(before).toEqual({ hasId: false, dom: expected, model: [2, 2] });
    expect.soft(after).toEqual({ hasId: true, dom: expected, model: expected });

    if (action === "move") {
      const paragraph = editor.locator("p").first();
      await expect(paragraph).toHaveAttribute("data-indent", "1");
      await page.keyboard.press("Backspace");
      expect(await paragraph.evaluate((p) => ({ text: p.textContent, indent: p.getAttribute("data-indent") })))
        .toEqual({ text: "Wort", indent: null });
    }
    await page.request.post("/api/command", { headers: { origin }, data: { action: "page.delete", pageId: id } });
  });
}
