// "Duplicate" (components/duplicate-page.ts) and the message while work goes
// on after its menu has closed (components/busy-toast.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { duplicatePage } from "../components/duplicate-page";
import { registerDocumentFlush } from "../lib/document-flush";
import { busyToast } from "../components/busy-toast";
import { currentToast, dismissToast, showToast } from "../components/toast";

async function withBusyToast<T>(text: string, work: Promise<T>) {
  const toast = busyToast(text);
  return await work.finally(toast.end);
}
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
function held<T>() {
  let give!: (value: T) => void, fail!: (error: Error) => void;
  const promise = new Promise<T>((resolve, reject) => ((give = resolve), (fail = reject)));
  return { promise, give, fail };
}

test("chosen twice, a page is copied once and its copy opened once", async () => {
  const answer = held<{ id: string }>(),
    sent: string[] = [],
    opened: string[] = [];
  const send = (command: Record<string, unknown>) => (sent.push(String(command.pageId)), command.pageId === "a" ? answer.promise : Promise.resolve({ id: "copy-b" }));
  const first = duplicatePage("a", send, (id) => opened.push(id));
  await duplicatePage("a", send, (id) => opened.push(id));
  await duplicatePage("b", send, (id) => opened.push(id));
  assert.deepEqual(sent, ["a", "b"], "another page is copied at the same time");
  answer.give({ id: "copy-a" });
  await first;
  assert.deepEqual(opened, ["copy-b", "copy-a"]);
  // Done: the next choice makes another copy.
  await duplicatePage("a", send, () => {});
  assert.deepEqual(sent, ["a", "b", "a"]);
});

test("the last words typed are stored before the page is copied; what cannot be stored is not left out without a word", async () => {
  const order: string[] = [];
  const off = registerDocumentFlush(async () => void order.push("saved"));
  await duplicatePage("d", async () => (order.push("copied"), { id: "copy-d" }), () => order.push("opened"));
  assert.deepEqual(order, ["saved", "copied", "opened"]);
  off();
  const failing = registerDocumentFlush(async () => Promise.reject(new Error("offline")));
  await duplicatePage("d", async () => assert.fail("not copied"), () => assert.fail("nothing to open"));
  failing();
});

test("a copy that failed opens nothing and can be tried again", async () => {
  let sent = 0;
  // The workspace's own act() reports the error and returns nothing.
  const send = async () => void sent++;
  await duplicatePage("c", send, () => assert.fail("nothing to open"));
  await duplicatePage("c", send, () => assert.fail("nothing to open"));
  assert.equal(sent, 2);
});

test("work that is done at once says nothing, longer work is announced until its end", async () => {
  await withBusyToast("Busy", Promise.resolve());
  assert.equal(currentToast(), null);
  const long = held<number>();
  const work = withBusyToast("Busy", long.promise);
  await pause(200);
  assert.equal(currentToast(), null, "not yet");
  await pause(350);
  assert.equal(currentToast()?.text, "Busy");
  assert.equal(currentToast()?.tone, "busy");
  long.give(7);
  assert.equal(await work, 7);
  assert.equal(currentToast(), null);
});

test("an error shown meanwhile stays, and a message that stays comes back", async () => {
  const failing = held<void>();
  const work = withBusyToast("Busy", failing.promise);
  await pause(450);
  const error = showToast({ text: "Not possible", tone: "error" });
  failing.fail(new Error("no"));
  await assert.rejects(work);
  assert.equal(currentToast()?.id, error);
  dismissToast(error);
  const unsaved = showToast({ text: "Not saved.", tone: "error", stays: true });
  const long = held<void>();
  const second = withBusyToast("Busy", long.promise);
  await pause(450);
  assert.equal(currentToast()?.text, "Busy");
  long.give();
  await second;
  assert.equal(currentToast()?.id, unsaved);
  dismissToast(unsaved);
});
