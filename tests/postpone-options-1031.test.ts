// "Verschieben nach …" with the person's own postpone options (#1031,
// modules/shared/postpone-options.ts, modules/tasks/user-postpone-options.ts, command
// `profile.postponeOptions`): the stored list, where each option moves a
// task now – in the person's time zone, across the clock changes – which
// options are left out (past, not this week, no time to keep), the rule for
// all-day and timed tasks, and the server's validation.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import type { PostponeChoice, PostponeItem, PostponeKind, PostponeOption } from "../modules/shared/postpone-options";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-postpone-1031-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { commandActionNames } = await import("../modules/api/openapi");
const { tasksBatchInput } = await import("../modules/api/my-tasks-batch");
const p = await import("../modules/shared/postpone-options");
const client = await import("../modules/tasks/postpone-options-client");

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const BERLIN = "Europe/Berlin";
// A moment as a wall time in a zone.
const at = (local: string, zone = BERLIN) => p.wallInstant(local.slice(0, 10), local.slice(11, 16), zone).epochMilliseconds;
const allOn = p.DEFAULT_POSTPONE_OPTIONS.map((o) => ({ ...o, on: true }));
const opt = <K extends PostponeKind>(kind: K) => p.postponeOptionsOf(allOn).find((o): o is Extract<PostponeOption, { kind: K }> => o.kind === kind)!;
const docTask = (due: string | null): PostponeItem => ({ due, dueAt: null, canTime: false });
const allDay = (due: string | null): PostponeItem => ({ due, dueAt: null, canTime: true });
const timed = (dueAt: string): PostponeItem => ({ due: dueAt.slice(0, 10), dueAt, canTime: true });
const keys = (choices: PostponeChoice[]) => choices.map((c) => c.key);

// 2026-12-10 is a Thursday.
const THU_10 = { at: at("2026-12-10T10:00"), zone: BERLIN };

test("the stored list: every option once, in order, defaults for what is missing or broken", () => {
  const defaults = p.postponeOptionsOf(null);
  assert.deepEqual(defaults.map((o) => o.kind), [...p.POSTPONE_KINDS]);
  assert.deepEqual(defaults.filter((o) => o.on).map((o) => o.kind), ["tomorrow", "nextWeek", "inAWeek"], "on by default: close to the old menu");
  assert.equal(p.isDefaultPostponeOptions(defaults), true);
  assert.deepEqual(p.postponeOptionsOf("kaputt"), defaults);
  const stored = p.postponeOptionsOf(
    JSON.stringify([
      { kind: "thisEvening", on: true, time: "19:30" },
      { kind: "thisEvening", on: false, time: "20:00" },
      { kind: "laterToday", on: true, hours: 5 },
      { kind: "weekend", on: true, day: 7, time: "10:00" },
      "nonsense",
    ]),
  );
  assert.deepEqual(stored.find((o) => o.kind === "thisEvening"), { kind: "thisEvening", on: true, time: "19:30" }, "the first of a kind counts");
  assert.deepEqual(stored.find((o) => o.kind === "laterToday"), { kind: "laterToday", on: false, hours: 3 }, "an unknown number of hours: the default");
  assert.deepEqual(stored.find((o) => o.kind === "weekend"), { kind: "weekend", on: true, day: 7, time: "10:00" });
  assert.equal(p.isDefaultPostponeOptions(stored), false);
  const changed = p.withPostponeOption(defaults, { kind: "inAWeek", on: false });
  assert.equal(changed.find((o) => o.kind === "inAWeek")!.on, false);
  assert.equal(changed.length, p.POSTPONE_KINDS.length);
});

test("validation: known kinds, each once, real times, hours, days and weekdays", () => {
  const ok = (value: readonly object[] | string | null) => p.postponeOptionsSchema.safeParse(value).success;
  assert.equal(ok(null), true);
  assert.equal(ok([]), true);
  assert.equal(ok(allOn), true);
  assert.equal(ok([{ kind: "tomorrow", on: true, time: "09:00" }]), true);
  for (const bad of [
    [{ kind: "tomorrow", on: true, time: "9:00" }],
    [{ kind: "tomorrow", on: true, time: "24:00" }],
    [{ kind: "tomorrow", on: true, time: "09:60" }],
    [{ kind: "tomorrow", on: "yes", time: "09:00" }],
    [{ kind: "laterToday", on: true, hours: 5 }],
    [{ kind: "laterThisWeek", on: true, days: 1, time: "09:00" }],
    [{ kind: "laterThisWeek", on: true, days: 6, time: "09:00" }],
    [{ kind: "weekend", on: true, day: 5, time: "09:00" }],
    [{ kind: "nextWeek", on: true, day: 0, time: "09:00" }],
    [{ kind: "nextWeek", on: true, day: 8, time: "09:00" }],
    [{ kind: "nextMonth", on: true }],
    [{ kind: "inAWeek", on: true }, { kind: "inAWeek", on: false }],
    [...allOn, { kind: "inAWeek", on: true }],
    "tomorrow",
  ])
    assert.equal(ok(bad), false, JSON.stringify(bad));
});

test("where each option moves an all-day record on a Thursday morning", () => {
  const item = allDay("2026-12-09");
  const target = (kind: PostponeKind) => p.postponeTarget(opt(kind), item, THU_10);
  // Time-based options set their time …
  assert.deepEqual(target("laterToday"), { day: "2026-12-10", time: "13:00" });
  assert.deepEqual(target("thisEvening"), { day: "2026-12-10", time: "18:00" });
  assert.deepEqual(target("tomorrowEvening"), { day: "2026-12-11", time: "18:00" });
  // … the others keep an all-day record all-day.
  assert.deepEqual(target("tomorrow"), { day: "2026-12-11", time: null });
  assert.deepEqual(target("laterThisWeek"), { day: "2026-12-12", time: null });
  assert.deepEqual(target("weekend"), { day: "2026-12-12", time: null });
  assert.deepEqual(target("nextWeek"), { day: "2026-12-14", time: null });
  assert.deepEqual(target("inAWeek"), { day: "2026-12-17", time: null });
  // Sunday as the weekend, Wednesday of next week.
  assert.deepEqual(p.postponeTarget({ kind: "weekend", on: true, day: 7, time: "10:00" }, item, THU_10), { day: "2026-12-13", time: null });
  assert.deepEqual(p.postponeTarget({ kind: "nextWeek", on: true, day: 3, time: "09:00" }, item, THU_10), { day: "2026-12-16", time: null });
});

test("a record with a time gets each option's time; 'In a week' and 'Today' keep its own", () => {
  const item = timed("2026-12-09T14:30");
  const value = (kind: PostponeKind) => {
    const target = p.postponeTarget(opt(kind), item, THU_10);
    return target && p.postponeValue(target, item, BERLIN);
  };
  assert.equal(value("tomorrow"), "2026-12-11T09:00", "a wall time stays a wall time");
  assert.equal(value("nextWeek"), "2026-12-14T09:00");
  assert.equal(value("weekend"), "2026-12-12T09:00");
  assert.equal(value("inAWeek"), "2026-12-17T14:30");
  const today = p.postponeChoices(allOn, item, THU_10).find((c) => c.key === "today");
  assert.equal(today?.value, "2026-12-10T14:30");
  // An instant stays an instant (09:00 in Berlin in winter is 08:00Z).
  const instant = timed("2026-12-09T13:30:00Z");
  assert.equal(p.itemTime(instant, BERLIN), "14:30");
  assert.equal(p.postponeValue(p.postponeTarget(opt("tomorrow"), instant, THU_10)!, instant, BERLIN), "2026-12-11T08:00:00Z");
  assert.equal(p.postponeValue(p.postponeTarget(opt("inAWeek"), instant, THU_10)!, instant, BERLIN), "2026-12-17T13:30:00Z");
});

test("a task in a document has a day only: no time-based options, never a time", () => {
  const item = docTask("2026-12-09");
  const choices = p.postponeChoices(allOn, item, THU_10);
  assert.deepEqual(keys(choices), ["today", "tomorrow", "laterThisWeek", "weekend", "nextWeek", "inAWeek"]);
  for (const choice of choices) assert.match(choice.value, /^\d{4}-\d{2}-\d{2}$/);
  // A date property without times behaves the same, even with a time stored.
  const noTime = { due: "2026-12-09", dueAt: "2026-12-09T14:30", canTime: false };
  assert.equal(p.postponeValue(p.postponeTarget(opt("tomorrow"), noTime, THU_10)!, noTime, BERLIN), "2026-12-11");
});

test("options in the past, no longer today or past this week are left out", () => {
  const item = allDay("2026-12-09");
  // 18:00 has passed: no "This evening"; +3 h from 22:30 is tomorrow.
  const late = { at: at("2026-12-10T22:30"), zone: BERLIN };
  assert.equal(p.postponeTarget(opt("thisEvening"), item, late), null);
  assert.equal(p.postponeTarget(opt("laterToday"), item, late), null);
  assert.deepEqual(p.postponeTarget({ kind: "laterToday", on: true, hours: 1 }, item, late), { day: "2026-12-10", time: "23:30" });
  // Exactly 18:00 is not ahead any more.
  assert.equal(p.postponeTarget(opt("thisEvening"), item, { at: at("2026-12-10T18:00"), zone: BERLIN }), null);
  // Rounded up to the quarter hour; 23:50 + 1 h is tomorrow.
  assert.deepEqual(p.postponeTarget({ kind: "laterToday", on: true, hours: 1 }, item, { at: at("2026-12-10T10:01"), zone: BERLIN }), { day: "2026-12-10", time: "11:15" });
  assert.equal(p.postponeTarget({ kind: "laterToday", on: true, hours: 1 }, item, { at: at("2026-12-10T23:50"), zone: BERLIN }), null);
  // "Später diese Woche" only until Sunday: Thursday + 2 is Saturday, Saturday + 2 is Monday.
  assert.ok(p.postponeTarget(opt("laterThisWeek"), item, THU_10));
  assert.equal(p.postponeTarget(opt("laterThisWeek"), item, { at: at("2026-12-12T10:00"), zone: BERLIN }), null);
  // On Saturday the weekend option means the next Saturday; Sunday the next day.
  const sat = { at: at("2026-12-12T10:00"), zone: BERLIN };
  assert.deepEqual(p.postponeTarget(opt("weekend"), item, sat), { day: "2026-12-19", time: null });
  assert.deepEqual(p.postponeTarget({ kind: "weekend", on: true, day: 7, time: "09:00" }, item, sat), { day: "2026-12-13", time: null });
  // On Sunday "Nächste Woche" is the next day.
  assert.deepEqual(p.postponeTarget(opt("nextWeek"), item, { at: at("2026-12-13T10:00"), zone: BERLIN }), { day: "2026-12-14", time: null });
});

test("the menu: Today first when not due today, only options switched on, nothing that changes nothing", () => {
  assert.deepEqual(keys(p.postponeChoices(p.DEFAULT_POSTPONE_OPTIONS, docTask("2026-12-01"), THU_10)), ["today", "tomorrow", "nextWeek", "inAWeek"]);
  assert.deepEqual(keys(p.postponeChoices(p.DEFAULT_POSTPONE_OPTIONS, docTask("2026-12-10"), THU_10)), ["tomorrow", "nextWeek", "inAWeek"], "due today: no Today");
  assert.deepEqual(keys(p.postponeChoices(p.DEFAULT_POSTPONE_OPTIONS, docTask("2026-12-11"), THU_10)), ["today", "nextWeek", "inAWeek"], "due tomorrow: no Tomorrow");
  assert.deepEqual(keys(p.postponeChoices(p.DEFAULT_POSTPONE_OPTIONS, docTask(null), THU_10)), ["today", "tomorrow", "nextWeek", "inAWeek"]);
  // A record already tomorrow at 09:00: "Tomorrow" changes nothing; at 10:00 it moves it to 09:00.
  assert.ok(!keys(p.postponeChoices(p.DEFAULT_POSTPONE_OPTIONS, timed("2026-12-11T09:00"), THU_10)).includes("tomorrow"));
  assert.ok(keys(p.postponeChoices(p.DEFAULT_POSTPONE_OPTIONS, timed("2026-12-11T10:00"), THU_10)).includes("tomorrow"));
  // An instant due today in Berlin (00:30 local = 23:30Z the day before) counts as today.
  assert.ok(!keys(p.postponeChoices(p.DEFAULT_POSTPONE_OPTIONS, timed("2026-12-09T23:30:00Z"), THU_10)).includes("today"));
});

test("time zones: today and the targets are the person's", () => {
  // 2026-12-10 23:30 UTC is already Friday in Tokyo, still Thursday in New York.
  const moment = Date.parse("2026-12-10T23:30:00Z");
  assert.equal(p.postponeToday({ at: moment, zone: "Asia/Tokyo" }), "2026-12-11");
  assert.equal(p.postponeToday({ at: moment, zone: "America/New_York" }), "2026-12-10");
  const item = allDay(null);
  assert.deepEqual(p.postponeTarget(opt("tomorrow"), item, { at: moment, zone: "Asia/Tokyo" }), { day: "2026-12-12", time: null });
  assert.deepEqual(p.postponeTarget(opt("tomorrow"), item, { at: moment, zone: "America/New_York" }), { day: "2026-12-11", time: null });
  // An instant written in Tokyo: 09:00 there is 00:00Z.
  const tokyo = timed("2026-12-10T05:00:00Z");
  const target = p.postponeTarget(opt("tomorrow"), tokyo, { at: moment, zone: "Asia/Tokyo" })!;
  assert.equal(p.postponeValue(target, tokyo, "Asia/Tokyo"), "2026-12-12T00:00:00Z");
});

test("clock changes: later today counts real hours, a skipped time moves on", () => {
  // Berlin, 2027-03-28: 02:00 becomes 03:00. From 01:30 one hour later is 03:30.
  const spring = { at: at("2027-03-28T01:30"), zone: BERLIN };
  assert.deepEqual(p.postponeTarget({ kind: "laterToday", on: true, hours: 1 }, allDay(null), spring), { day: "2027-03-28", time: "03:30" });
  // "Tomorrow 02:30" on that day does not exist: an instant record gets 03:30 (01:30Z).
  const instant = timed("2027-03-26T09:00:00Z");
  const eve = { at: at("2027-03-27T12:00"), zone: BERLIN };
  const target = p.postponeTarget({ kind: "tomorrow", on: true, time: "02:30" }, instant, eve)!;
  assert.deepEqual(target, { day: "2027-03-28", time: "02:30" });
  assert.equal(p.postponeValue(target, instant, BERLIN), "2027-03-28T01:30:00Z");
  // New York, 2026-11-01: 02:00 EDT becomes 01:00 EST. From 00:30 EDT two hours later is 01:30 EST.
  const fall = { at: Date.parse("2026-11-01T04:30:00Z"), zone: "America/New_York" };
  const later = p.postponeTarget({ kind: "laterToday", on: true, hours: 2 }, allDay(null), fall)!;
  assert.deepEqual(later, { day: "2026-11-01", time: "01:30" });
  assert.equal(p.wallInstant(later.day, later.time!, "America/New_York").toString(), "2026-11-01T05:30:00Z", "the repeated hour: the first one");
  // A week across the change keeps the wall time.
  const before = timed("2027-03-24T08:00:00Z");
  const week = p.postponeTarget(opt("inAWeek"), before, { at: at("2027-03-24T12:00"), zone: BERLIN })!;
  assert.deepEqual(week, { day: "2027-03-31", time: "09:00" });
  assert.equal(p.postponeValue(week, before, BERLIN), "2027-03-31T07:00:00Z");
});

test("several tasks at once and a picked date: each by its own rule", () => {
  const now = THU_10;
  const fallback = { day: "2026-12-10", time: "18:00" };
  // "This evening" for a task in a document: its day only.
  assert.equal(p.postponeValueFor("thisEvening", allOn, docTask("2026-12-01"), now, fallback), "2026-12-10");
  assert.equal(p.postponeValueFor("thisEvening", allOn, allDay("2026-12-01"), now, fallback), "2026-12-10T18:00");
  assert.equal(p.postponeValueFor("tomorrow", allOn, allDay("2026-12-01"), now, fallback), "2026-12-11");
  assert.equal(p.postponeValueFor("tomorrow", allOn, timed("2026-12-01T07:00"), now, fallback), "2026-12-11T09:00");
  assert.equal(p.postponeValueFor("today", allOn, timed("2026-12-01T07:00"), now, fallback), "2026-12-10T07:00");
  assert.equal(p.postponeValueFor("today", allOn, docTask(null), now, fallback), "2026-12-10");
  // A picked date with a time, read back in the zone.
  assert.deepEqual(p.targetOfValue("2026-12-24", BERLIN), { day: "2026-12-24", time: null });
  assert.deepEqual(p.targetOfValue("2026-12-24T17:00", BERLIN), { day: "2026-12-24", time: "17:00" });
  assert.deepEqual(p.targetOfValue("2026-12-24T16:00:00Z", BERLIN), { day: "2026-12-24", time: "17:00" });
  assert.equal(p.targetOfValue("morgen", BERLIN), null);
  assert.equal(p.postponeValue({ day: "2026-12-24", time: "17:00" }, docTask(null), BERLIN), "2026-12-24");
  // The batch takes a record's date with a time; a task in a document keeps a day.
  const item = (due: string) => ({ kind: "record", pageId: crypto.randomUUID(), rowId: crypto.randomUUID(), due });
  assert.equal(tasksBatchInput.safeParse({ items: [item("2026-12-11T09:00")], op: { kind: "due" } }).success, true);
  assert.equal(tasksBatchInput.safeParse({ items: [item("2026-12-11T08:00:00Z")], op: { kind: "due" } }).success, true);
  assert.equal(tasksBatchInput.safeParse({ items: [item("2026-12-11T25:00")], op: { kind: "due" } }).success, false);
  const task = { kind: "task", pageId: crypto.randomUUID(), index: 0, text: "x", due: "2026-12-11T09:00" };
  assert.equal(tasksBatchInput.safeParse({ items: [task], op: { kind: "due" } }).success, false);
});

test("the target at the right of a choice", () => {
  const today = "2026-12-10";
  const h24 = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;
  assert.equal(p.formatPostponeTarget({ day: today, time: "18:00" }, today, "en-GB", h24), "18:00");
  assert.equal(p.formatPostponeTarget({ day: "2026-12-11", time: "09:00" }, today, "en-GB", h24), "Fri, 09:00");
  assert.equal(p.formatPostponeTarget({ day: "2026-12-11", time: null }, today, "en-GB", h24), "Fri");
  assert.equal(p.formatPostponeTarget({ day: "2026-12-17", time: null }, today, "en-GB", h24), "2026-12-17 (Thu)");
  assert.match(p.formatPostponeTarget({ day: "2026-12-11", time: "18:00" }, today, "en-US", { hour: "numeric", minute: "2-digit", hourCycle: "h12" }), /^Fri, 18:00$/);
  assert.match(p.formatPostponeTarget({ day: "2026-12-11", time: "09:00" }, today, "de-DE", h24), /^Fr\.?, 09:00$/);
});

test("profile.postponeOptions: stored per person, delivered with the bootstrap, refused when invalid", async () => {
  const person = async (name: string) => {
    const uid = id();
    await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
    return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
  };
  const anna = await person("anna");
  const ben = await person("ben");
  const wid = await createWorkspace(anna.id, "Postpone");
  await createWorkspace(ben.id, "Ben");
  assert.deepEqual((await bootstrap(anna, wid)).postponeOptions, p.postponeOptionsOf(null));
  const mine = [{ kind: "thisEvening", on: true, time: "19:00" }, { kind: "inAWeek", on: false }];
  const answer = z.object({ postponeOptions: z.array(z.looseObject({ kind: z.string() })) }).parse(await command(anna, { action: "profile.postponeOptions", postponeOptions: mine }));
  assert.equal(answer.postponeOptions.length, p.POSTPONE_KINDS.length);
  assert.deepEqual(answer.postponeOptions.find((o) => o.kind === "thisEvening"), { kind: "thisEvening", on: true, time: "19:00" });
  assert.deepEqual((await bootstrap(anna, wid)).postponeOptions, answer.postponeOptions);
  for (const bad of [[{ kind: "tomorrow", on: true, time: "25:00" }], "tomorrow", [{ kind: "inAWeek", on: true }, { kind: "inAWeek", on: true }]])
    await assert.rejects(() => command(anna, { action: "profile.postponeOptions", postponeOptions: bad }));
  assert.deepEqual((await bootstrap(anna, wid)).postponeOptions, answer.postponeOptions, "a refused value changes nothing");
  // null and the defaults themselves are stored as NULL.
  await command(anna, { action: "profile.postponeOptions", postponeOptions: null });
  assert.deepEqual((await bootstrap(anna, wid)).postponeOptions, p.postponeOptionsOf(null));
  await command(anna, { action: "profile.postponeOptions", postponeOptions: p.DEFAULT_POSTPONE_OPTIONS });
  const { one } = await import("../modules/platform/db");
  assert.equal((await one<{ postpone_options: string | null }>("SELECT postpone_options FROM users WHERE id=?", anna.id))?.postpone_options, null);
  assert.ok(commandActionNames.includes("profile.postponeOptions"), "documented in the API");
});

test("the browser's copy and the wiring", () => {
  client.setPostponeOptionsLocal([{ kind: "laterToday", on: true, hours: 2 }]);
  assert.deepEqual(client.postponeOptions().find((o) => o.kind === "laterToday"), { kind: "laterToday", on: true, hours: 2 });
  client.setPostponeOptionsLocal(null);
  assert.deepEqual(client.postponeOptions(), p.postponeOptionsOf(null));
  const menu = read("modules/tasks/ui/move-to-menu.tsx");
  assert.match(menu, /postponeChoices\(/);
  assert.match(menu, /"Datum wählen …", "Pick a date …"/);
  assert.match(menu, /"Kein Datum", "No date"/);
  assert.match(read("modules/tasks/ui/my-task-menu.tsx"), /\{picker\}/, "the task's menu (and the start page's widget) has the date dialog too");
  assert.match(read("modules/settings/ui/user/appearance.tsx"), /<PostponeSettings \/>/);
  assert.match(read("modules/settings/settings-tabs.ts"), /"postpone-options"/);
  assert.match(read("modules/settings-kit/settings-sections.ts"), /anchor: "postpone-options"/);
  assert.match(read("modules/platform/db.ts"), /ALTER TABLE users ADD COLUMN postpone_options TEXT/);
});
