// "Ton beim Abhaken von Aufgaben" (#960, modules/notifications/task-done-sound.ts,
// modules/notifications/task-done-sound-client.ts, modules/notifications/user-task-done-sound.ts): ticking a
// task off in My tasks or the start page's task widget plays a short, quiet
// chime – on by default, switched off per person on the server; never when
// unticking, while the tab is hidden or right after the last chime. The box
// pops with a CSS animation that respects reduced motion.
import { test } from "node:test";
import assert from "node:assert/strict";
import { statusOrZod } from "./helpers/rejection";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-task-done-sound-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { commandActionNames } = await import("../modules/api/openapi");
const sound = await import("../modules/notifications/task-done-sound");
const tick = await import("../modules/ui/task-tick");
const client = await import("../modules/notifications/task-done-sound-client");

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}

test("on by default; stored values are read leniently, only an explicit off silences it", () => {
  assert.equal(sound.DEFAULT_TASK_DONE_SOUND, true);
  for (const value of [0, false, "0"]) assert.equal(sound.taskDoneSoundOf(value), false, String(value));
  for (const value of [1, true, null, undefined, "", "off", 2, {}]) assert.equal(sound.taskDoneSoundOf(value), true, String(value));
});

test("the chime is short, soft and quiet: two sine notes, about 150–250 ms", () => {
  assert.equal(sound.TASK_DONE_TONES.length, 2);
  const length = Math.max(...sound.TASK_DONE_TONES.map((t) => t.start + t.duration));
  assert.ok(length >= 0.15 && length <= 0.25, String(length));
  for (const tone of sound.TASK_DONE_TONES) {
    assert.equal(tone.wave, "sine");
    assert.ok(tone.gain > 0 && tone.gain <= 0.04, "low volume");
  }
  assert.ok(sound.TASK_DONE_TONES[1].frequency > sound.TASK_DONE_TONES[0].frequency, "rising");
});

test("only ticking off sounds – not unticking, not with the setting off, not in a hidden tab, not twice in a row", () => {
  const base = { on: true, checked: true, hidden: false, now: 10_000, lastAt: -Infinity };
  assert.equal(sound.taskDoneSoundDecision(base), true);
  assert.equal(sound.taskDoneSoundDecision({ ...base, checked: false }), false, "unticking");
  assert.equal(sound.taskDoneSoundDecision({ ...base, on: false }), false, "setting off");
  assert.equal(sound.taskDoneSoundDecision({ ...base, hidden: true }), false, "hidden tab");
  assert.equal(sound.taskDoneSoundDecision({ ...base, lastAt: base.now - sound.TASK_DONE_GAP_MS + 1 }), false, "throttled");
  assert.equal(sound.taskDoneSoundDecision({ ...base, lastAt: base.now - sound.TASK_DONE_GAP_MS }), true, "after the gap");
});

test("the browser's copy changes with the bootstrap; without Web Audio nothing plays and nothing throws", () => {
  assert.equal(client.taskDoneSound(), true);
  client.setTaskDoneSoundLocal(false);
  assert.equal(client.taskDoneSound(), false);
  assert.equal(client.taskTicked(true), false);
  client.setTaskDoneSoundLocal(undefined);
  assert.equal(client.taskDoneSound(), true, "a bootstrap without the field means the default");
  // No window here (as on the server): no AudioContext, no sound.
  assert.equal(client.taskTicked(true), false);
  assert.equal(client.taskTicked(false), false);
});

test("the command is documented for the API and the SDKs", () => {
  assert.ok(commandActionNames.includes("profile.taskDoneSound"));
  assert.match(read("sdk/typescript/flowplan.ts"), /action: "profile\.taskDoneSound";\s*taskDoneSound: boolean;/);
});

test("the surfaces chime on ticking off only, documents and databases do not", () => {
  const myTasks = read("modules/tasks/ui/my-tasks-actions.ts");
  // #1026: the tick is also what the undo keeps, so the condition is a constant (`ticking`).
  assert.match(myTasks, /const ticking = applied\.checked === true && !task\.checked;[\s\S]*?if \(ticking\) taskTicked\(true\);/);
  assert.match(myTasks, /if \(checked && !record\.done\) taskTicked\(true\);/);
  assert.match(read("modules/home/ui/widgets.tsx"), /taskTicked\(true\);\s*setDone\(/);
  for (const file of ["modules/screens/ui/editor.tsx", "modules/documents/ui/query-block-view.tsx"]) assert.doesNotMatch(read(file), /taskTicked|task-done-sound/, file);
  // The chime is drawn with Web Audio: no audio file, no host for the CSP.
  assert.doesNotMatch(read("modules/notifications/task-done-sound-client.ts"), /new Audio\(|\.mp3|\.ogg|\.wav|fetch\(/);
});

test("the stylesheet pops the ticked box only with full motion", () => {
  const css = read("app/globals.css");
  const at = css.indexOf("@media (prefers-reduced-motion: no-preference) {\n  :root:not([data-motion]) :is(.my-tasks-group li, .my-task-card, .home-tasks li) input[type=\"checkbox\"][data-ticked]");
  assert.ok(at > 0, "the animation is guarded by reduced motion and the motion setting");
  assert.match(css.slice(at, at + 400), /animation: task-tick \d+ms/);
  assert.match(css, /@keyframes task-tick \{/);
  assert.equal(tick.TASK_TICKED_ATTR, "data-ticked");
  for (const place of [".my-tasks-group li", ".my-task-card", ".home-tasks li"]) assert.ok(tick.TASK_TICK_SURFACES.includes(place), place);
  assert.match(read("modules/ui/motion.ts"), /box\.closest\(TASK_TICK_SURFACES\)/);
});

test("each person saves their choice; it comes with the bootstrap on every device and is validated", async () => {
  const anna = await account("done-sound-anna"),
    ben = await account("done-sound-ben");
  const wid = await createWorkspace(anna.id, "Done sound");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  assert.equal((await bootstrap(anna, wid)).taskDoneSound, true, "never chosen: on");
  assert.equal((await one<{ task_done_sound: number | null }>("SELECT task_done_sound FROM users WHERE id=?", anna.id))?.task_done_sound, null);

  assert.deepEqual(await command(anna, { action: "profile.taskDoneSound", taskDoneSound: false }), { taskDoneSound: false });
  assert.equal((await bootstrap(anna, wid)).taskDoneSound, false);
  assert.equal((await bootstrap(ben, wid)).taskDoneSound, true, "only for that person");

  assert.deepEqual(await command(anna, { action: "profile.taskDoneSound", taskDoneSound: true }), { taskDoneSound: true });
  assert.equal((await bootstrap(anna, wid)).taskDoneSound, true);
  await command(anna, { action: "profile.taskDoneSound", taskDoneSound: false });
  for (const bad of ["off", 0, null, undefined])
    await assert.rejects(() => command(anna, { action: "profile.taskDoneSound", taskDoneSound: bad }), statusOrZod(400));
  assert.equal((await bootstrap(anna, wid)).taskDoneSound, false, "a rejected value changes nothing");
});
