// An answer streamed from the AI (lib/ai/client.ts streamAiFrom): its pieces
// are handed on together, a few times a second (lib/ai/paced-text.ts), and
// in "Ask AI" only the answer coming in is drawn again and nothing is saved
// meanwhile.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act, mount, pass, until } from "./helpers/react-page";

const { createElement } = await import("react");
const { Marked } = await import("marked");
const { streamAiFrom } = await import("../lib/ai/client");
const { PACE_MS, pacedText } = await import("../lib/ai/paced-text");
const { AskPanel } = await import("../components/ai-ask");
const KEPT = `${(await import("../lib/tab-storage")).ASK_STORAGE_PREFIX}w1`;

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
// An answer the test writes piece by piece.
function answering() {
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({ start: (c) => void (stream = c) });
    init?.signal?.addEventListener("abort", () => stream.error(new DOMException("Stopped", "AbortError")));
    return new Response(body, { status: 200 });
  }) as typeof fetch;
  return {
    write: (text: string) => stream.enqueue(new TextEncoder().encode(text)),
    end: () => stream.close(),
  };
}
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

test("many pieces arrive as a few, none is lost, the last before the answer resolves", async () => {
  const answer = answering();
  const seen: { piece: string; text: string }[] = [];
  const done = streamAiFrom("/api/ai/run", {}, { onText: (piece, text) => void seen.push({ piece, text }) });
  await wait(5);
  const words = Array.from({ length: 60 }, (_, i) => `word${i} `);
  for (const word of words) {
    answer.write(word);
    await wait(1);
  }
  answer.end();
  const text = await done;
  assert.equal(text, words.join(""));
  assert.equal(seen[0].piece, "word0 ", "the first piece at once");
  assert.equal(seen.at(-1)!.text, text, "all of it before the promise resolves");
  assert.equal(seen.map((s) => s.piece).join(""), text);
  assert.ok(seen.length < words.length / 2, `${seen.length} times for ${words.length} pieces`);
});

test("an answer that fails shows what came, one that is stopped nothing more", async () => {
  const failing = answering();
  const seen: string[] = [];
  const failed = streamAiFrom("/api/ai/run", {}, { onText: (_piece, text) => void seen.push(text) });
  await wait(5);
  for (const piece of ["a", "b", "c", '\u001e{"error":"No"}']) failing.write(piece);
  failing.end();
  await assert.rejects(failed);
  assert.equal(seen.at(-1), "abc");

  const stopping = answering();
  const abort = new AbortController();
  const after: string[] = [];
  const stopped = streamAiFrom("/api/ai/run", {}, { signal: abort.signal, onText: (_piece, text) => void after.push(text) });
  await wait(5);
  stopping.write("a");
  await wait(5);
  stopping.write("b");
  await wait(5);
  abort.abort();
  await assert.rejects(stopped, { name: "AbortError" });
  await wait(PACE_MS * 2);
  assert.deepEqual(after, ["a"]);
});

test("what waits comes by itself when no further piece does", async () => {
  const seen: string[] = [];
  const paced = pacedText((_piece, text) => void seen.push(text));
  paced.push("a", "a");
  paced.push("b", "ab");
  assert.deepEqual(seen, ["a"]);
  await wait(PACE_MS * 2);
  assert.deepEqual(seen, ["a", "ab"]);
  paced.end();
  assert.deepEqual(seen, ["a", "ab"]);
});

test("Ask AI: earlier answers are not read again and nothing is saved while an answer comes in", async () => {
  const earlier = Array.from({ length: 6 }, (_, i) => [
    { role: "user", content: `Question ${i}` },
    { role: "assistant", content: `**Earlier answer ${i}**` },
  ]).flat();
  sessionStorage.setItem(KEPT, JSON.stringify({ messages: earlier, scope: "workspace", onlyAnswer: true }));
  const page = mount();
  const draw = () =>
    page.draw(
      createElement(AskPanel, {
        open: true,
        hidden: false,
        request: null,
        onClose: () => {},
        workspaceId: "w1",
        spaces: [],
        currentPage: null,
        ai: { enabled: true, features: { ask: { ok: true } }, excludedPages: [] },
        onOpenSource: () => {},
        width: 400,
        onWidth: () => {},
        pinned: true,
        onPinned: () => {},
      } as never),
    );
  await draw();
  await until(() => assert.match(page.host.textContent!, /Earlier answer 5/));
  const answer = answering();
  const field = page.host.querySelector("textarea")!;
  const setValue = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!;
  await act(async () => {
    setValue.call(field, "What now?");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => void page.host.querySelector<HTMLButtonElement>(".ai-ask-send")!.click());
  await pass();
  const read: string[] = [];
  const lexer = Marked.prototype.lexer;
  const stored: string[] = [];
  const storage = Object.getPrototypeOf(sessionStorage) as Storage;
  const setItem = storage.setItem;
  Marked.prototype.lexer = function (this: InstanceType<typeof Marked>, src: string, ...rest: never[]) {
    read.push(src);
    return lexer.call(this, src, ...rest);
  } as typeof lexer;
  storage.setItem = function (key: string, value: string) {
    stored.push(key);
    return setItem.call(this, key, value);
  };
  try {
    for (let i = 0; i < 20; i++) {
      answer.write(`piece${i} `);
      await pass(10);
    }
    assert.match(page.host.textContent!, /piece10/);
    assert.equal(stored.length, 0, "nothing finished, nothing saved");
    answer.end();
    await until(() => assert.match(page.host.textContent!, /piece19/));
    await pass();
  } finally {
    Marked.prototype.lexer = lexer;
    storage.setItem = setItem;
  }
  assert.ok(read.length > 1);
  assert.deepEqual(read.filter((text) => text.includes("Earlier")), []);
  assert.match(sessionStorage.getItem(KEPT)!, /What now\?.*piece19/);
  await page.end();
});
