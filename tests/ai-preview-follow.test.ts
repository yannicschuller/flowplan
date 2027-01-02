// The preview of an AI answer stays at the newest text while it is written
// (components/use-follow-text.ts), until the person scrolls up to read.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { act, mount, pass, until } from "./helpers/react-page";

const { createElement } = await import("react");
const { followsEnd } = await import("../components/use-follow-text");
const { JournalAiSummary } = await import("../components/journal-ai-summary");

const HEIGHT = 100;
// As high as the text is long; the window of it stays the same.
Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
  configurable: true,
  get(this: HTMLElement) {
    return Math.max(HEIGHT, this.textContent!.length);
  },
});
Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => HEIGHT });

test("the newest text stays in view, unless one scrolled up, and nothing moves at the end", async () => {
  const realFetch = globalThis.fetch;
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  globalThis.fetch = (async () => new Response(new ReadableStream<Uint8Array>({ start: (c) => void (stream = c) }), { status: 200 })) as unknown as typeof fetch;
  const write = (text: string) => stream.enqueue(new TextEncoder().encode(text));
  const page = mount();
  const props = { pageId: "p", from: "2030-01-01", to: "2030-01-07", label: "Week", editable: false, existingId: null, onSaved: () => {}, onOpen: () => {}, onDiscard: () => {} };
  await page.draw(createElement(JournalAiSummary, props));
  await pass();
  const box = () => page.host.querySelector<HTMLElement>(".ai-preview")!;
  const atEnd = () => assert.equal(box().scrollTop, box().scrollHeight);
  const scrollTo = (top: number) =>
    act(async () => {
      box().scrollTop = top;
      box().dispatchEvent(new Event("scroll", { bubbles: true }));
    });
  write("a".repeat(400));
  await until(() => assert.equal(box().textContent!.trim().length, 400));
  atEnd();
  write("b".repeat(400));
  await until(() => assert.equal(box().textContent!.trim().length, 800));
  atEnd();
  // Up slowly, a few pixels at a time: not pulled back.
  await scrollTo(690);
  write("c".repeat(200));
  await until(() => assert.equal(box().textContent!.trim().length, 1000));
  assert.equal(box().scrollTop, 690);
  // Up to read: new text leaves the place alone.
  await scrollTo(200);
  write("c".repeat(200));
  await until(() => assert.equal(box().textContent!.trim().length, 1200));
  assert.equal(box().scrollTop, 200);
  // Down again: followed again.
  await scrollTo(box().scrollHeight - HEIGHT);
  write("d".repeat(400));
  await until(() => assert.equal(box().textContent!.trim().length, 1600));
  atEnd();
  await scrollTo(box().scrollHeight - HEIGHT);
  const place = box().scrollTop;
  stream.close();
  await until(() => assert.equal(box().getAttribute("aria-busy"), "false"));
  assert.equal(box().scrollTop, place);
  globalThis.fetch = realFetch;
  await page.end();
});

test("text that became shorter, or a scroll down to about the end, is followed", () => {
  const at = (scrollTop: number, before: number, scrollHeight = 1000) => followsEnd({ scrollTop, scrollHeight, clientHeight: 100 } as HTMLElement, before);
  assert.equal(at(900, 950), true);
  assert.equal(at(870, 800), true);
  assert.equal(at(870, 900), false);
  assert.equal(at(700, 600), false);
});

test("the writing assistant and both summaries follow their text", () => {
  for (const file of ["ai-writer", "ai-summary", "journal-ai-summary"]) {
    const source = readFileSync(new URL(`../components/${file}.tsx`, import.meta.url), "utf8");
    assert.match(source, /const follow = useFollowText<HTMLDivElement>\(answer, phase === "running"\);/, file);
    assert.match(source, /className=\{`ai-preview[^>]*aria-busy=\{phase === "running"\} \{\.\.\.follow\}>/, file);
  }
});
