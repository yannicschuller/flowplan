// "Zugang für jemanden anfragen" (#528, modules/workspaces/share-requests.ts): a reader
// asks those who may share a page to give someone read access; approving
// is Share → People → View → Add, the first decision wins.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import { rejectionStatus } from "./helpers/rejection";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-share-requests-"));
const { run, one, all, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { requirePage } = await import("../modules/workspaces/permissions");
const { acceptInvites } = await import("../modules/auth/auth");
const { pageShares } = await import("../modules/workspaces/page-share");
const requests = await import("../modules/workspaces/share-requests");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,1)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
// Ada owns the workspace, Olaf too; Rita reads, Eddi edits; Gus is a guest.
const ada = await person("Ada"),
  olaf = await person("Olaf"),
  rita = await person("Rita"),
  eddi = await person("Eddi"),
  sam = await person("Sam"),
  gus = await person("Gus");
const wid = await createWorkspace(ada.id, "Familie");
await run("INSERT INTO members VALUES(?,?,?)", wid, olaf.id, "owner");
await run("INSERT INTO members VALUES(?,?,?)", wid, rita.id, "viewer");
await run("INSERT INTO members VALUES(?,?,?)", wid, eddi.id, "editor");
const as = (user: Identity) => async <Input extends { action: string }>(b: Input) => await command(user, { workspaceId: wid, ...b });
const requestReply = z.object({
  status: z.string(),
  mine: z.array(z.object({ id: z.string(), email: z.string() })),
  people: z.array(z.object({ email: z.string().nullish() })),
  requests: z.array(z.unknown()),
  pending: z.array(z.unknown()),
});
function assertRequestReply(value: Awaited<ReturnType<typeof command>>): asserts value is z.infer<typeof requestReply> {
  requestReply.parse(value);
}
const team = (await bootstrap(ada, wid)).spaces[0].id;
const insurance = createdResult(await as(ada)({ action: "page.create", spaceId: team, title: "Reiseversicherung", kind: "document" })).id;
const other = createdResult(await as(ada)({ action: "page.create", spaceId: team, title: "Steuer", kind: "document" })).id;
await as(ada)({ action: "page.share", pageId: other, email: gus.email, role: "viewer" });
const canRead = async (user: Identity, pageId: string) => {
  try {
    await requirePage(user, pageId);
    return true;
  } catch {
    return false;
  }
};
const notes = async (user: Identity) =>
  await all<{ id: string; subtype: string; body: string; params: string | null; link: string | null; excerpt: string | null }>(
    "SELECT id,subtype,body,params,link,excerpt FROM notifications WHERE user_id=? AND kind='share_request' ORDER BY created_at,seq",
    user.id,
  );

test("who may ask: members who read but don't share – not guests, owners or tokens", async () => {
  const page = await one<Parameters<typeof requests.mayRequestShare>[1]>("SELECT * FROM pages WHERE id=?", insurance);
  assert.ok(page);
  assert.equal(await requests.mayRequestShare(rita, page), true);
  assert.equal(await requests.mayRequestShare(eddi, page), true, "an editor can't add people either");
  assert.equal(await requests.mayRequestShare(ada, page), false, "owners add people themselves");
  assert.equal(await requests.mayRequestShare({ ...rita, apiScope: "write" }, page), false);
  assert.equal((await pageShares(rita, insurance)).mayRequest, true);
  assert.equal((await pageShares(ada, insurance)).mayRequest, false);
  await assert.rejects(async () => await as(ada)({ action: "share.request", pageId: insurance, email: sam.email }), /selbst hinzufügen|add people yourself/);
  // A guest can't ask, not even for the page shared with them.
  assert.equal((await pageShares(gus, other)).mayRequest, false);
  await assert.rejects(async () => await as(gus)({ action: "share.request", pageId: other, email: sam.email }), /Gäste|Guests/);
  await assert.rejects(async () => await command({ ...rita, apiScope: "write" }, { workspaceId: wid, action: "share.request", pageId: insurance, email: sam.email }));
  // Nobody outside, and never more than viewing.
  await assert.rejects(async () => await as(sam)({ action: "share.request", pageId: insurance, email: "x@example.test" }));
  await assert.rejects(async () => await as(rita)({ action: "share.request", pageId: insurance, email: sam.email, role: "editor" }));
  await assert.rejects(async () => await as(rita)({ action: "share.request", pageId: insurance, email: rita.email }), /bereits Zugriff|already have access/);
});

test("a request reaches those who may share, approving is Share → People → View", async () => {
  const result = await as(rita)({ action: "share.request", pageId: insurance, email: "SAM@example.test", message: "Er  reist nächste Woche." });
  assertRequestReply(result);
  assert.equal(result.status, "requested");
  // Rita sees her own request – and nothing of the access list's addresses.
  assert.deepEqual(result.mine.map((r) => r.email), [sam.email]);
  assert.deepEqual(result.requests, []);
  assert.ok(result.people.every((p) => !p.email));
  // Both owners are told, with the address and the message; Rita and Eddi not.
  for (const owner of [ada, olaf]) {
    const [n] = await notes(owner);
    assert.equal(n.subtype, "share_request");
    assert.equal(n.body, `Rita bittet um Zugang zu „Reiseversicherung“ für ${sam.email}`);
    assert.equal(JSON.parse(n.params!).email, sam.email);
    assert.equal(n.excerpt, "Er reist nächste Woche.");
  }
  assert.equal((await notes(eddi)).length, 0);
  // The owners see it in the Share dialog.
  const shares = await pageShares(ada, insurance);
  assert.deepEqual(shares.requests.map((r) => [r.email, r.requestedBy, r.messages]), [[sam.email, ["Rita"], ["Er reist nächste Woche."]]]);
  // Only those who share decide.
  await assert.rejects(async () => await as(eddi)({ action: "share.request.decide", pageId: insurance, email: sam.email, decision: "approve" }), /Nur Eigentümer/);
  await assert.rejects(async () => await as(rita)({ action: "share.request.decide", pageId: insurance, email: sam.email, decision: "approve" }), /Nur Eigentümer/);
  assert.ok(!(await canRead(sam, insurance)));
  const decided = await as(olaf)({ action: "share.request.decide", pageId: insurance, email: sam.email, decision: "approve" });
  assert.ok(decided instanceof Object && "decision" in decided);
  assert.equal(decided.decision, "approve");
  assert.equal("shared" in decided, false, "the mail details stay in the command");
  // As after Share → People → View → Add: a guest with this page, viewing only.
  assert.ok(await canRead(sam, insurance));
  await assert.rejects(async () => await requirePage(sam, insurance, true), /Keine Berechtigung/);
  assert.ok(await one("SELECT 1 FROM workspace_guests WHERE workspace_id=? AND user_id=?", wid, sam.id));
  assert.equal((await one<{ role: string }>("SELECT role FROM grants WHERE resource_id=? AND user_id=?", insurance, sam.id))!.role, "viewer");
  assert.match((await one<{ body: string }>("SELECT body FROM notifications WHERE user_id=? AND kind='share'", sam.id))!.body, /Olaf hat „Reiseversicherung“ mit dir geteilt/);
  // The first decision wins: Ada's notification is gone, her click is too late.
  assert.equal((await notes(ada)).length, 0);
  assert.equal((await notes(olaf)).length, 0);
  await assert.rejects(async () => await as(ada)({ action: "share.request.decide", pageId: insurance, email: sam.email, decision: "decline" }), /schon entschieden|already been decided/);
  // Rita hears the outcome.
  const [outcome] = await notes(rita);
  assert.equal(outcome.subtype, "share_request_approved");
  assert.equal(outcome.body, `Zugang zu „Reiseversicherung“ für ${sam.email} genehmigt`);
  assert.deepEqual((await pageShares(rita, insurance)).mine, []);
  assert.ok(await one("SELECT 1 FROM audit WHERE action='share.request.approved' AND actor_id=? AND resource_id=?", olaf.id, insurance));
  assert.ok(await one("SELECT 1 FROM audit WHERE action='share.request' AND actor_id=?", rita.id));
  assert.equal(await one("SELECT 1 FROM audit WHERE detail LIKE ?", `%${sam.email}%`), undefined, "no address in the activity log");
});

test("an address without an account gets the invitation; a decline changes nothing", async () => {
  await as(rita)({ action: "share.request", pageId: insurance, email: "tom@example.test" });
  await as(ada)({ action: "share.request.decide", pageId: insurance, email: "tom@example.test", decision: "approve" });
  // Without e-mail the owner gets the invitation's link with it (tests/page-share.test.ts).
  assert.deepEqual((await pageShares(ada, insurance)).pending.map(({ inviteToken, ...p }) => [p, !!inviteToken]), [[{ email: "tom@example.test", role: "viewer" }, true]]);
  const tom = await person("Tom");
  await acceptInvites({ ...tom }, true);
  assert.ok(await canRead(tom, insurance));
  // Declined: no access, Rita is told.
  await as(rita)({ action: "share.request", pageId: insurance, email: "una@example.test" });
  await as(ada)({ action: "share.request.decide", pageId: insurance, email: "una@example.test", decision: "decline" });
  assert.equal(await one("SELECT 1 FROM invite_grants WHERE email='una@example.test'"), undefined);
  assert.equal(await one("SELECT 1 FROM invites WHERE email='una@example.test'"), undefined);
  assert.equal((await notes(rita)).at(-1)!.subtype, "share_request_declined");
  assert.ok(await one("SELECT 1 FROM audit WHERE action='share.request.declined' AND actor_id=?", ada.id));
});

test("someone with access keeps it: approving never narrows an editor to viewing", async () => {
  await as(rita)({ action: "share.request", pageId: insurance, email: eddi.email });
  const result = await as(ada)({ action: "share.request.decide", pageId: insurance, email: eddi.email, decision: "approve" });
  assert.ok(result instanceof Object && "already" in result);
  assert.equal(result.already, true);
  assert.ok(await requirePage(eddi, insurance, true));
  assert.equal(await one("SELECT 1 FROM grants WHERE resource_id=? AND user_id=?", insurance, eddi.id), undefined);
});

test("duplicates merge: one notification, one decision, everyone who asked hears it", async () => {
  await as(rita)({ action: "share.request", pageId: insurance, email: "vera@example.test" });
  // Rita again: the same request with the newer message, no new notification.
  await as(rita)({ action: "share.request", pageId: insurance, email: "vera@example.test", message: "Bitte!" });
  await as(eddi)({ action: "share.request", pageId: insurance, email: "Vera@example.test" });
  assert.equal((await all("SELECT 1 FROM notifications WHERE user_id=? AND kind='share_request' AND link=?", ada.id, "share-request:vera@example.test")).length, 1);
  const [entry] = (await pageShares(ada, insurance)).requests;
  assert.deepEqual(entry.requestedBy, ["Rita", "Eddi"]);
  assert.deepEqual(entry.messages, ["Bitte!"]);
  // Eddi only sees his own.
  assert.deepEqual((await pageShares(eddi, insurance)).mine.map((r) => r.email), ["vera@example.test"]);
  await as(olaf)({ action: "share.request.decide", pageId: insurance, email: "vera@example.test", decision: "decline" });
  for (const who of [rita, eddi]) assert.equal((await notes(who)).at(-1)!.subtype, "share_request_declined");
  assert.equal(await one("SELECT 1 FROM access_requests WHERE email='vera@example.test'"), undefined);
});

test("the person asking can withdraw; the last withdrawal removes the notifications", async () => {
  const reply = await as(rita)({ action: "share.request", pageId: insurance, email: "wim@example.test" });
  assertRequestReply(reply);
  const { mine } = reply;
  const request = mine.find((r) => r.email === "wim@example.test")!;
  assert.equal((await notes(ada)).length, 1);
  await assert.rejects(async () => await as(eddi)({ action: "share.request.withdraw", requestId: request.id }), /schon entschieden|already been decided/);
  const after = await as(rita)({ action: "share.request.withdraw", requestId: request.id });
  assert.ok(after instanceof Object && "mine" in after);
  assert.deepEqual(after.mine, []);
  assert.equal((await notes(ada)).length, 0);
  assert.deepEqual((await pageShares(ada, insurance)).requests, []);
});

test("limits: a few open requests per page and per hour", async () => {
  const doc = createdResult(await as(ada)({ action: "page.create", spaceId: team, title: "Limits", kind: "document" })).id;
  for (const n of [1, 2, 3]) await as(eddi)({ action: "share.request", pageId: doc, email: `l${n}@example.test` });
  await assert.rejects(async () => await as(eddi)({ action: "share.request", pageId: doc, email: "l4@example.test" }), (e: { status?: number }) => e.status === 429);
  // Asking again for one already open is no new request.
  const reply = await as(eddi)({ action: "share.request", pageId: doc, email: "l1@example.test" });
  assertRequestReply(reply);
  assert.equal(reply.status, "requested");
  // Per hour, across pages.
  const pages = await Promise.all(
    [1, 2, 3, 4].map(async (n) => createdResult(await as(ada)({ action: "page.create", spaceId: team, title: `Stunde ${n}`, kind: "document" })).id),
  );
  let refused = 0;
  for (const p of pages)
    for (const n of [1, 2, 3])
      try {
        await as(eddi)({ action: "share.request", pageId: p, email: `h${n}@example.test` });
      } catch (e) {
        if (rejectionStatus(e) === 429) refused++;
      }
  assert.ok(refused > 0, "the hourly limit applies");
  assert.ok(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM access_requests WHERE requested_by=?", eddi.id))!.n) <= requests.SHARE_REQUESTS_PER_HOUR + 1);
});

test("requests expire after 30 days, with their notifications", async () => {
  const now = Date.now();
  await requests.requestShare(rita, { pageId: insurance, email: "xena@example.test" }, now);
  const xena = async () => (await notes(ada)).filter((n) => n.link === "share-request:xena@example.test").length;
  assert.equal(await xena(), 1);
  assert.equal(await requests.sweepShareRequests(now + 29 * 86_400_000), 0);
  // Only open requests of earlier tests are older; Xena's goes after 30 days.
  await requests.sweepShareRequests(now + requests.SHARE_REQUEST_DAYS * 86_400_000);
  assert.equal(await xena(), 0);
  assert.equal(await one("SELECT 1 FROM access_requests WHERE email='xena@example.test'"), undefined);
  assert.deepEqual((await pageShares(rita, insurance)).mine, []);
});

test("the person asking never learns who has access or whether the address has an account", async () => {
  // Sam has access since the first test, Zoe has no account: the same answer.
  const known = await as(rita)({ action: "share.request", pageId: insurance, email: sam.email });
  assertRequestReply(known);
  const unknown = await as(rita)({ action: "share.request", pageId: insurance, email: "zoe@example.test" });
  assertRequestReply(unknown);
  assert.deepEqual(Object.keys(known).sort(), Object.keys(unknown).sort());
  assert.equal(known.status, unknown.status);
  assert.deepEqual(known.pending, []);
  assert.ok(known.people.every((p) => !p.email));
  // Other people's requests stay with them and the deciders.
  assert.deepEqual(((await pageShares(eddi, insurance)).mine).map((r) => r.email), []);
  for (const email of [sam.email, "zoe@example.test"]) await as(ada)({ action: "share.request.decide", pageId: insurance, email, decision: "decline" });
});

test("encrypted spaces, journals behind a PIN and removed accounts", async () => {
  // A request of an account that is deleted goes with it.
  const doc = createdResult(await as(ada)({ action: "page.create", spaceId: team, title: "Weg", kind: "document" })).id;
  const leo = await person("Leo");
  await run("INSERT INTO members VALUES(?,?,?)", wid, leo.id, "viewer");
  await as(leo)({ action: "share.request", pageId: doc, email: "yan@example.test" });
  await run("UPDATE users SET disabled=1 WHERE id=?", leo.id);
  const { deleteAccount } = await import("../modules/auth/account-deletion");
  await deleteAccount({ ...ada, isAdmin: true }, leo.id);
  assert.equal(await one("SELECT 1 FROM access_requests WHERE requested_by=?", leo.id), undefined);
  // Pages of an encrypted space can't be asked for (their dialog is "Mitglieder").
  const vault = createdResult(await as(ada)({ action: "space.create", name: "Tresor" })).id;
  const secret = createdResult(await as(ada)({ action: "page.create", spaceId: vault, title: "Geheim", kind: "document" })).id;
  await as(ada)({ action: "grant.set", resourceId: vault, userId: rita.id, role: "viewer" });
  assert.ok(await canRead(rita, secret));
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
  await assert.rejects(async () => await requests.requestShare(rita, { pageId: secret, email: "enc@example.test" }), /verschlüsselt|encrypted/);
  assert.equal((await pageShares(rita, secret)).mayRequest, false);
  // A journal behind a PIN Rita has not entered: no request.
  const journal = createdResult(await as(ada)({ action: "page.create", spaceId: team, title: "Tagebuch", kind: "journal" })).id;
  await as(ada)({ action: "journal.lock", pageId: journal, pin: "123456" });
  await assert.rejects(
    async () => await as(rita)({ action: "share.request", pageId: journal, email: "pin@example.test" }),
    (e: { status?: number }) => [403, 404, 423].includes(e.status ?? 0),
  );
});
