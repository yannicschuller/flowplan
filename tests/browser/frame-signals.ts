import type { Locator, Page } from "@playwright/test";

export async function nextFrame(page: Page, count = 1) {
  await page.evaluate(
    (count) =>
      new Promise<void>((done) => {
        const tick = (left: number) => (left > 0 ? requestAnimationFrame(() => tick(left - 1)) : done());
        tick(count);
      }),
    count,
  );
}

// Time-based animations only: the scroll-driven ones that make popovers
// follow the page (modules/ui/scroll-follow.ts) never finish.
export async function animationsDone(target: Page | Locator) {
  if ("page" in target) {
    await nextFrame(target.page());
    await target.evaluate(async (el) => {
      const animations = el.getAnimations({ subtree: true }).filter((a) => a.timeline instanceof DocumentTimeline && a.effect?.getComputedTiming().endTime !== Infinity);
      await Promise.allSettled(animations.map((a) => a.finished));
      await new Promise<void>((done) => requestAnimationFrame(() => done()));
    });
    return;
  }
  await nextFrame(target);
  await target.evaluate(async () => {
    const animations = document.getAnimations().filter((a) => a.timeline instanceof DocumentTimeline && a.effect?.getComputedTiming().endTime !== Infinity);
    await Promise.allSettled(animations.map((a) => a.finished));
    await new Promise<void>((done) => requestAnimationFrame(() => done()));
  });
}

export function gate() {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { held: promise, release: () => resolve() };
}

export async function docChange(page: Page) {
  await page.evaluate(() => {
    type Seen = (event: { transaction: { docChanged: boolean } }) => void;
    type Editor = { on: (event: "transaction", seen: Seen) => void; off: (event: "transaction", seen: Seen) => void };
    const at = getSelection()?.focusNode;
    const caret = (at instanceof Element ? at : at?.parentElement)?.closest(".ProseMirror");
    const root: (Element & { editor?: Editor }) | null = caret ?? document.querySelector(".ProseMirror");
    const editor = root?.editor;
    if (!editor) throw new Error("Missing ProseMirror editor");
    const w: Window & { __docChange?: Promise<void> } = window;
    w.__docChange = new Promise<void>((done) => {
      const seen: Seen = ({ transaction }) => {
        if (!transaction.docChanged) return;
        editor.off("transaction", seen);
        done();
      };
      editor.on("transaction", seen);
    });
  });
  return () =>
    page.evaluate(() => {
      const w: Window & { __docChange?: Promise<void> } = window;
      return w.__docChange;
    });
}
