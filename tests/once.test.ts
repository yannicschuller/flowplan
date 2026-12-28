// A dialog's button creates once, however often it is clicked while the
// request runs (lib/once.ts), and every create dialog uses it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createOnce } from "../lib/once";

test("a second click while the work runs does nothing; afterwards it runs again", async () => {
  const shown: boolean[] = [];
  const run = createOnce((busy) => shown.push(busy));
  let made = 0;
  let answer!: () => void;
  const create = async () => {
    made++;
    await new Promise<void>((done) => (answer = done));
    return made;
  };
  const first = run(create);
  assert.equal(made, 1, "started while the click is handled");
  assert.equal(await run(create), undefined);
  assert.equal(await run(create), undefined);
  answer();
  assert.equal(await first, 1);
  assert.equal(made, 1);
  const next = run(create);
  answer();
  assert.equal(await next, 2);
  assert.deepEqual(shown, [true, false, true, false]);
});

test("work that fails lets the next click try again", async () => {
  const run = createOnce();
  await assert.rejects(run(async () => Promise.reject(new Error("offline"))), /offline/);
  assert.equal(await run(() => "made"), "made");
});

test("the create forms run through it", () => {
  const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const app = read("components/workspace-app.tsx");
  for (const [action, guard] of [["space.create", "creatingSpace.run("], ["template.save", "savingTemplate.run("], ["page.create", "creatingPage.run("]] as const) {
    const form = app.slice(app.lastIndexOf("onSubmit={", app.lastIndexOf(`action: "${action}"`)), app.lastIndexOf(`action: "${action}"`));
    assert.ok(form.includes(guard), `${action} is guarded`);
  }
  for (const file of ["components/editor.tsx", "components/database-view.tsx", "components/row-document.tsx", "components/my-records.tsx", "components/sso-mappings.tsx", "components/chat/channel-settings.tsx", "components/calls/call-features.tsx", "components/settings/user/groups.tsx", "components/settings/admin/branding.tsx"])
    assert.match(read(file), /useOnce\(\)/, file);
  // A closing dialog still stands there for its animation.
  assert.match(read("components/ui.tsx"), /onSubmitCapture=\{open \? undefined : swallow\}/);
});
