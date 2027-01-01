// Times follow the person's 12/24-hour setting everywhere (#1276): date
// properties without their own time format follow the reader's clock, the
// server remembers the clock a person's devices report (PUT
// /api/me/device-clock) and uses it on "automatic" for texts without a
// request (meeting mails and notifications, Live Activities, push), and
// GET /api/me/clock tells the apps what the server resolves.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { Field, Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-clock-1276-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.SMTP_HOST = "smtp.example.test";
process.env.SMTP_FROM = "Flowplan <flowplan@example.test>";
const { id, run, one } = await import("../lib/db");
const db = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { setMailSender } = await import("../lib/mail");
const { mailsSent } = await import("./helpers/mail-queue");
const { createApiToken } = await import("../lib/api-tokens");
const { registerMobileDevice } = await import("../lib/mobile-devices");
const { setUserClock, setDeviceClock, deviceClock, userClockHours, personClockHours, visitorClockHours } = await import("../lib/user-clock");
const { formatFieldDate, displayText, timeFormats } = await import("../lib/field-format");
const { formatDateValue } = await import("../lib/date-values");
const { propertyClock, formatDateValueHere, meetingWhenHere } = await import("../lib/clock-date");
const { calendarClock } = await import("../lib/database-calendar");
const { defaultColumnWidth } = await import("../lib/column-widths");
const { cellLabel } = await import("../lib/cell-label");
const { publicText } = await import("../lib/public-value");
const clock = await import("../lib/clock");
const { meetingWhen, meetingWhenOf, meetingWhenParams } = await import("../lib/scheduling/when-text");
const { notificationLine } = await import("../lib/notification-display");
const { dateReminderText } = await import("../lib/notification-body");
const { focusProps } = await import("../lib/live-activity-push");
const { quotaMessage } = await import("../lib/ai/quota");
const { withContentLocale } = await import("../lib/content-locale");
const handler = await import("../app/api/me/[action]/handler");

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const g = globalThis as { window?: unknown; document?: unknown };
afterEach(() => {
  delete g.window;
  clock.setClockPrefLocal("auto");
});

type Mail = { to: string; subject: string; text: string; html: string };
const sent: Mail[] = [];
setMailSender(async (m) => void sent.push(m as Mail));

async function account(name: string, locale = "en") {
  const uid = id(),
    cookie = randomUUID();
  await run("INSERT INTO users(id,subject,name,email,locale) VALUES(?,?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`, locale);
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", sha(cookie), uid, "[]", Date.now() + 3600_000);
  const user = { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as unknown as Identity;
  return { user, cookie: `flowplan_session=${cookie}`, sessionHash: sha(cookie) };
}

// ---- Date properties ----

const AT = "2026-12-17T21:05:00Z";
test("a date property without its own time format follows the reader's clock; 12 and 24 stay as set", () => {
  assert.deepEqual(timeFormats.map(([key]) => key), ["", "24", "12"], "the editor offers automatic first");
  assert.equal(timeFormats[0][1], "Automatisch");
  const auto = { type: "date" as const, format: "" };
  assert.match(formatFieldDate(AT, auto, "UTC", 12), /9:05 PM \(UTC\+00:00\)$/);
  assert.match(formatFieldDate(AT, auto, "UTC", 24), /21:05 \(UTC\+00:00\)$/);
  assert.match(formatFieldDate(AT, { ...auto, timeFormat: "24" }, "UTC", 12), /21:05/, "an explicit 24 stays");
  assert.match(formatFieldDate(AT, { ...auto, timeFormat: "12" }, "UTC", 24), /9:05 PM/, "an explicit 12 stays");
  // No reader known on the server: the page's language (German), 24 hours –
  // exports and calendar feeds stay as they were.
  assert.match(formatFieldDate(AT, auto, "UTC"), /21:05/);
  assert.match(displayText({ type: "date", format: "" }, AT, "UTC", 12), /9:05 PM/);
  assert.match(displayText({ type: "created_at", format: "" }, "2026-12-17 21:05:00", "UTC", 12), /9:05 PM/);
  assert.match(cellLabel({ id: "d", name: "Due", type: "date" }, AT, { zone: "UTC", hours: 12 }), /9:05 PM/);
  assert.equal(calendarClock(AT, "UTC", undefined, 12), "9:05 PM");
  assert.equal(calendarClock(AT, "UTC", "24", 12), "21:05");
  assert.equal(propertyClock(undefined, 12), 12);
  assert.equal(propertyClock("24", 12), 24);
  assert.equal(propertyClock("12", 24), 12);
  // formatDateValue itself has no clock (#1163): "12" or 24 hours.
  assert.match(formatDateValue(AT, "UTC", { time: "12" }), /9:05 PM/);
  assert.match(formatDateValue(AT, "UTC"), /21:05/);
});

test("in the browser, a property without a format follows the person's setting and the app's clock", () => {
  const auto = { type: "date" as const, format: "" };
  clock.setClockPrefLocal("12");
  assert.match(formatFieldDate(AT, auto, "UTC"), /9:05 PM/);
  assert.match(formatFieldDate(AT, { ...auto, timeFormat: "24" }, "UTC"), /21:05/);
  assert.equal(calendarClock(AT, "UTC"), "9:05 PM");
  assert.equal(defaultColumnWidth({ type: "date", noTime: false }, false), 130 + 60, "room for AM/PM");
  clock.setClockPrefLocal("auto");
  g.window = { FlowplanApp: { hours24: false } };
  assert.match(formatFieldDate(AT, auto, "UTC"), /9:05 PM/, "automatic: the app's clock");
  g.window = { FlowplanApp: { hours24: true } };
  assert.match(formatFieldDate(AT, { ...auto, timeFormat: "12" }, "UTC"), /9:05 PM/);
  assert.equal(defaultColumnWidth({ type: "date", noTime: false }, false), 130 + 40);
});

test("the editor stores automatic as no value and the consumers pass the reader's clock", () => {
  const view = read("components/database-view.tsx");
  assert.match(view, /value=\{fieldDraft\.timeFormat \|\| ""\}/);
  assert.match(view, /timeFormat: \(e\.target\.value \|\| undefined\)/);
  // Published pages and records: through lib/public-value.ts.
  assert.match(read("components/public-page.tsx"), /reader: PublicReader = \{ t, tag, hours,/);
  assert.match(read("components/public-record.tsx"), /hours: await requestClockHours\(locale\)/);
  const shown = publicText({ id: "at", name: "At", type: "date", format: "" } as Field, AT, { t: (_de, en) => en, tag: "en-US", hours: 12 });
  assert.match(shown, /9:05\s?PM/);
  assert.match(read("lib/public-embeds.ts"), /publicText\(f, r\.cells\[f\.id\], \{ t, tag: localeTag\(locale\), hours,/);
  assert.match(read("lib/public-timeline.ts"), /zone: "UTC", t, hours/);
  // lib/date-values.ts stays free of the clock's modules (#1163).
  assert.doesNotMatch(read("lib/date-values.ts"), /from "\.\/clock/);
  // Dates without a property follow the clock too.
  for (const file of ["components/record-activity.tsx", "components/page-properties.tsx", "components/rollup-value.tsx", "components/subspace-overview.tsx", "components/record-repeat.tsx"])
    assert.doesNotMatch(read(file), /formatDateValue\(/, file);
  for (const file of ["components/row-document.tsx", "components/setup-restore.tsx", "components/calls/call-history-views.tsx", "components/record-activity.tsx"])
    assert.doesNotMatch(read(file), /toLocaleString\(\s*LOCALE_TAG\s*,?\s*\)/, file);
  for (const file of ["components/page-comment.tsx", "components/topbar-edited.tsx"]) assert.doesNotMatch(read(file), /toLocaleString\(/, file);
});

test("dates of the inbox and fixed times of day follow the person's clock", () => {
  clock.setClockPrefLocal("12");
  assert.match(formatDateValueHere("2026-12-17T21:05:00Z", "UTC"), /9:05/);
  assert.match(formatDateValueHere("2026-12-17T21:05:00Z", "UTC", "24"), /21:05/, "the property's own format wins");
  assert.equal(clock.formatClockTime("09:00", "en-GB"), "9:00 am");
  clock.setClockPrefLocal("24");
  assert.equal(clock.formatClockTime("09:00", "en-US"), "09:00");
  assert.equal(clock.formatClockTime("not a time", "en-US"), "not a time");
  assert.match(read("components/chat/chat-dialogs.tsx"), /Tomorrow at \$\{formatClockTime\("09:00"\)\}/);
  assert.match(read("components/weekly-digest-settings.tsx"), /Every Monday at \$\{formatClockTime\("07:00"\)\}/);
});

test("a date reminder of a property with its own time format keeps it", () => {
  const params = JSON.stringify({ record: "Call", field: "Due", value: "2026-12-17T21:05:00Z", zone: "UTC", clock: "24" });
  assert.match(dateReminderText({ subtype: "date_reminder", params }, "en-US", 12)!, /21:05/);
  const without = JSON.stringify({ record: "Call", field: "Due", value: "2026-12-17T21:05:00Z", zone: "UTC" });
  assert.match(dateReminderText({ subtype: "date_reminder", params: without }, "en-US", 12)!, /9:05 PM/);
  const seen: (string | undefined)[] = [];
  notificationLine({ subtype: "date_reminder", kind: "reminder", params, body: "" } as never, (_de, en) => en, [], (x) => x, (_v, _z, own) => (seen.push(own), "x"));
  assert.deepEqual(seen, ["24"]);
});

// ---- Meetings ----

test("a meeting's time in a language and a clock, and back from the notification's params", () => {
  const at = Date.UTC(2026, 11, 17, 20, 0);
  assert.match(meetingWhen(at, 30, "UTC", "en-US", 24), /20:00 – 20:30 \(UTC\)$/);
  assert.match(meetingWhen(at, 30, "UTC", "en-US", 12), /8:00\sPM – 8:30\sPM \(UTC\)$/);
  assert.match(meetingWhen(at, 30, "UTC", "en-GB", 12), /8:00\spm – 8:30\spm/, "never a leading zero");
  assert.match(meetingWhen(at, 30, "UTC", "de-DE", 12), /8:00\sPM/);
  const params = Object.fromEntries(Object.entries(meetingWhenParams(at, 30, "UTC")).map(([k, v]) => [k, String(v)]));
  assert.deepEqual(meetingWhenOf(params), { at, minutes: 30, zone: "UTC" });
  assert.equal(meetingWhenOf({ start: "x", minutes: "30", zone: "UTC" }), null);
  assert.equal(meetingWhenOf({ start: String(at), minutes: "30", zone: "Not/AZone" }), null);
  // The inbox writes it anew in the page's clock; older ones keep their text.
  clock.setClockPrefLocal("24");
  const line = notificationLine(
    { subtype: "meeting_invite", kind: "meeting", body: "", params: JSON.stringify({ meeting: "Plan", when: "stored", ...params }) } as never,
    (_de, en) => en,
    [],
    (x) => x,
    undefined,
    meetingWhenHere,
  );
  assert.match(line.detail!, /20:00/);
  const old = notificationLine({ subtype: "meeting_invite", kind: "meeting", body: "", params: JSON.stringify({ meeting: "Plan", when: "stored" }) } as never, (_de, en) => en, [], (x) => x, undefined, meetingWhenHere);
  assert.equal(old.detail, "stored");
});

test("meeting invitations: each member's mail and notification in their own clock", async () => {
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
  await mailsSent();
  sent.splice(0);
  const m = (await command(anna, { action: "scheduling.create", workspaceId: wid, title: "Planning", start: `${day}T20:00`, timeZone: "UTC", duration: 30, members: [ben.id, cleo.id] })) as { id: string };
  await mailsSent();
  const mailOf = (who: Identity) => sent.find((x) => x.to === who.email)!;
  assert.match(mailOf(ben).text, /20:00 – 20:30 \(UTC\)/, "Ben chose 24 hours");
  assert.match(mailOf(cleo).text, /8:00\spm – 8:30\spm \(UTC\)/i, "Cleo's device reported 12 hours");
  const params = async (who: Identity) =>
    JSON.parse((await one<{ params: string }>("SELECT params FROM notifications WHERE user_id=? AND kind='meeting'", who.id))!.params) as Record<string, string>;
  const benNote = await params(ben);
  assert.match(benNote.when, /20:00/);
  assert.equal(benNote.zone, "UTC");
  assert.equal(benNote.minutes, "30");
  assert.ok(Number(benNote.start) > Date.now());
  assert.match((await params(cleo)).when, /8:00\spm/i);
  await command(anna, { action: "scheduling.cancel", meetingId: m.id });
});

// ---- Live Activities and the AI limit ----

test("Live Activities: the person's clock, numeric hours", () => {
  const labels = { locale: "en", timeZone: "UTC", focus: { focus: "Focus", break: "Break", until: "until {time}", stop: "End" }, timer: { label: "Timer" } };
  const state = { phase: "focus" as const, startedAt: 0, focusEndsAt: Date.UTC(2026, 11, 17, 9, 5), breakEndsAt: 0, task: null };
  assert.equal(focusProps(state, labels, false, 24).untilLabel, "until 09:05");
  assert.equal(focusProps(state, labels, false, 12).untilLabel, "until 9:05 AM");
  assert.equal(focusProps(state, labels, false).untilLabel, "until 9:05 AM", "no clock known: the app's locale, without a leading zero");
  assert.equal(focusProps(state, { ...labels, locale: "de" }, false).untilLabel, "until 09:05");
});

test("the AI limit names the reset time in the person's clock", () => {
  const state = { level: "person" as const, period: "day" as const, used: 10, limit: 10, resetAt: Date.UTC(2026, 11, 18, 13, 0) };
  const text = (hours: 24 | 12 | null) => withContentLocale("en", () => quotaMessage(state, { timeZone: "UTC" }, { own: false, device: false }, hours));
  assert.match(text(24), /13:00/);
  assert.match(text(12), /1:00\spm/i);
  assert.doesNotMatch(text(12), /01:00/);
});

// ---- The remembered device clock ----

test("users.device_hours24: migration 211, the remembered clock on automatic before the language", async () => {
  assert.ok(db.SCHEMA_VERSION >= 211, "the clock columns came with 211");
  const columns = (await db.all<{ name: string }>("SELECT * FROM users LIMIT 0")) as unknown as never[];
  void columns;
  const { user } = await account("Dora", "de");
  assert.equal(await deviceClock(user.id), null);
  assert.equal(await userClockHours(user.id, "de"), 24, "German without a device: 24 hours");
  assert.equal(await personClockHours(user.id), null);
  await setDeviceClock(user.id, false);
  assert.equal(await deviceClock(user.id), false);
  assert.equal(await userClockHours(user.id, "de"), 12, "automatic: the device's clock before the language");
  assert.equal(await userClockHours(user.id, "en", "en-GB"), 12, "and before the request's regional format");
  assert.equal(await personClockHours(user.id), 12);
  await setUserClock(user, "24");
  assert.equal(await userClockHours(user.id, "de"), 24, "the setting wins");
  assert.equal(await personClockHours(user.id), 24);
  const stored = await one<{ device_hours24: number; device_clock_at: number }>("SELECT device_hours24,device_clock_at FROM users WHERE id=?", user.id);
  assert.equal(stored?.device_hours24, 0);
  assert.ok(stored!.device_clock_at > 0);
  assert.equal(visitorClockHours("en", "en-GB,en;q=0.8"), 24);
  assert.equal(visitorClockHours("en", "en-US"), 12);
  assert.equal(visitorClockHours("de", null), 24);
  assert.match(read("lib/db.ts"), /ALTER TABLE users ADD COLUMN device_hours24 INTEGER/);
  assert.match(read("lib/db-driver/postgres-schema.json"), /device_hours24/);
});

test("the web app reports its clock once per session when it differs from the server's", async () => {
  const calls: boolean[] = [];
  const send = async (v: boolean) => void calls.push(v);
  const store = new Map<string, string>();
  g.window = { FlowplanDesktop: { hours24: true }, sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) } };
  assert.equal(clock.reportableHours24(), true);
  clock.reportDeviceClock(true, send);
  assert.deepEqual(calls, [], "the same as the server's: nothing sent");
  clock.reportDeviceClock(false, send);
  clock.reportDeviceClock(false, send);
  assert.deepEqual(calls, [true], "once");
  assert.equal(clock.reportableHours24({ navigator: { languages: [], language: "en-US" } }), false, "else the browser's own language");
  const bootstrapCode = read("components/workspace-app.tsx");
  assert.match(bootstrapCode, /reportDeviceClock\(boot\.deviceHours24/);
});

// ---- The endpoints ----

const params = (action: string) => ({ params: Promise.resolve({ action }) });
const url = (action: string) => `https://flowplan.example.test/api/me/${action}`;
const ORIGIN = "https://flowplan.example.test";

test("GET /api/me/clock and PUT /api/me/device-clock with a session, an API token and a device token", async () => {
  const eve = await account("Eve", "en-US");
  const wid = await createWorkspace(eve.user.id, "Eve");
  void (await bootstrap(eve.user, wid));
  const get = async (headers: Record<string, string>) => {
    const answer = await handler.GET(new Request(url("clock"), { headers }), params("clock"));
    return { status: answer.status, body: answer.status === 200 ? await answer.json() : null };
  };
  const put = async (headers: Record<string, string>, body: unknown, action = "device-clock") =>
    (await handler.PUT(new Request(url(action), { method: "PUT", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }), params(action))).status;

  // Not signed in.
  assert.equal((await get({})).status, 401);
  assert.equal(await put({ origin: ORIGIN }, { hours24: true }), 401);
  assert.equal((await get({ authorization: "Bearer fpd_unknownunknownunknownunknown" })).status, 401);
  // The session: automatic, English (US) remembered from the last visit – 12 hours.
  assert.deepEqual((await get({ cookie: eve.cookie })).body, { clock: "auto", hours24: false });
  assert.deepEqual((await get({ cookie: eve.cookie, "accept-language": "en-GB" })).body, { clock: "auto", hours24: true });
  assert.equal(await put({ cookie: eve.cookie }, { hours24: true }), 403, "a session needs the app's origin");
  assert.equal(await put({ cookie: eve.cookie, origin: ORIGIN }, { hours24: true }), 204);
  assert.deepEqual((await get({ cookie: eve.cookie })).body, { clock: "auto", hours24: true }, "the remembered device clock");
  // The device's time zone (#1994): alone or with the clock, each keeps the other.
  assert.equal(await put({ cookie: eve.cookie, origin: ORIGIN }, { timeZone: "Asia/Tokyo" }), 204);
  assert.equal((await bootstrap(eve.user, wid)).deviceZone, "Asia/Tokyo");
  assert.equal((await bootstrap(eve.user, wid)).deviceHours24, true);
  assert.equal(await put({ cookie: eve.cookie, origin: ORIGIN }, { hours24: true }), 204);
  assert.equal((await bootstrap(eve.user, wid)).deviceZone, "Asia/Tokyo");
  // Validation.
  for (const bad of [{}, { hours24: "true" }, { hours24: 1 }, { hours24: true, extra: 1 }, { timeZone: "Mars/Base" }, { timeZone: 1 }, "not json"])
    assert.equal(await put({ cookie: eve.cookie, origin: ORIGIN }, bad), 400, JSON.stringify(bad));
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
  assert.deepEqual((await get(deviceAuth)).body, { clock: "auto", hours24: false });
  assert.equal(await put(deviceAuth, { hours24: true }), 204);
  assert.equal(await deviceClock(eve.user.id), true);
  // The setting wins over every device.
  await setUserClock(eve.user, "12");
  assert.deepEqual((await get(deviceAuth)).body, { clock: "12", hours24: false });
  // A limit per person.
  let limited = false;
  for (let i = 0; i < 40 && !limited; i++) limited = (await put(deviceAuth, { hours24: true })) === 429;
  assert.ok(limited, "at most 30 per minute");
});

test("the endpoints are in the API table and the OpenAPI document", async () => {
  assert.match(read("app/api/[...path]/route.ts"), /\["me\/\[action\]", meAction\]/);
  const { openApiDocument } = await import("../lib/openapi");
  const doc = openApiDocument() as { paths: Record<string, Record<string, { security: unknown[]; responses: Record<string, unknown> }>> };
  assert.deepEqual(doc.paths["/api/me/clock"].get.security, [{ bearerAuth: [] }, { deviceToken: [] }]);
  assert.ok(doc.paths["/api/me/device-clock"].put.responses["204"]);
});

test("mail shows its times in the person's clock as well", () => {
  const files = readdirSync(new URL("../components/mail", import.meta.url)).map((name) => `components/mail/${name}`);
  const own = [...files, "components/record-mail.tsx"].flatMap((file) =>
    read(file)
      .split("\n")
      .filter((line) => /(timeStyle|hour): "/.test(line) && !/clockOptions\(|formatDateTime\(/.test(line))
      .map((line) => `${file}: ${line.trim()}`),
  );
  // Only the line above a quoted or forwarded text, which goes to others.
  assert.deepEqual(own.map((line) => line.split(":")[0]), ["components/mail/mail-compose.tsx"], own.join("\n"));
});
