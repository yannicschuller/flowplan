// Organising mail (docs/specs/mail.md "Organising"; lib/mail-app/organise.ts,
// unsubscribe.ts, invite.ts): filter rules as IMAP searches and their plan,
// the vault's part, due sends with claims and the overdue question,
// snoozing and reminders, the times offered, List-Unsubscribe and
// calendar invitations.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  answers,
  claimSend,
  combineHits,
  conditionSearch,
  dueFollowUps,
  dueSends,
  dueSnoozed,
  emptyOrganise,
  fromLocalInput,
  holdsClaim,
  keywordOf,
  labelsOf,
  localInputValue,
  messageIdOf,
  normalizeOrganise,
  normalizeRule,
  planRules,
  rulesFor,
  timeChoices,
  withDate,
  CLAIM_STALE_MS,
  OVERDUE_ASK_MS,
  type FilterRule,
  type ScheduledSend,
} from "../lib/mail-app/organise";
import { normalizeContents } from "../lib/mail-app/accounts";
import { parseMailto, parseUnsubscribe } from "../lib/mail-app/unsubscribe";
import { dayIn, inviteCells, isInvitePart, parseInvite } from "../lib/mail-app/invite";

const rule = (over: Omit<Partial<FilterRule>, "actions"> & { actions?: Partial<FilterRule["actions"]> }): FilterRule => ({
  id: over.id ?? "r1",
  name: over.name ?? "",
  accountId: over.accountId === undefined ? "acc1" : over.accountId,
  enabled: over.enabled ?? true,
  match: over.match ?? "all",
  conditions: over.conditions ?? [{ field: "from", value: "news@example.org" }],
  actions: { move: null, markRead: false, flag: false, label: "", ...over.actions },
});

test("rules: each condition is an IMAP search the provider runs", () => {
  assert.deepEqual(conditionSearch({ field: "from", value: " news@example.org " }), { from: "news@example.org" });
  assert.deepEqual(conditionSearch({ field: "to", value: "me@x.org" }), { to: "me@x.org" });
  assert.deepEqual(conditionSearch({ field: "subject", value: "Rechnung" }), { subject: "Rechnung" });
  assert.deepEqual(conditionSearch({ field: "contains", value: "Kündigung" }), { text: "Kündigung" });
  assert.deepEqual(conditionSearch({ field: "listId", value: "<news.example.org>" }), { header: { name: "List-Id", value: "news.example.org" } });
});

test("rules: all conditions intersect, any unite", () => {
  assert.deepEqual(combineHits("all", [[1, 2, 3], [2, 3, 4], [3, 2]]), [2, 3]);
  assert.deepEqual(combineHits("any", [[5, 1], [2, 1]]), [1, 2, 5]);
  assert.deepEqual(combineHits("all", []), []);
});

test("rules: the plan sets flags first and a moved mail is left alone by later rules", () => {
  const plan = planRules([
    { rule: rule({ id: "a", actions: { markRead: true, move: "Newsletter" } }), uids: [1, 2] },
    { rule: rule({ id: "b", actions: { flag: true, label: "Wichtig" } }), uids: [2, 3] },
  ]);
  assert.deepEqual(plan.seen, [1, 2]);
  assert.deepEqual(plan.flagged, [3]);
  assert.deepEqual([...plan.labels], [["Wichtig", [3]]]);
  assert.deepEqual([...plan.moves], [["Newsletter", [1, 2]]]);
});

test("rules: only enabled ones that do something, for the account or all", () => {
  const rules = [
    rule({ id: "a", actions: { flag: true } }),
    rule({ id: "b", accountId: "acc2", actions: { flag: true } }),
    rule({ id: "c", accountId: null, actions: { markRead: true } }),
    rule({ id: "d", enabled: false, actions: { flag: true } }),
    rule({ id: "e" }),
  ];
  assert.deepEqual(rulesFor(rules, "acc1").map((r) => r.id), ["a", "c"]);
});

test("rules: normalized from the vault – conditions trimmed, labels as keywords, no move without an account", () => {
  const r = normalizeRule({ id: "x1", accountId: null, match: "any", conditions: [{ field: "subject", value: "  Hi " }, { field: "bogus", value: "x" }, { field: "from", value: " " }], actions: { move: "INBOX/x", label: "Rechnungen 2026 ä", markRead: true } });
  assert.ok(r);
  assert.deepEqual(r.conditions, [{ field: "subject", value: "Hi" }]);
  assert.equal(r.match, "any");
  assert.equal(r.actions.move, null);
  assert.equal(r.actions.label, "Rechnungen_2026_a");
  assert.equal(normalizeRule({ id: "x2", conditions: [] }), null);
  assert.equal(normalizeRule({ id: "../x", conditions: [{ field: "from", value: "a" }] }), null);
  assert.equal(keywordOf("\\Seen"), "Seen");
  assert.deepEqual(labelsOf(["\\Seen", "$Forwarded", "Rechnungen", "NonJunk", "Wichtig"]), ["Rechnungen", "Wichtig"]);
});

test("the vault keeps the organise part and drops what is broken; older vaults get an empty one", () => {
  const contents = normalizeContents({
    v: 1,
    accounts: [],
    organise: {
      rules: [{ id: "r1", accountId: "acc1", conditions: [{ field: "from", value: "a@b.c" }], actions: { flag: true } }, { id: "r1", conditions: [{ field: "from", value: "dup" }] }],
      scheduled: [
        { id: "s1", accountId: "acc1", due: 1000, folder: "Drafts", uid: 4, messageId: "<m@x>", from: "me@x.org", to: ["a@b.c"], subject: "Hi", recipients: "A", answered: { account: "acc2", folder: "INBOX", uid: 34 }, remindDays: 3, claim: null, error: "" },
        { id: "s2", accountId: "acc1", due: 1000, folder: "Drafts", messageId: "<m@x>", from: "me@x.org", to: [] },
      ],
      snoozed: [{ id: "z1", accountId: "acc1", folder: "Zurückgestellt", back: "INBOX", messageIds: ["<a@b>"], due: 5, subject: "S" }, { id: "z2", accountId: "acc1", folder: "Z", messageIds: [], due: 5 }],
      followUps: [{ id: "f1", accountId: "acc1", messageId: "<m@x>", subject: "Hi", recipients: "A", sentAt: 1, due: 2, fired: false }],
    },
  });
  assert.equal(contents.organise.rules.length, 1);
  assert.deepEqual(contents.organise.scheduled.map((s) => s.id), ["s1"]);
  assert.equal(contents.organise.scheduled[0].remindDays, 3);
  assert.deepEqual(contents.organise.scheduled[0].answered, { account: "acc2", folder: "INBOX", uid: 34 });
  assert.deepEqual(contents.organise.snoozed.map((s) => s.id), ["z1"]);
  assert.equal(contents.organise.followUps.length, 1);
  assert.deepEqual(normalizeContents({ v: 1 }).organise, emptyOrganise());
  assert.deepEqual(normalizeOrganise("nonsense"), emptyOrganise());
});

const send = (over: Partial<ScheduledSend>): ScheduledSend => ({
  id: "s",
  accountId: "acc1",
  due: 0,
  folder: "Drafts",
  uid: 1,
  messageId: "<m@x>",
  from: "me@x.org",
  to: ["a@b.c"],
  subject: "",
  recipients: "",
  answered: null,
  remindDays: 0,
  claim: null,
  error: "",
  ...over,
});

test("sending later: due ones go, long overdue ones after unlocking are asked about, others' fresh claims wait", () => {
  const now = 10 * 3600_000;
  const unlockedAt = now - 60_000;
  const list = [
    send({ id: "future", due: now + 60_000 }),
    send({ id: "now", due: now - 30_000 }),
    send({ id: "justBefore", due: unlockedAt - OVERDUE_ASK_MS + 1000 }),
    send({ id: "overnight", due: now - 8 * 3600_000 }),
    send({ id: "otherTab", due: now - 1000, claim: { by: "tab2", at: now - 1000 } }),
    send({ id: "staleClaim", due: now - 1000, claim: { by: "tab2", at: now - CLAIM_STALE_MS - 1 } }),
    send({ id: "failed", due: now - 1000, error: "550 no" }),
  ];
  const { send: go, ask } = dueSends(list, now, "tab1", unlockedAt);
  assert.deepEqual(go.map((s) => s.id), ["now", "justBefore", "staleClaim"]);
  assert.deepEqual(ask.map((s) => s.id), ["overnight"]);
});

test("sending later: a claim holds against another tab until it is stale", () => {
  let state = { ...emptyOrganise(), scheduled: [send({ id: "s1" })] };
  state = claimSend(state, "s1", "tab1", 1000);
  assert.ok(holdsClaim(state, "s1", "tab1"));
  // The other tab, applying its claim to the newest vault (after a conflict), gets nothing.
  const other = claimSend(state, "s1", "tab2", 2000);
  assert.ok(!holdsClaim(other, "s1", "tab2"));
  assert.ok(holdsClaim(claimSend(state, "s1", "tab2", 1000 + CLAIM_STALE_MS), "s1", "tab2"));
});

test("sending later: the Date header is the time it really goes, the rest byte for byte", () => {
  const raw = new TextEncoder().encode("Date: Mon, 1 Jan 2026 08:00:00 +0000\r\nFrom: a@b.c\r\nMessage-ID: <Abc@X>\r\n\r\nDate: in the body stays\r\n");
  const out = new TextDecoder().decode(withDate(raw, "Tue, 2 Jan 2026 09:30:00 +0000"));
  assert.equal(out, "Date: Tue, 2 Jan 2026 09:30:00 +0000\r\nFrom: a@b.c\r\nMessage-ID: <Abc@X>\r\n\r\nDate: in the body stays\r\n");
  assert.equal(messageIdOf(raw), "<abc@x>");
  const folded = new TextEncoder().encode("From: a@b.c\r\nDate: Mon,\r\n 1 Jan 2026\r\nSubject: x\r\n\r\nbody");
  assert.equal(new TextDecoder().decode(withDate(folded, "NEW")), "From: a@b.c\r\nDate: NEW\r\nSubject: x\r\n\r\nbody");
});

test("snoozed mail and reminders fall due; an answer names the sent mail", () => {
  assert.deepEqual(dueSnoozed([{ id: "a", accountId: "x", folder: "Z", back: "INBOX", messageIds: ["<m>"], due: 5, subject: "" }, { id: "b", accountId: "x", folder: "Z", back: "INBOX", messageIds: ["<m>"], due: 50, subject: "" }], 10).map((s) => s.id), ["a"]);
  const f = { id: "f", accountId: "x", messageId: "<m@x>", subject: "", recipients: "", sentAt: 0, due: 5, fired: false };
  assert.equal(dueFollowUps([f, { ...f, id: "g", fired: true }], 10).length, 1);
  assert.ok(answers("<M@x>", { inReplyTo: "<m@x>" }));
  assert.ok(answers("<m@x>", { references: "<a@b> <m@x>" }));
  assert.ok(answers("<m@x>", { references: ["<m@x>"] }));
  assert.ok(!answers("<m@x>", { inReplyTo: "<n@x>", references: null }));
});

test("the times offered: tomorrow 8:00, Monday 8:00, later today only while it is still today", () => {
  // A Wednesday, 10:15 local time.
  const wed = new Date(2026, 11, 16, 10, 15);
  const snooze = timeChoices(wed, "snooze");
  assert.deepEqual(snooze.map((c) => c.key), ["later", "tomorrow", "monday"]);
  assert.equal(new Date(snooze[0].at).getHours(), 13);
  assert.equal(new Date(snooze[1].at).getDate(), 17);
  assert.equal(new Date(snooze[1].at).getHours(), 8);
  assert.equal(new Date(snooze[2].at).getDay(), 1);
  assert.equal(new Date(snooze[2].at).getDate(), 21);
  const sendLate = timeChoices(new Date(2026, 11, 16, 20, 0), "send");
  assert.deepEqual(sendLate.map((c) => c.key), ["tomorrow", "afternoon", "monday"]);
  // On a Monday "next week" is the Monday after.
  assert.equal(new Date(timeChoices(new Date(2026, 11, 21, 9, 0), "send")[2].at).getDate(), 28);
  const at = new Date(2026, 0, 2, 9, 5).getTime();
  assert.equal(localInputValue(at), "2026-01-02T09:05");
  assert.equal(fromLocalInput("2026-01-02T09:05"), at);
  assert.equal(fromLocalInput("tomorrow"), null);
});

test("List-Unsubscribe: mailto with its subject and body, https, one-click, the list's name", () => {
  const headers = [
    { key: "list-unsubscribe", value: "<mailto:leave@news.example.org?subject=unsubscribe%20me&body=id%3D42>,\r\n <https://news.example.org/u?id=42>" },
    { key: "list-unsubscribe-post", value: "List-Unsubscribe=One-Click" },
    { key: "list-id", value: '"Example News" <news.example.org>' },
  ];
  assert.deepEqual(parseUnsubscribe(headers), {
    mailto: { address: "leave@news.example.org", subject: "unsubscribe me", body: "id=42" },
    https: "https://news.example.org/u?id=42",
    oneClick: true,
    list: "Example News",
  });
  // Only what is in angle brackets; http: and javascript: never.
  assert.equal(parseUnsubscribe([{ key: "List-Unsubscribe", value: "http://x.org/u, <javascript:alert(1)>" }]), null);
  assert.equal(parseUnsubscribe([{ key: "List-Unsubscribe", value: "<http://x.org/u>" }]), null);
  assert.equal(parseUnsubscribe([{ key: "Subject", value: "x" }]), null);
  assert.equal(parseUnsubscribe([{ key: "List-Unsubscribe", value: "<https://user:pw@x.org/u>" }]), null);
  // A subject without one: "unsubscribe"; no header injection; "+" stays.
  assert.deepEqual(parseMailto("mailto:a+b@x.org"), { address: "a+b@x.org", subject: "unsubscribe", body: "" });
  assert.equal(parseMailto("mailto:a@x.org?subject=x%0D%0ABcc:%20evil@y.org")!.subject, "x Bcc: evil@y.org");
  assert.equal(parseMailto("mailto:not-an-address"), null);
  assert.equal(parseMailto("https://x.org"), null);
  assert.deepEqual(parseUnsubscribe([{ key: "List-Unsubscribe", value: "<https://x.org/u>" }]), { mailto: null, https: "https://x.org/u", oneClick: false, list: "" });
});

const ics = (event: string, method = "REQUEST") =>
  `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nMETHOD:${method}\r\nBEGIN:VTIMEZONE\r\nTZID:Europe/Berlin\r\nBEGIN:STANDARD\r\nDTSTART:19701025T030000\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\nBEGIN:VEVENT\r\n${event}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

test("invitations: a timed event in its zone, UTC, floating, all-day and a duration", () => {
  const berlin = parseInvite(
    ics("UID:abc@x\r\nSUMMARY:Planung\\, Q1\r\nLOCATION:Raum 2\r\nORGANIZER;CN=\"Lena H\":mailto:Lena@partner.test\r\nDTSTART;TZID=Europe/Berlin:20270114T100000\r\nDTEND;TZID=Europe/Berlin:20270114T113000"),
    "UTC",
  );
  assert.ok(berlin);
  assert.equal(berlin.title, "Planung, Q1");
  assert.equal(berlin.start, "2027-01-14T09:00Z");
  assert.equal(berlin.end, "2027-01-14T10:30Z");
  assert.equal(berlin.method, "REQUEST");
  assert.deepEqual(berlin.organizer, { name: "Lena H", email: "lena@partner.test" });
  assert.equal(berlin.location, "Raum 2");
  assert.equal(parseInvite(ics("DTSTART;TZID=Europe/Berlin:20270714T100000\r\nDURATION:PT45M"), "UTC")!.end, "2027-07-14T08:45Z");
  assert.equal(parseInvite(ics("DTSTART:20270114T090000Z"), "UTC")!.end, "2027-01-14T09:00Z");
  // Floating and Outlook's zone names: in the person's zone.
  assert.equal(parseInvite(ics("DTSTART:20270114T100000"), "America/New_York")!.start, "2027-01-14T15:00Z");
  assert.equal(parseInvite(ics('DTSTART;TZID="W. Europe Standard Time":20270114T100000'), "Europe/Berlin")!.start, "2027-01-14T09:00Z");
  const allDay = parseInvite(ics("DTSTART;VALUE=DATE:20270114\r\nDTEND;VALUE=DATE:20270116\r\nRRULE:FREQ=YEARLY"), "UTC")!;
  assert.deepEqual([allDay.allDay, allDay.start, allDay.end, allDay.recurring], [true, "2027-01-14", "2027-01-15", true]);
  assert.equal(parseInvite(ics("DTSTART;VALUE=DATE:20270114"), "UTC")!.end, "2027-01-14");
  assert.ok(parseInvite(ics("DTSTART:20270114T090000Z", "CANCEL"), "UTC")!.cancelled);
  assert.equal(parseInvite("BEGIN:VCALENDAR\r\nBEGIN:VTODO\r\nEND:VTODO\r\nEND:VCALENDAR", "UTC"), null);
  assert.equal(parseInvite(ics("SUMMARY:no start"), "UTC"), null);
  assert.ok(isInvitePart({ mimeType: "text/calendar; method=REQUEST", filename: null }));
  assert.ok(isInvitePart({ mimeType: "application/octet-stream", filename: "invite.ICS" }));
  assert.ok(!isInvitePart({ mimeType: "text/plain", filename: "notes.txt" }));
});

test("invitations become a record: the view's start and end, the day only for a property without time", () => {
  const timed = { title: "Retro", start: "2027-01-14T23:30Z", end: "2027-01-15T00:30Z", allDay: false };
  assert.deepEqual(inviteCells(timed, { title: "t", start: { id: "s" }, end: { id: "e" } }, "Europe/Berlin", "Termin"), { t: "Retro", s: "2027-01-14T23:30Z", e: "2027-01-15T00:30Z" });
  assert.deepEqual(inviteCells(timed, { title: "t", start: { id: "s", noTime: true }, end: null }, "Europe/Berlin", "Termin"), { t: "Retro", s: "2027-01-15" });
  assert.deepEqual(inviteCells({ title: "", start: "2027-01-14", end: "2027-01-14", allDay: true }, { title: "t", start: { id: "s" }, end: { id: "e" } }, "UTC", "Termin"), { t: "Termin", s: "2027-01-14" });
  assert.equal(dayIn("2027-01-14T23:30Z", "America/New_York"), "2027-01-14");
  assert.equal(dayIn("2027-01-14", "Europe/Berlin"), "2027-01-14");
});
