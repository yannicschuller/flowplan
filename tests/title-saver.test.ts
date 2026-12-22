// Saving a page title while one types (modules/documents/ui/title-save.ts):
// a title that could not be saved is not taken for the saved one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTitleSaver, type TitleSaveState } from "../modules/documents/ui/title-save";

const saver = (answers: boolean[]) => {
  const sent: string[] = [];
  const states: TitleSaveState[] = [];
  const field = {
    pageId: "a",
    title: "A",
    delay: 60_000,
    onTitle: async (title: string, pageId: string) => {
      sent.push(`${pageId}:${title}`);
      return (answers.shift() ?? true) ? {} : null;
    },
    onState: (state: TitleSaveState) => {
      states.push(state);
    },
  };
  return { saver: createTitleSaver(field), field, sent, states };
};
const settled = () => new Promise((done) => setImmediate(done));

test("a title whose saving failed is sent again when it is typed again", async () => {
  const s = saver([false, true]);
  s.saver.change("B");
  s.saver.flush();
  await settled();
  assert.deepEqual(s.states, ["saving", "failed"]);
  s.saver.change("BC");
  s.saver.change("B");
  s.saver.flush();
  await settled();
  assert.deepEqual(s.sent, ["a:B", "a:B"]);
  assert.equal(s.states.at(-1), "saved");
});

test("back to the title that is saved sends nothing, also after a failure", async () => {
  const s = saver([false]);
  s.saver.change("B");
  s.saver.flush();
  await settled();
  s.saver.change("A");
  s.saver.flush();
  await settled();
  assert.deepEqual(s.sent, ["a:B"]);
});

test("a failure of an older title leaves the newer one as the last sent", async () => {
  const s = saver([false, true]);
  s.saver.change("B");
  s.saver.flush();
  s.saver.change("C");
  s.saver.flush();
  await settled();
  s.saver.change("C");
  s.saver.flush();
  await settled();
  assert.deepEqual(s.sent, ["a:B", "a:C"]);
});

test("an older failure with the same text as the newest title does not count for it", async () => {
  const s = saver([false, true, true, true]);
  for (const title of ["B", "C", "B"]) {
    s.saver.change(title);
    s.saver.flush();
  }
  // The first B has failed, C and the second B are still on their way.
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  s.saver.change("A");
  s.saver.flush();
  await settled();
  assert.deepEqual(s.sent, ["a:B", "a:C", "a:B", "a:A"]);
  assert.equal(s.states.at(-1), "saved");
});

test("a title waiting for one page is never sent for the next", async () => {
  const s = saver([]);
  s.saver.change("A2");
  s.saver.show({ ...s.field, pageId: "b", title: "B" });
  s.saver.change("B2");
  s.saver.flush();
  await settled();
  assert.deepEqual(s.sent, ["a:A2", "b:B2"]);
});
