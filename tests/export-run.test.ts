// An export whose dialog was closed (components/export-run.tsx): the message
// with its file is the only way to it, so neither another message nor the
// next export takes it away.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { act, mount } from "./helpers/react-page";

const { useExportRun } = await import("../components/export-run");
const { currentToast, dismissToast, showToast } = await import("../components/toast");
type Run = ReturnType<typeof useExportRun>["run"];

// Started and left; resolves with the call that ends it.
async function left(took: () => void) {
  let run!: Run;
  let ready!: () => void;
  const Dialog = () => {
    run = useExportRun().run;
    return null;
  };
  const page = mount();
  await page.draw(createElement(Dialog));
  const made = new Promise<() => void>((resolve) => (ready = () => resolve(took)));
  await act(async () => void run(async (watch) => (watch.onStart?.(), await made)));
  await page.end();
  return async () => {
    ready();
    await new Promise((done) => setTimeout(done, 5));
  };
}

test("the message with the file of a closed export stands until it is taken, also beside another export's", async () => {
  const taken: string[] = [];
  const first = await left(() => taken.push("first"));
  const second = await left(() => taken.push("second"));
  await first();
  const file = currentToast()!;
  assert.ok(file.action);
  // Something else is said meanwhile.
  dismissToast(showToast({ text: "Kopiert" }));
  assert.equal(currentToast()!.id, file.id);
  await second();
  for (const _ of [1, 2]) {
    const shown = currentToast()!;
    dismissToast(shown.id);
    shown.action!.run();
  }
  assert.deepEqual(taken, ["second", "first"]);
  assert.equal(currentToast(), null);
});
