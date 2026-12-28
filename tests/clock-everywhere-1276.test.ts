// Times follow the person's 12/24-hour setting everywhere (#1276): date
// properties without their own time format follow the reader's clock, the
// server remembers the clock a person's devices report (PUT
// /api/me/device-clock) and uses it on "automatic" for texts without a
// request (meeting mails and notifications, Live Activities, push), and
// GET /api/me/clock tells the apps what the server resolves.
// Fork: a fixed 24-hour clock and its own date format ("2026-12-17 21:05");
// the 12-hour expectations now assert 24 hours, the 12/24 picker, timeFormats,
// the AM/PM column width and the formatDateValue ban are dropped; device-clock
// storage, the endpoints, OpenAPI, migration and report-once stay.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { Field, Identity } from "../modules/shared/types";
import { z } from "zod";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-clock-1276-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.SMTP_HOST = "smtp.example.test";
process.env.SMTP_FROM = "Flowplan <flowplan@example.test>";
const { id, run, one } = await import("../modules/platform/db");
const db = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { setMailSender, flushMailQueue } = await import("../modules/notifications/mail");
const { createApiToken } = await import("../modules/auth/api-tokens");
const { registerMobileDevice } = await import("../modules/mobile/mobile-devices");
const { setUserClock, setDeviceClock, deviceClock, userClockHours, personClockHours, visitorClockHours } = await import("../modules/notifications/user-clock");
const { formatFieldDate, displayText } = await import("../modules/database-model/field-format");
const { formatDateValue } = await import("../modules/shared/date-values");
const { propertyClock, formatDateValueHere, meetingWhenHere } = await import("../modules/ui/clock-date");
const { calendarClock } = await import("../modules/database-model/database-calendar");
const { cellLabel } = await import("../modules/database-model/cell-label");
const { publicText } = await import("../modules/publishing/public-value");
const clock = await import("../modules/ui/clock");
const { meetingWhen, meetingWhenOf, meetingWhenParams } = await import("../modules/shared/when-text");
const { notificationLine } = await import("../modules/notifications/notification-display");
const { dateReminderText } = await import("../modules/notifications/notification-body");
const { focusProps } = await import("../modules/mobile/live-activity-push");
const { quotaMessage } = await import("../modules/ai/quota");
const { withContentLocale } = await import("../modules/platform/content-locale");
const handler = await import("../app/api/me/[action]/handler");
const { createdResult } = await import("./helpers/created-result");

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
// The parts of a browser window modules/ui/clock.ts reads.
type ClockWindow = {
  FlowplanApp?: { hours24: boolean };
  FlowplanDesktop?: { hours24: boolean };
  sessionStorage?: { getItem: (key: string) => string | null; setItem: (key: string, value: string) => void };
};
const setWindow = (window: ClockWindow) => Object.assign(globalThis, { window });
afterEach(() => {
  Reflect.deleteProperty(globalThis, "window");
  clock.setClockPrefLocal("auto");
});

type Mail = Parameters<NonNullable<Parameters<typeof setMailSender>[0]>>[0];
const sent: Mail[] = [];
setMailSender(async (m) => {
  sent.push(m);
});

async function account(name: string, locale = "en") {
  const uid = id(),
    cookie = randomUUID();
  await run("INSERT INTO users(id,subject,name,email,locale) VALUES(?,?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`, locale);
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", sha(cookie), uid, "[]", Date.now() + 3600_000);
  const user: Identity = { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
  return { user, cookie: `flowplan_session=${cookie}`, sessionHash: sha(cookie) };
}

// ---- Date properties ----

const AT = "2026-12-17T21:05:00Z";
const SHOWN = "2026-12-17 21:05";
test("a date property shows the fork's 24-hour format whatever the reader's clock or its own time format", () => {
  const auto = { type: "date" as const, format: "" };
  for (const hours of [12, 24, undefined] as const) assert.equal(formatFieldDate(AT, auto, "UTC", hours), SHOWN, String(hours));
  assert.equal(formatFieldDate(AT, { ...auto, timeFormat: "24" }, "UTC", 12), SHOWN);
  assert.equal(formatFieldDate(AT, { ...auto, timeFormat: "12" }, "UTC", 24), SHOWN);
  assert.equal(displayText({ type: "date", format: "" }, AT, "UTC", 12), SHOWN);
  assert.equal(displayText({ type: "created_at", format: "" }, "2026-12-17 21:05:00", "UTC", 12), SHOWN);
  assert.equal(cellLabel({ id: "d", name: "Due", type: "date" }, AT, { zone: "UTC", hours: 12 }), SHOWN);
  assert.equal(calendarClock(AT, "UTC", undefined, 12), "21:05");
  assert.equal(calendarClock(AT, "UTC", "12", 24), "21:05");
  assert.equal(propertyClock(undefined, 12), 12);
  assert.equal(propertyClock("24", 12), 24);
  assert.equal(propertyClock("12", 24), 12);
  // formatDateValue itself has no clock (#1163): "12" or 24 hours.
  assert.match(formatDateValue(AT, "UTC", { time: "12" }), /9:05 PM/);
  assert.match(formatDateValue(AT, "UTC"), /21:05/);
});

test("in the browser, neither the person's setting nor the app's clock changes a date property", () => {
  const auto = { type: "date" as const, format: "" };
  clock.setClockPrefLocal("12");
  assert.equal(formatFieldDate(AT, auto, "UTC"), SHOWN);
  assert.equal(formatFieldDate(AT, { ...auto, timeFormat: "24" }, "UTC"), SHOWN);
  assert.equal(calendarClock(AT, "UTC"), "21:05");
  clock.setClockPrefLocal("auto");
  setWindow({ FlowplanApp: { hours24: false } });
  assert.equal(formatFieldDate(AT, auto, "UTC"), SHOWN, "automatic: still 24 hours");
  setWindow({ FlowplanApp: { hours24: true } });
  assert.equal(formatFieldDate(AT, { ...auto, timeFormat: "12" }, "UTC"), SHOWN);
});

test("the consumers pass the reader's clock", () => {
  // Published pages and records: through modules/publishing/public-value.ts.
  assert.match(read("modules/publishing/ui/public-page.tsx"), /reader: PublicReader = \{ t, tag, hours,/);
  assert.match(read("modules/publishing/ui/public-record.tsx"), /hours: await requestClockHours\(locale\)/);
  const at: Field = { id: "at", name: "At", type: "date", format: "" };
  assert.equal(publicText(at, AT, { t: (_de, en) => en, tag: "en-US", hours: 12 }), SHOWN);
  assert.match(read("modules/publishing/public-embeds.ts"), /publicText\(f, r\.cells\[f\.id\], \{ t, tag: localeTag\(locale\), hours,/);
  assert.match(read("modules/publishing/public-timeline.ts"), /zone: "UTC", t, hours/);
  // modules/shared/date-values.ts stays free of the clock's modules (#1163).
  assert.doesNotMatch(read("modules/shared/date-values.ts"), /from "\.\/clock/);
  for (const file of ["modules/databases/ui/row-document.tsx", "modules/auth/ui/setup-restore.tsx", "modules/calls/ui/call-history-views.tsx", "modules/screens/ui/record-activity.tsx"])
    assert.doesNotMatch(read(file), /toLocaleString\(\s*LOCALE_TAG\s*,?\s*\)/, file);
});

test("dates of the inbox and fixed times of day stay in 24 hours", () => {
  clock.setClockPrefLocal("12");
  assert.match(formatDateValueHere("2026-12-17T21:05:00Z", "UTC"), /21:05/);
  assert.match(formatDateValueHere("2026-12-17T21:05:00Z", "UTC", "24"), /21:05/);
  assert.match(formatDateValueHere("2026-12-17T21:05:00Z", "UTC", "12"), /21:05/);
  assert.equal(clock.formatClockTime("09:00", "en-GB"), "09:00");
  clock.setClockPrefLocal("24");
  assert.equal(clock.formatClockTime("09:00", "en-US"), "09:00");
  assert.equal(clock.formatClockTime("not a time", "en-US"), "not a time");
  assert.match(read("modules/chat/ui/chat-dialogs.tsx"), /Tomorrow at \$\{formatClockTime\("09:00"\)\}/);
  assert.match(read("modules/notifications/ui/weekly-digest-settings.tsx"), /Every Monday at \$\{formatClockTime\("07:00"\)\}/);
});

// A notification as the inbox gets it, with the fields notificationLine reads.
type Note = Parameters<typeof notificationLine>[0];
const note = (fields: Pick<Note, "subtype" | "kind" | "params" | "body">): Note => ({ id: "n", row_id: null, thread_id: null, page_id: null, read_at: null, created_at: "", ...fields });

test("a date reminder stays in 24 hours and passes the property's own time format on", () => {
  const params = JSON.stringify({ record: "Call", field: "Due", value: "2026-12-17T21:05:00Z", zone: "UTC", clock: "24" });
  assert.match(dateReminderText({ subtype: "date_reminder", params }, "en-US", 12)!, /21:05/);
  const without = JSON.stringify({ record: "Call", field: "Due", value: "2026-12-17T21:05:00Z", zone: "UTC" });
  assert.match(dateReminderText({ subtype: "date_reminder", params: without }, "en-US", 12)!, /21:05/);
  const seen: (string | undefined)[] = [];
  notificationLine(note({ subtype: "date_reminder", kind: "reminder", params, body: "" }), (_de, en) => en, [], (x) => x, (_v, _z, own) => (seen.push(own), "x"));
  assert.deepEqual(seen, ["24"]);
});

// ---- Meetings ----

test("a meeting's time in a language and a clock, and back from the notification's params", () => {
  const at = Date.UTC(2026, 11, 17, 20, 0);
  for (const [tag, hours] of [["en-US", 24], ["en-US", 12], ["en-GB", 12], ["de-DE", 12]] as const)
    assert.equal(meetingWhen(at, 30, "UTC", tag, hours), "2026-12-17 20:00 – 20:30 (UTC)", `${tag} ${hours}`);
  const params = Object.fromEntries(Object.entries(meetingWhenParams(at, 30, "UTC")).map(([k, v]) => [k, String(v)]));
  assert.deepEqual(meetingWhenOf(params), { at, minutes: 30, zone: "UTC" });
  assert.equal(meetingWhenOf({ start: "x", minutes: "30", zone: "UTC" }), null);
  assert.equal(meetingWhenOf({ start: String(at), minutes: "30", zone: "Not/AZone" }), null);
  // The inbox writes it anew in the page's clock; older ones keep their text.
  clock.setClockPrefLocal("24");
  const line = notificationLine(
    note({ subtype: "meeting_invite", kind: "meeting", body: "", params: JSON.stringify({ meeting: "Plan", when: "stored", ...params }) }),
    (_de, en) => en,
    [],
    (x) => x,
    undefined,
    meetingWhenHere,
  );
  assert.match(line.detail!, /20:00/);
  const old = notificationLine(note({ subtype: "meeting_invite", kind: "meeting", body: "", params: JSON.stringify({ meeting: "Plan", when: "stored" }) }), (_de, en) => en, [], (x) => x, undefined, meetingWhenHere);
  assert.equal(old.detail, "stored");
});

test("meeting invitations: every member's mail and notification in 24 hours", async () => {
  const anna = (await account("Anna")).user,
    ben = (await account("Ben")).user,
    cleo = (await account("Cleo")).user;
  await setUserClock(ben, "24");
  await setDeviceClock(cleo.id, false);
  const wid = await createWorkspace(anna.id, "Team");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  await run("INSERT INTO members VALUES(?,?,?)", wid, cleo.id, "editor");
  await command(anna, { action: "workspace.modules", workspaceId: wid, turnOn: ["scheduling"] });
  const day = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  await flushMailQueue(Date.now() + 1000);
  sent.splice(0);
  const m = createdResult(await command(anna, { action: "scheduling.create", workspaceId: wid, title: "Planning", start: `${day}T20:00`, timeZone: "UTC", duration: 30, members: [ben.id, cleo.id] }));
  await flushMailQueue(Date.now() + 1000);
  const mailOf = (who: Identity) => sent.find((x) => x.to === who.email)!;
  assert.match(mailOf(ben).text, /20:00 – 20:30 \(UTC\)/, "Ben chose 24 hours");
  assert.match(mailOf(cleo).text, /20:00 – 20:30 \(UTC\)/, "Cleo's device reported 12 hours: still 24");
  const params = async (who: Identity) =>
    z.record(z.string(), z.string()).parse(JSON.parse((await one<{ params: string }>("SELECT params FROM notifications WHERE user_id=? AND kind='meeting'", who.id))!.params));
  const benNote = await params(ben);
  assert.match(benNote.when, /20:00/);
  assert.equal(benNote.zone, "UTC");
  assert.equal(benNote.minutes, "30");
  assert.ok(Number(benNote.start) > Date.now());
  assert.match((await params(cleo)).when, /20:00/);
  await command(anna, { action: "scheduling.cancel", meetingId: m.id });
});

// ---- Live Activities and the AI limit ----

test("Live Activities: 24 hours, numeric", () => {
  const labels = { locale: "en", timeZone: "UTC", focus: { focus: "Focus", break: "Break", until: "until {time}", stop: "End" }, timer: { label: "Timer" } };
  const state = { phase: "focus" as const, startedAt: 0, focusEndsAt: Date.UTC(2026, 11, 17, 9, 5), breakEndsAt: 0, task: null };
  assert.equal(focusProps(state, labels, false, 24).untilLabel, "until 09:05");
  assert.equal(focusProps(state, labels, false, 12).untilLabel, "until 09:05");
  assert.equal(focusProps(state, labels, false).untilLabel, "until 09:05", "no clock known: still 24 hours");
  assert.equal(focusProps(state, { ...labels, locale: "de" }, false).untilLabel, "until 09:05");
});

test("the AI limit names the reset time in 24 hours", () => {
  const state = { level: "person" as const, period: "day" as const, used: 10, limit: 10, resetAt: Date.UTC(2026, 11, 18, 13, 0) };
  const text = (hours: 24 | 12 | null) => withContentLocale("en", () => quotaMessage(state, { timeZone: "UTC" }, { own: false, device: false }, hours));
  assert.match(text(24), /13:00/);
  assert.match(text(12), /13:00/);
  assert.doesNotMatch(text(12), /pm/i);
});

// ---- The remembered device clock ----

test("users.device_hours24: migration 211, the remembered clock is stored but the texts stay 24 hours", async () => {
  await db.all<{ name: string }>("SELECT * FROM users LIMIT 0");
  const { user } = await account("Dora", "de");
  assert.equal(await deviceClock(user.id), null);
  assert.equal(await userClockHours(user.id, "de"), 24, "German without a device: 24 hours");
  assert.equal(await personClockHours(user.id), 24);
  await setDeviceClock(user.id, false);
  assert.equal(await deviceClock(user.id), false);
  assert.equal(await userClockHours(user.id, "de"), 24, "a 12-hour device does not change it");
  assert.equal(await userClockHours(user.id, "en", "en-US"), 24);
  assert.equal(await personClockHours(user.id), 24);
  await setUserClock(user, "12");
  assert.equal(await userClockHours(user.id, "en"), 24, "nor the setting");
  await setUserClock(user, "24");
  assert.equal(await userClockHours(user.id, "de"), 24, "the setting wins");
  assert.equal(await personClockHours(user.id), 24);
  const stored = await one<{ device_hours24: number; device_clock_at: number }>("SELECT device_hours24,device_clock_at FROM users WHERE id=?", user.id);
  assert.equal(stored?.device_hours24, 0);
  assert.ok(stored!.device_clock_at > 0);
  assert.equal(visitorClockHours("en", "en-GB,en;q=0.8"), 24);
  assert.equal(visitorClockHours("en", "en-US"), 24);
  assert.equal(visitorClockHours("de", null), 24);
  assert.match(read("modules/platform/db.ts"), /ALTER TABLE users ADD COLUMN device_hours24 INTEGER/);
  assert.match(read("modules/platform/db-driver/postgres-schema.json"), /device_hours24/);
});

test("the web app reports its clock once per session when it differs from the server's", async () => {
  const calls: boolean[] = [];
  const send = async (v: boolean) => (calls.push(v), new Response(null, { status: 204 }));
  const store = new Map<string, string>();
  setWindow({ FlowplanDesktop: { hours24: true }, sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) } });
  assert.equal(clock.reportableHours24(), true);
  clock.reportDeviceClock(true, send);
  assert.deepEqual(calls, [], "the same as the server's: nothing sent");
  clock.reportDeviceClock(false, send);
  clock.reportDeviceClock(false, send);
  assert.deepEqual(calls, [true], "once");
  assert.equal(clock.reportableHours24({ navigator: { languages: [], language: "en-US" } }), false, "else the browser's own language");
  const bootstrapCode = read("modules/app-shell/ui/preferences/use-shell-preferences.ts");
  assert.match(bootstrapCode, /reportDeviceClock\(boot\.deviceHours24/);
});

// ---- The endpoints ----

const params = (action: string) => ({ params: Promise.resolve({ action }) });
const url = (action: string) => `https://flowplan.example.test/api/me/${action}`;
const ORIGIN = "https://flowplan.example.test";

test("GET /api/me/clock and PUT /api/me/device-clock with a session, an API token and a device token", async () => {
  const eve = await account("Eve", "en-US");
  const wid = await createWorkspace(eve.user.id, "Eve");
  await bootstrap(eve.user, wid);
  const get = async (headers: Record<string, string>) => {
    const answer = await handler.GET(new Request(url("clock"), { headers }), params("clock"));
    return { status: answer.status, body: answer.status === 200 ? await answer.json() : null };
  };
  const putText = async (headers: Record<string, string>, text: string, action = "device-clock") =>
    (await handler.PUT(new Request(url(action), { method: "PUT", headers: { "content-type": "application/json", ...headers }, body: text }), params(action))).status;
  const put = async (headers: Record<string, string>, body: z.JSONType, action = "device-clock") => await putText(headers, JSON.stringify(body), action);

  // Not signed in.
  assert.equal((await get({})).status, 401);
  assert.equal(await put({ origin: ORIGIN }, { hours24: true }), 401);
  assert.equal((await get({ authorization: "Bearer fpd_unknownunknownunknownunknown" })).status, 401);
  // The session: automatic, English (US) – this fork answers 24 hours always.
  assert.deepEqual((await get({ cookie: eve.cookie })).body, { clock: "auto", hours24: true });
  assert.deepEqual((await get({ cookie: eve.cookie, "accept-language": "en-GB" })).body, { clock: "auto", hours24: true });
  assert.equal(await put({ cookie: eve.cookie }, { hours24: true }), 403, "a session needs the app's origin");
  assert.equal(await put({ cookie: eve.cookie, origin: ORIGIN }, { hours24: true }), 204);
  assert.deepEqual((await get({ cookie: eve.cookie })).body, { clock: "auto", hours24: true });
  // Validation.
  const badBodies: z.JSONType[] = [{}, { hours24: "true" }, { hours24: 1 }, { hours24: true, extra: 1 }];
  for (const bad of badBodies)
    assert.equal(await put({ cookie: eve.cookie, origin: ORIGIN }, bad), 400, JSON.stringify(bad));
  assert.equal(await putText({ cookie: eve.cookie, origin: ORIGIN }, "not json"), 400, "not json");
  assert.equal((await handler.GET(new Request(url("nope"), { headers: { cookie: eve.cookie } }), params("nope"))).status, 404);
  assert.equal(await put({ cookie: eve.cookie, origin: ORIGIN }, { hours24: true }, "clock"), 404);
  // A personal API token: reads with any scope, writes only with write access.
  const write = (await createApiToken(eve.user, { name: "Script", scope: "write" })).token;
  const readOnly = (await createApiToken(eve.user, { name: "Read", scope: "read" })).token;
  assert.deepEqual((await get({ authorization: `Bearer ${readOnly}` })).body, { clock: "auto", hours24: true });
  assert.equal(await put({ authorization: `Bearer ${readOnly}` }, { hours24: false }), 403);
  assert.equal(await put({ authorization: `Bearer ${write}` }, { hours24: false }), 204);
  assert.equal(await deviceClock(eve.user.id), false);
  // The app's device token (read-only elsewhere) may report its clock.
  const device = await registerMobileDevice(eve.user, eve.sessionHash, { installationId: randomUUID(), platform: "ios" });
  const deviceAuth = { authorization: `Bearer ${device.deviceToken}` };
  assert.deepEqual((await get(deviceAuth)).body, { clock: "auto", hours24: true }, "a 12-hour device: still 24");
  assert.equal(await put(deviceAuth, { hours24: true }), 204);
  assert.equal(await deviceClock(eve.user.id), true);
  // The setting is answered, the hours stay 24.
  await setUserClock(eve.user, "12");
  assert.deepEqual((await get(deviceAuth)).body, { clock: "12", hours24: true });
  // A limit per person.
  let limited = false;
  for (let i = 0; i < 40 && !limited; i++) limited = (await put(deviceAuth, { hours24: true })) === 429;
  assert.ok(limited, "at most 30 per minute");
});

test("the endpoints are in the API table and the OpenAPI document", async () => {
  assert.match(read("app/api/[...path]/route.ts"), /\["me\/\[action\]", meAction\]/);
  const { openApiDocument } = await import("../modules/api/openapi");
  const doc = openApiDocument();
  assert.deepEqual(doc.paths["/api/me/clock"].get.security, [{ bearerAuth: [] }, { deviceToken: [] }]);
  assert.ok(doc.paths["/api/me/device-clock"].put.responses["204"]);
});
