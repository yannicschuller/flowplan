// Rights matrix, addresses that take the token of a device or an API token
// in place of a session: the phone app and its widgets, the share extension,
// the watch, the browser clipper. Each person has one of each.
import { randomBytes } from "node:crypto";
import { EDITORS, EVERYONE } from "./matrix";
import { hidden, open, people, type Content } from "./world";
import { today } from "./routes-content";
import { gate, READERS, sessionOf, type ListCase, type RouteCase, type Routes } from "./routes-common";
import type { Identity } from "../../lib/types";
const { id, run } = await import("../../lib/db");
const { hash } = await import("../../lib/auth");

type Kind = "phone" | "share" | "watch" | "clipper";
const tokens = new Map<string, Record<Kind, string>>();
const PREFIX = { phone: "fpd", share: "fps", watch: "fpw", clipper: "fp" };
for (const me of Object.values(people)) {
  const mine = Object.fromEntries(Object.entries(PREFIX).map(([kind, prefix]) => [kind, `${prefix}_${randomBytes(30).toString("base64url")}`])) as Record<Kind, string>;
  tokens.set(me.id, mine);
  const session = hash(sessionOf(me));
  const now = Date.now();
  await run(
    "INSERT INTO mobile_devices(id,user_id,installation_id,session_token,platform,name,token_hash,share_token_hash,created_at,last_seen_at) VALUES(?,?,?,?,'ios','Phone',?,?,?,?)",
    id(), me.id, id(), session, hash(mine.phone), hash(mine.share), now, now,
  );
  await run(
    "INSERT INTO watch_tokens(id,user_id,session_token,watch_id,platform,name,token_hash,created_at,last_used_at) VALUES(?,?,?,?,'watchos','Watch',?,?,?)",
    id(), me.id, session, id(), hash(mine.watch), now, now,
  );
  await run("INSERT INTO api_tokens(id,user_id,name,scope,token_hash,prefix,created_at) VALUES(?,?,'Clipper','clipper',?,?,?)", id(), me.id, hash(mine.clipper), mine.clipper.slice(0, 10), now);
}
const by = (kind: Kind) => ({ signedOut: true as const, headers: (_c: Content, me: Identity) => ({ authorization: `Bearer ${tokens.get(me.id)![kind]}` }) });
const list = (kind: Kind, more: Partial<ListCase> = {}): ListCase => ({ list: EVERYONE, ...by(kind), ...more });
const one = (kind: Kind, as: RouteCase["as"], body: RouteCase["body"], more: Partial<RouteCase> = {}): RouteCase => ({ as, body, ...by(kind), ...more });

const shorthand = { today, zone: "UTC" };
const widget = (kind: string, config: Record<string, unknown> = {}) => ({ kind, config });
// Widgets that show whatever is the person's, and ones set to a page, as if
// it had been readable when they were set up.
const own = ["tasks", "calendar", "pinned", "mentions", "journal", "time", "meeting", "study", "event", "reading", "inbox", "chat", "call", "onthisday", "progress", "jobs"].map((kind) => widget(kind));
const over = (c: Content) => [
  widget("capture", { targetId: c.plan }),
  widget("tasks", { source: "view", pageId: c.plan }),
  widget("tasks", { source: "page", pageId: c.text }),
  widget("calendar", { sources: [{ pageId: c.plan, viewId: "days" }] }),
  widget("pinned", { mode: "page", pageId: c.text }),
  widget("counter", { pageId: c.plan, aggregate: "sum", fieldId: "amount" }),
  widget("journal", { journalId: c.journal }),
  widget("deadline", { pageId: c.plan, rowId: c.locked }),
  widget("study", { pageIds: [c.deck] }),
  widget("event", { calendars: [`${c.plan}:days`] }),
];
const widgets = (list: object[]) => ({ ...shorthand, widgets: list });
const batch = (type: string, more: Record<string, unknown>) => ({ ...shorthand, actions: [{ clientId: id(), type, ...more }] });
const NOT_DONE = { is: /"ok":false/, why: "a batch answers for each action whether it was done" };

export const deviceRoutes: Routes = {
  "GET mobile/summary": list("phone", { query: `today=${today}&zone=UTC` }),
  "GET mobile/admin-summary": list("phone", { list: ["admin"], ownerSeesNothingPrivate: "refused, only administrators" }),
  "POST mobile/register": gate(EVERYONE, 400, "registers one's own phone; tried by tests/mobile-devices.test.ts", { body: {} }),
  "DELETE mobile/register": gate(EVERYONE, 404, "there is no such address", {}),
  "GET mobile/widgets/options": ["tasks", "calendar", "counter", "pinned", "capture", "journal", "study"].map((kind) => list("phone", { name: kind, query: `kind=${kind}` })),
  "POST mobile/widgets/data": [
    list("phone", { name: "their own", body: widgets(own) }),
    list("phone", { name: "set to private pages", body: widgets(over(hidden)) }),
    list("phone", { name: "set to pages of the open space", body: widgets(over(open)) }),
  ],
  "POST mobile/widgets/action": [
    one("phone", EDITORS, { action: "capture.note", targetId: "[plan]", title: "A thought" }, { name: "capture" }),
    one("phone", EDITORS, { action: "timer.start", pageId: "[plan]", rowId: "[first]", fieldId: "hours" }, { name: "a timer" }),
  ],
  "GET mobile/capture/targets": list("phone"),
  "GET mobile/capture/spotlight": list("phone"),
  "GET mobile/capture/entries": list("phone", { query: "q=record" }),
  "GET mobile/capture/fields": list("phone", { query: "target=[plan]", list: EDITORS }),
  "GET mobile/capture/records": one("phone", EDITORS, undefined, { query: "target=[plan]&field=after&q=record" }),
  "POST mobile/capture/save": one("phone", EDITORS, { targetId: "[plan]", title: "A thought", text: "A thought", today }),
  "POST mobile/capture/parse": list("phone", { body: { text: "A thought", today, targetId: hidden.plan }, ownerSeesNothingPrivate: "only what was typed" }),
  "GET mobile/intents/pages": list("phone", { query: "q=document" }),
  "GET mobile/intents/search": list("phone", { query: "q=document" }),
  "GET mobile/intents/workspaces": list("phone", { ownerSeesNothingPrivate: "names of workspaces" }),
  "POST mobile/intents/focus": list("phone", { body: {}, ownerSeesNothingPrivate: "the focus of the person's own phone" }),
  "POST mobile/notifications": gate(EVERYONE, 404, "a notification of nobody", { ...by("phone"), body: { action: "read", notificationId: "[doc]" } }),
  "GET mobile/share/conversations": list("share"),
  "POST mobile/share/send": one("share", READERS, (c) => ({ channelId: c.channel, messageId: id(), text: "Look at this" })),
  "GET watch/snapshot": list("watch", { query: "zone=UTC" }),
  "GET watch/pins": list("phone", { ownerSeesNothingPrivate: "none are set" }),
  "GET watch/devices": list("phone", { ownerSeesNothingPrivate: "the person's own watches" }),
  "POST watch/pins": one("phone", EDITORS, { pageId: "[plan]", rowId: "[first]", fieldId: "state", label: "State" }),
  "POST watch/token": gate(EVERYONE, 400, "pairs one's own watch; tried by tests/watch-api.test.ts", { ...by("phone"), body: {} }),
  "DELETE watch/pins": gate(EVERYONE, 200, "a pin of nobody is no pin", { ...by("phone"), query: "id=[doc]" }),
  "POST watch/actions": [
    one("watch", EDITORS, (c) => batch("timer.start", { pageId: c.plan, rowId: c.first, fieldId: "hours" }), { name: "a timer", empty: NOT_DONE }),
    one("watch", EDITORS, (c) => batch("capture", { text: "A thought", targetId: c.plan }), { name: "capture", empty: NOT_DONE }),
    one("watch", READERS, (c) => batch("chat.reply", { conversation: c.channel, text: "Yes" }), { name: "chat", empty: NOT_DONE }),
  ],
  "GET clipper/targets": list("clipper"),
  "POST clipper/save": one("clipper", EDITORS, { mode: "bookmark", target: { workspaceId: "[workspace]", spaceId: "[space]" }, url: "https://example.test/", title: "Read later" }),
};
