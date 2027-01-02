// A copy as its window follows it (components/copy-run.ts): a small one is
// answered at once, a large one is a job whose message counts pages and
// files, can be cancelled while it only reads, and is back after a reload.
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyStepText, copyWithToast, followKeptCopies, sendCopy, type Act, type CopyStage } from "../components/copy-run";
import { COPIES_KEPT } from "../components/duplicate-page";
import { currentToast, dismissToast, showToast } from "../components/toast";

const JOB = "0b8f2f0e-6a55-4d3c-9d0a-3f2f5a3f1f00";
const store = new Map<string, string>();
Object.defineProperty(globalThis, "sessionStorage", {
  configurable: true,
  value: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) },
});
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function until(what: () => boolean) {
  for (let i = 0; i < 400 && !what(); i++) await pause(10);
  assert.ok(what(), "did not happen");
}
type Answer = (call: string, body: Record<string, unknown>) => unknown;
async function answering(answer: Answer, work: (asked: string[]) => Promise<void>) {
  const before = globalThis.fetch;
  const asked: string[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const call = `${init.method ?? "GET"} ${url}`;
    asked.push(call);
    return Response.json(answer(call, init.body ? JSON.parse(String(init.body)) : {}));
  }) as typeof fetch;
  try {
    await work(asked);
  } finally {
    globalThis.fetch = before;
  }
}
const command = { action: "page.duplicate", pageId: "p" };
// What the workspace's act() does with `send`.
const act: Act = async (b, _retry, options) => await options!.send!(b);
const running = (step: object, more: object = {}) => ({ status: "running", progress: 0.3, step, ...more });

test("a small copy is the answer itself: no job, no message", async () => {
  await answering(
    () => ({ id: "copy", pages: 1 }),
    async (asked) => {
      assert.deepEqual(await copyWithToast(command, act), { id: "copy", pages: 1 });
      assert.deepEqual(asked, ["POST /api/command?background=1"]);
      assert.equal(currentToast(), null);
    },
  );
});

test("a large one says pages, files and saving; other messages only cover it", async () => {
  let state: unknown = running({ phase: "prepare", done: 312, total: 1240 }, { cancellable: true });
  await answering(
    (call) => (call.startsWith("POST") ? { job: JOB } : state),
    async () => {
      const copy = copyWithToast(command, act);
      await until(() => !!currentToast()?.detail);
      assert.deepEqual([currentToast()!.text, currentToast()!.detail], ["Wird dupliziert …", "312 von 1.240 Seiten"]);
      assert.equal(currentToast()!.action?.label, "Abbrechen");
      assert.deepEqual(JSON.parse(store.get(COPIES_KEPT)!), [JOB]);
      const other = showToast({ text: "Gespeichert." });
      state = running({ phase: "files", done: 4, total: 80 });
      await pause(1100);
      assert.equal(currentToast()!.text, "Gespeichert.");
      dismissToast(other);
      assert.equal(currentToast()!.detail, "4 von 80 Dateien");
      assert.equal(currentToast()!.action, undefined, "cancelling is over once the server says so");
      state = { status: "done", result: { id: "copy", pages: 1240 } };
      assert.deepEqual(await copy, { id: "copy", pages: 1240 });
      assert.equal(currentToast(), null);
      assert.equal(store.get(COPIES_KEPT), undefined);
    },
  );
});

test("cancelled: the message says so, nothing is opened", async () => {
  let state: unknown = running({ phase: "prepare", done: 1, total: 9 }, { cancellable: true });
  await answering(
    (call, body) => {
      if (body.action === "cancel") {
        state = { status: "failed", code: 499, error: "Abgebrochen." };
        return { cancelled: true };
      }
      return call.startsWith("POST") ? { job: JOB } : state;
    },
    async (asked) => {
      const copy = copyWithToast(command, act);
      await until(() => !!currentToast()?.action);
      currentToast()!.action!.run();
      assert.deepEqual([currentToast()!.text, currentToast()!.detail, currentToast()!.action], ["Wird abgebrochen …", undefined, undefined]);
      assert.deepEqual(await copy, { cancelled: true });
      assert.ok(asked.includes("POST /api/import/source/job"));
      assert.equal(currentToast()!.text, "Duplizieren abgebrochen.");
      dismissToast();
    },
  );
});

test("a failed copy fails with the words and the status of the command's answer", async () => {
  for (const [code, error, text] of [
    [403, "Keine Schreibrechte.", /Schreibrechte/],
    [500, "Die Anfrage konnte nicht verarbeitet werden.", /Auf dem Server ist etwas schiefgelaufen/],
  ] as const)
    await answering(
      (call) => (call.startsWith("POST") ? { job: JOB } : { status: "failed", code, error }),
      async () => {
        await assert.rejects(sendCopy(command, () => {}), (failure: Error & { status?: number }) => failure.status === code && text.test(failure.message));
        assert.equal(store.get(COPIES_KEPT), undefined);
      },
    );
});

test("after a reload the message is back, and the copy is confirmed", async () => {
  const other = "1c9f2f0e-6a55-4d3c-9d0a-3f2f5a3f1f11";
  store.set(COPIES_KEPT, JSON.stringify([other]));
  let state: unknown = running({ phase: "prepare", done: 2, total: 9 });
  let loaded = 0;
  await answering(
    () => state,
    async () => {
      followKeptCopies(() => loaded++);
      // Asked again (React does so): one message, one waiting.
      followKeptCopies(() => loaded++);
      await until(() => currentToast()?.detail === "2 von 9 Seiten");
      state = { status: "done", result: { id: "copy", pages: 9 } };
      await until(() => loaded > 0);
      assert.equal(loaded, 1);
      assert.equal(currentToast()!.text, "Kopie erstellt.");
      dismissToast();
    },
  );
});

test("a copy the server no longer knows is left alone after a reload", async () => {
  const gone = "2c9f2f0e-6a55-4d3c-9d0a-3f2f5a3f1f22";
  store.set(COPIES_KEPT, JSON.stringify([gone]));
  const before = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ error: "Der Vorgang wurde unterbrochen." }, { status: 410 })) as typeof fetch;
  try {
    followKeptCopies(() => assert.fail("nothing to load"));
    await until(() => !store.has(COPIES_KEPT));
    await pause(20);
    assert.equal(currentToast(), null);
  } finally {
    globalThis.fetch = before;
  }
});

test("one page or file is not counted", () => {
  const text = (phase: string, done: number, total: number) => copyStepText({ step: { phase, done, total } as CopyStage["step"] });
  assert.equal(text("prepare", 0, 1), undefined);
  assert.equal(text("files", 0, 1), undefined);
  assert.equal(text("write", 0, 1), "Wird gespeichert …");
  assert.equal(text("write", 40, 1240), "40 von 1.240 Seiten gespeichert");
  assert.equal(copyStepText({}), undefined);
});
