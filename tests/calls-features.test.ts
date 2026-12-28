// The in-call features with server state (calls package, modules/calls/
// call-features.ts): a page shared in a call with a call-scoped right
// (accounts through the permission checks, guests through a call-scoped
// link), polls (anonymous ones keep no names), co-moderation and asking to
// switch on, the attendance of meetings, the call log with missed calls,
// and live captions through the local Whisper only (a local HTTP server –
// never the network).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { onPostgres } from "./helpers/backend";
import { createdResult } from "./helpers/created-result";
import { tcpAddress } from "./helpers/tcp-address";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-calls-features-"));
process.env.APP_URL = "https://flowplan.example.test";
for (const key of ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "WHISPER_URL", "WHISPER_API_KEY", "CALLS_WHISPER_URL", "CALLS_TRANSCRIBE_URL", "CALLS_TRANSCRIBE_API_KEY", "MEETING_LIVE_TRANSCRIPTION"]) delete process.env[key];

// A Whisper service on this machine (the captions' local service).
let whisperRequests = 0;
// The models the service was asked for; it has not downloaded "base" (as speaches answers: 404).
const whisperModels: string[] = [];
const whisper: Server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    whisperRequests++;
    const model = /name="model"\r\n\r\n([^\r]*)\r\n/.exec(body)?.[1] ?? "";
    whisperModels.push(model);
    if (model === "Systran/faster-whisper-base") {
      res.statusCode = 404;
      return res.end(JSON.stringify({ detail: `Model '${model}' is not installed locally.` }));
    }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ text: " Hallo zusammen, wir fangen an. ", duration: 3, segments: [{ start: 0, end: 3, text: "Hallo zusammen, wir fangen an." }] }));
  });
});
await new Promise<void>((resolve) => whisper.listen(0, "127.0.0.1", resolve));
const whisperUrl = `http://127.0.0.1:${tcpAddress(whisper.address()).port}`;
after(() => whisper.close());

const { id, run, one, all, tableNames, tableColumns } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { setWorkspaceModules } = await import("../modules/feature-modules/workspace-modules");
const { requirePage, pageRole } = await import("../modules/workspaces/permissions");
const { listShareLinks } = await import("../modules/publishing/share-links");
const { publicTree } = await import("../modules/publishing/publication");
const { htmlState } = await import("../modules/document-model/document-server");
const { withCommentDocument } = await import("../modules/document-model/comment-document");
const { commentAnchor } = await import("../modules/document-model/comment-positions");
const { withShareCookie } = await import("../modules/publishing/share-access");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const store = await import("../modules/calls/store");
const media = await import("../modules/calls/media");
const polls = await import("../modules/calls/polls");
const roles = await import("../modules/calls/roles");
const captions = await import("../modules/calls/captions");
const history = await import("../modules/calls/history");
const pageShare = await import("../modules/calls/page-share");
const links = await import("../modules/calls/call-guest-link");
const guests = await import("../modules/calls/guests");
const guestCall = await import("../modules/calls/guest-call");
const { watchCall } = await import("../modules/calls/hub");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.com`);
  return { id: uid, name, email: `${uid}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const fails = async <Result>(fn: () => Result, status: number) =>
  assert.rejects(async () => fn(), (e: { status?: number; name?: string }) => e.status === status || (status === 400 && e.name === "ZodError"));
const commandAnswer = z.looseObject({ id: z.string().optional(), token: z.string().optional() });
const act = async (who: Identity, body: Parameters<typeof command>[1]) => commandAnswer.parse(await command(who, body));
function tab(callId: string, who: string, clientId: string) {
  const events: { type: string; what?: string; by?: string; from?: string; name?: string; text?: string }[] = [];
  const stop = watchCall(callId, who, clientId, (chunk) => {
    for (const line of chunk.split("\n")) if (line.startsWith("data: ")) events.push(JSON.parse(line.slice(6)));
  });
  return { events, stop, of: (type: string) => events.filter((e) => e.type === type) };
}
const tokenOf = (url: string | null) => /\/meet\/([A-Za-z0-9_.-]+)$/.exec(url ?? "")![1];

const mara = await user("Mara"),
  ben = await user("Ben"),
  vera = await user("Vera"),
  ida = await user("Ida"),
  wid = await createWorkspace(mara.id, "Features"),
  boot = await bootstrap(mara, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
await run("INSERT INTO members VALUES(?,?,?)", wid, ida.id, "viewer");
await setWorkspaceModules(mara, { workspaceId: wid, turnOn: ["calls", "chat", "scheduling", "guestlinks"] });
const team = boot.spaces[0].id;
const secret = createdResult(await command(mara, { action: "space.create", workspaceId: wid, name: "Leitung", private: true })).id;
const newPage = async (title: string, spaceId = team, kind = "document") => createdResult(await command(mara, { action: "page.create", workspaceId: wid, spaceId, title, kind })).id;
const roleOf = async (who: Identity, pageId: string) => await pageRole(who, (await one<any>("SELECT * FROM pages WHERE id=?", pageId))!);

// ---- Sharing a page in a call ----

test("a shared page: everyone in the call gets the right – while in it and while the share runs", async () => {
  const room = await newPage("Besprechung");
  const plan = await newPage("Strategie", secret);
  const mc = id(),
    vc = id(),
    ic = id();
  const { call } = await store.joinCall(mara, { kind: "page", id: room }, mc);
  await store.joinCall(vera, { kind: "page", id: room }, vc);
  assert.equal(await roleOf(vera, plan), null, "the private space is closed to Vera");
  // Only who edits the page shares it; readers of the call cannot.
  await fails(() => pageShare.startPageShare(vera, call.id, vc, { page: plan, role: "viewer" }), 403);
  await pageShare.startPageShare(mara, call.id, mc, { page: plan, role: "viewer" });
  const shared = (await store.callViewOf(call.id))!.pageShare!;
  assert.deepEqual([shared.pageId, shared.title, shared.role, shared.by], [plan, "Strategie", "viewer", "Mara"]);
  // Vera reads it now – "Lesen": no comments, no writing.
  assert.equal(await roleOf(vera, plan), "viewer");
  await requirePage(vera, plan);
  await fails(() => requirePage(vera, plan, true), 403);
  await fails(() => command(vera, { action: "comment.create", pageId: plan, body: "Hallo" }), 403);
  const note = createdResult(await command(mara, { action: "comment.create", pageId: plan, body: "Notiz" })).id;
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", "<p>Alpha Bravo</p>", htmlState("<p>Alpha Bravo</p>"), plan);
  const thread = async (who: Identity) => {
    const names = { pageId: plan, threadId: id(), messageId: id() };
    await command(who, { action: "thread.create", ...names, anchor: await withCommentDocument(plan, null, (b, g) => commentAnchor(b, 1, 6, g)), body: "Hallo" });
    return names;
  };
  const talk = await thread(mara);
  await fails(() => command(vera, { action: "comment.react", pageId: plan, commentId: note, emoji: "👍" }), 403);
  await fails(() => thread(vera), 403);
  await fails(() => command(vera, { action: "thread.reply", ...talk, messageId: id(), body: "Hallo" }), 403);
  await fails(() => command(vera, { action: "thread.react", ...talk, emoji: "👍", active: true }), 403);
  // Ida is not in the call: nothing; an API token of Vera's: nothing.
  assert.equal(await roleOf(ida, plan), null);
  assert.equal(await roleOf({ ...vera, apiScope: "write" }, plan), null);
  // "Bearbeiten": Vera writes; a new share replaces the old.
  await pageShare.startPageShare(mara, call.id, mc, { page: plan, role: "editor" });
  await requirePage(vera, plan, true);
  // Ida joins: she has it too; she leaves: it is gone.
  await store.joinCall(ida, { kind: "page", id: room }, ic);
  assert.equal(await roleOf(ida, plan), "editor");
  await store.leaveCall(ida, call.id, ic);
  assert.equal(await roleOf(ida, plan), null);
  // Stopped (by the sharer or a moderator only): gone for everyone.
  await fails(() => pageShare.stopPageShare(vera, call.id, vc), 403);
  await pageShare.stopPageShare(mara, call.id, mc);
  assert.equal(await roleOf(vera, plan), null);
  // "Kommentieren" again, then the call ends: gone.
  await pageShare.startPageShare(mara, call.id, mc, { page: plan, role: "commenter" });
  assert.equal(await roleOf(vera, plan), "viewer");
  await command(vera, { action: "comment.create", pageId: plan, body: "Gute Idee" });
  await command(vera, { action: "comment.react", pageId: plan, commentId: note, emoji: "👍" });
  await command(vera, { action: "thread.reply", ...talk, messageId: id(), body: "Gute Idee" });
  await thread(vera);
  await store.leaveCall(vera, call.id, vc);
  await store.leaveCall(mara, call.id, mc);
  assert.equal(await store.callViewOf(call.id), null);
  assert.equal(await roleOf(vera, plan), null);
  assert.equal(await one("SELECT 1 x FROM call_page_shares WHERE call_id=?", call.id), undefined);
  // Start and stop are in the audit log.
  const audit = await all<{ detail: string }>(`SELECT detail FROM audit WHERE action='calls.pageShare' AND resource_id=? ORDER BY created_at,${onPostgres ? "xmin::text::bigint,ctid" : "rowid"}`, plan);
  assert.deepEqual(
    audit.map((a) => a.detail.split(" ")[0]),
    ["start", "replaced", "start", "stop", "start", "ended"],
  );
});

test("a page shared in a call for editing: edited, never shared further", async () => {
  const room = await newPage("Abstimmung");
  const plan = await newPage("Budget", secret);
  const open = await newPage("Offen");
  const table = (await act(mara, { action: "page.create", workspaceId: wid, spaceId: secret, title: "Posten", kind: "database" })).id!;
  const rowId = (await act(mara, { action: "row.create", pageId: table, cells: { title: "Miete" } })).id!;
  const mc = id(),
    bc = id(),
    vc = id();
  const { call } = await store.joinCall(mara, { kind: "page", id: room }, mc);
  await store.joinCall(ben, { kind: "page", id: room }, bc);
  await store.joinCall(vera, { kind: "page", id: room }, vc);
  await pageShare.startPageShare(mara, call.id, mc, { page: plan, role: "editor" });
  // Ben (an editor of the workspace, not of this space) edits the page …
  assert.equal(await roleOf(ben, plan), "editor");
  await act(ben, { action: "page.update", pageId: plan, patch: { title: "Budget 2027" } });
  // … but makes no link, publication or public form from it.
  await fails(() => act(ben, { action: "share.create", pageId: plan, role: "editor", name: "bleibt" }), 403);
  await fails(() => listShareLinks(ben, plan), 403);
  await fails(() => act(ben, { action: "page.publish", pageId: plan, enabled: true, includeChildren: false }), 403);
  await fails(() => act(ben, { action: "publication.protect", pageId: plan, password: "geheim-genug" }), 403);
  // Nor does he share it on in another call of his.
  const bc2 = id();
  const other = await store.joinCall(ben, { kind: "page", id: open }, bc2);
  await fails(() => pageShare.startPageShare(ben, other.call.id, bc2, { page: plan, role: "editor" }), 403);
  await store.leaveCall(ben, other.call.id, bc2);
  // A record of a database shared in the call: no record link either.
  await pageShare.startPageShare(mara, call.id, mc, { page: table, role: "editor" });
  assert.equal(await roleOf(ben, table), "editor");
  await fails(() => act(ben, { action: "record.share.create", pageId: table, rowId, role: "viewer", name: "bleibt" }), 403);
  await fails(() => act(ben, { action: "record.publish", pageId: table, rowId, enabled: true }), 403);
  await fails(() => act(ben, { action: "form.update", pageId: table, enabled: true, internal: false }), 403);
  // A reader of the page raised to editing by the call: the same.
  await pageShare.startPageShare(mara, call.id, mc, { page: open, role: "editor" });
  assert.equal(await roleOf(vera, open), "editor");
  await fails(() => act(vera, { action: "share.create", pageId: open, role: "viewer", name: "bleibt" }), 403);
  // The person who edits the page on their own right still shares it.
  const made = await act(mara, { action: "share.create", pageId: plan, role: "viewer", name: "Team" });
  assert.ok(made.token);
  assert.equal((await one<{ n: number }>("SELECT count(*) n FROM share_links WHERE root_id=? AND call_id IS NULL", plan))!.n, 1);
  await store.leaveCall(vera, call.id, vc);
  await store.leaveCall(ben, call.id, bc);
  await store.leaveCall(mara, call.id, mc);
});

test("a shared page: never from an encrypted space, never another workspace's", async () => {
  const room = await newPage("Raum");
  const vault = createdResult(await command(mara, { action: "space.create", workspaceId: wid, name: "Tresor" })).id;
  const hidden = await newPage("Geheim", vault);
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
  const other = await createWorkspace(mara.id, "Anderswo");
  const otherBoot = await bootstrap(mara, other);
  const elsewhere = createdResult(await command(mara, { action: "page.create", workspaceId: other, spaceId: otherBoot.spaces[0].id, title: "Fremd" })).id;
  const mc = id();
  const { call } = await store.joinCall(mara, { kind: "page", id: room }, mc);
  await fails(() => pageShare.startPageShare(mara, call.id, mc, { page: hidden, role: "viewer" }), 409);
  await fails(() => pageShare.startPageShare(mara, call.id, mc, { page: elsewhere, role: "viewer" }), 400);
  // The picker offers neither.
  const offered = (await pageShare.shareCandidates(mara, call.id, mc, "", room)).map((p) => p.id);
  assert.ok(offered.includes(room));
  assert.equal(offered[0], room, "the open page first");
  assert.ok(!offered.includes(hidden) && !offered.includes(elsewhere));
  await store.leaveCall(mara, call.id, mc);
});

test("a shared page for guests: a call-scoped link they unlock while in the call", async () => {
  const room = await newPage("Workshop");
  const plan = await newPage("Agenda", secret);
  const mc = id();
  const { call } = await store.joinCall(mara, { kind: "page", id: room }, mc);
  const token = tokenOf((await links.setCallGuestLink(mara, call.id, { mode: "on" })).url);
  const join = async (name: string, address: string) => {
    const g = await guests.knock(token, name, address);
    await links.admitCallGuest(mara, call.id, g.guest, true);
    const auth = { t: token, guest: g.guest, key: g.key };
    const client = id();
    await guestCall.guestJoin(auth, client);
    return { auth, client, guest: g.guest };
  };
  const gina = await join("Gina", "addr-1");
  const otto = await join("Otto", "addr-2");
  await pageShare.startPageShare(mara, call.id, mc, { page: plan, role: "editor" });
  const share = (await store.callViewOf(call.id))!.pageShare!;
  assert.ok(share.token, "a link for the guests");
  // Not in the share dialog's list of links.
  assert.deepEqual(await listShareLinks(mara, plan), []);
  // Without the unlock: the password's wall.
  await fails(() => publicTree(share.token!), 401);
  const opened = await guestCall.guestShareOpen(gina.auth, call.id, gina.client);
  assert.equal(opened.token, share.token);
  const cookie = (c: string) => decodeURIComponent(/flowplan_share=([^;]+)/.exec(c)![1]);
  const unlock = cookie(opened.cookies[0]);
  const tree = await withShareCookie(unlock, () => publicTree(share.token!));
  assert.equal(tree.role, "editor");
  assert.deepEqual(tree.pages.map((p) => p.id), [plan]);
  // A guest of another call cannot unlock it.
  await fails(() => guestCall.guestShareOpen(gina.auth, id(), gina.client), 409);
  // Otto leaves: the secret is renewed – Gina's unlock ends, she fetches a new one.
  await guestCall.guestLeaveCall(otto.auth, call.id, otto.client);
  assert.equal((await store.callViewOf(call.id))!.pageShare!.rev, 1);
  await fails(() => withShareCookie(unlock, () => publicTree(share.token!)), 401);
  const again = cookie((await guestCall.guestShareOpen(gina.auth, call.id, gina.client)).cookies[0]);
  await withShareCookie(again, () => publicTree(share.token!));
  await fails(() => guestCall.guestShareOpen(otto.auth, call.id, otto.client), 409);
  // The call ends: the link is gone.
  await store.leaveCall(mara, call.id, mc);
  assert.equal(await one("SELECT 1 x FROM share_links WHERE token=?", share.token), undefined);
  await fails(() => withShareCookie(again, () => publicTree(share.token!)), 404);
});

// ---- Polls ----

test("polls: moderators start them, everyone votes (guests too), anonymous ones keep no names", async () => {
  const room = await newPage("Abstimmung");
  const mc = id(),
    vc = id(),
    bc = id();
  const { call } = await store.joinCall(mara, { kind: "page", id: room }, mc);
  await store.joinCall(vera, { kind: "page", id: room }, vc);
  await store.joinCall(ben, { kind: "page", id: room }, bc);
  const token = tokenOf((await links.setCallGuestLink(mara, call.id, { mode: "on" })).url);
  const g = await guests.knock(token, "Gina", "addr-p");
  await links.admitCallGuest(mara, call.id, g.guest, true);
  const auth = { t: token, guest: g.guest, key: g.key };
  const gc = id();
  await guestCall.guestJoin(auth, gc);
  // Vera reads the page and comments: she speaks, but does not moderate.
  await fails(() => polls.startPoll(vera, call.id, vc, { question: "Pizza?", options: ["Ja", "Nein"] }), 403);
  await fails(() => polls.startPoll(mara, call.id, mc, { question: "Eine Antwort?", options: ["Nur"] }), 400);
  const named = await polls.startPoll(mara, call.id, mc, { question: "Wann?", options: ["Montag", "Dienstag", "Mittwoch"], multiple: true });
  const secretPoll = await polls.startPoll(mara, call.id, mc, { question: "Zufrieden?", options: ["Ja", "Nein"], anonymous: true });
  await polls.votePoll(vera, call.id, vc, named.id, [0, 2]);
  await polls.votePoll(ben, call.id, bc, named.id, [2]);
  await guestCall.guestVote(auth, call.id, gc, named.id, [1]);
  // Single choice: one answer; changing the vote replaces it.
  await fails(() => polls.votePoll(vera, call.id, vc, secretPoll.id, [0, 1]), 400);
  await polls.votePoll(vera, call.id, vc, secretPoll.id, [1]);
  await polls.votePoll(vera, call.id, vc, secretPoll.id, [0]);
  await guestCall.guestVote(auth, call.id, gc, secretPoll.id, [0]);
  const view = (await store.callViewOf(call.id))!.polls;
  const when = view.find((p) => p.id === named.id)!;
  assert.deepEqual(
    when.options.map((o) => [o.text, o.votes, o.voters]),
    [
      ["Montag", 1, ["Vera"]],
      ["Dienstag", 1, ["Gina"]],
      ["Mittwoch", 2, ["Vera", "Ben"]],
    ],
  );
  assert.equal(when.voters, 3);
  const happy = view.find((p) => p.id === secretPoll.id)!;
  assert.deepEqual(happy.options.map((o) => [o.votes, o.voters]), [[2, undefined], [0, undefined]]);
  assert.equal(happy.voters, 2);
  // Stored: no names, no ids of the voters.
  const stored = await all<{ voter: string; name: string | null }>("SELECT voter,name FROM call_poll_votes WHERE poll_id=?", secretPoll.id);
  assert.equal(stored.length, 2);
  for (const v of stored) {
    assert.equal(v.name, null);
    assert.ok(v.voter !== vera.id && v.voter !== g.guest && v.voter.startsWith("h:"));
  }
  // Only moderators end it; ended, no more votes.
  await fails(() => polls.closePoll(vera, call.id, vc, named.id), 403);
  await polls.closePoll(mara, call.id, mc, named.id);
  await fails(() => polls.votePoll(ben, call.id, bc, named.id, [0]), 409);
  // The result as text (minutes, chat).
  const ct = (de: string) => de;
  const r = polls.resultLines({ ...when, options: when.options }, ct);
  assert.equal(r.head, "Umfrage: Wann?");
  assert.deepEqual(r.lines, ["Montag: 1 (33 %) (Vera)", "Dienstag: 1 (33 %) (Gina)", "Mittwoch: 2 (67 %) (Vera, Ben)"]);
  await guestCall.guestLeaveCall(auth, call.id, gc);
  for (const [who, c] of [[ben, bc], [vera, vc], [mara, mc]] as const) await store.leaveCall(who, call.id, c);
  // The call ended: its polls are gone.
  assert.equal(await one("SELECT 1 x FROM call_polls WHERE call_id=?", call.id), undefined);
});

test("polls: at most POLLS_OPEN_MAX open at a time, POLLS_MAX in a call – closed ones count only against the second", async () => {
  const room = await newPage("Viele Umfragen");
  const mc = id();
  const { call } = await store.joinCall(mara, { kind: "page", id: room }, mc);
  const start = async () => (await polls.startPoll(mara, call.id, mc, { question: "Q?", options: ["A", "B"] })).id;
  const open = [await start(), await start(), await start()];
  await fails(start, 409);
  await polls.closePoll(mara, call.id, mc, open[0]);
  let started = 3;
  for (;;) {
    const pollId = await start();
    started++;
    await polls.closePoll(mara, call.id, mc, pollId);
    if (started === polls.POLLS_MAX) break;
  }
  await fails(start, 429);
  assert.equal((await store.callViewOf(call.id))!.polls.length, polls.POLLS_MAX);
  await store.leaveCall(mara, call.id, mc);
});

test("polls in a conversation: the result goes into it as a message at the end", async () => {
  const dm = createdResult(await command(mara, { action: "chat.dm.open", workspaceId: wid, userIds: [ben.id] })).id;
  const mc = id(),
    bc = id();
  const { call } = await store.joinCall(mara, { kind: "direct", id: dm }, mc);
  await store.joinCall(ben, { kind: "direct", id: dm }, bc);
  const p = await polls.startPoll(mara, call.id, mc, { question: "Release heute?", options: ["Ja", "Nein"], anonymous: true });
  await polls.votePoll(ben, call.id, bc, p.id, [0]);
  // Still running when the call ends: it ends with it.
  await store.leaveCall(ben, call.id, bc);
  await store.leaveCall(mara, call.id, mc);
  const message = await one<{ text: string; author_id: string }>("SELECT text,author_id FROM chat_messages WHERE channel_id=? AND text LIKE '%Release heute%'", dm);
  assert.ok(message, "posted");
  assert.equal(message!.author_id, mara.id);
  assert.match(message!.text, /Ja: 1 \(100 %\)/);
  assert.doesNotMatch(message!.text, /Ben/, "anonymous: no names");
});

// ---- Roles ----

test("co-moderation for this call, and asking to switch on – never switched remotely", async () => {
  const room = await newPage("Runde");
  const mc = id(),
    vc = id(),
    ic = id();
  const { call } = await store.joinCall(mara, { kind: "page", id: room }, mc);
  await store.joinCall(vera, { kind: "page", id: room }, vc);
  await store.joinCall(ida, { kind: "page", id: room }, ic);
  await fails(() => media.muteAll(vera, call.id, vc), 403);
  await fails(() => roles.setCoModerator(vera, call.id, vc, ida.id, true), 403);
  await roles.setCoModerator(mara, call.id, mc, vera.id, true);
  let view = (await store.callViewOf(call.id))!;
  assert.deepEqual(view.coModerators, [vera.id]);
  assert.equal(view.people.find((p) => p.id === vera.id)!.moderator, true);
  // Vera moderates now: mute everyone, polls – and it survives her keepalive.
  await media.muteAll(vera, call.id, vc);
  assert.equal(await store.keepalive(vera, call.id, vc, Date.now() + 31_000), true);
  await polls.startPoll(vera, call.id, vc, { question: "Weiter?", options: ["Ja", "Nein"] });
  // Asking: only Ida hears it; nothing about her microphone changes.
  const idaTab = tab(call.id, ida.id, ic);
  const maraTab = tab(call.id, mara.id, mc);
  await roles.askToSwitchOn(vera, call.id, vc, ida.id, "mic");
  assert.deepEqual(idaTab.of("ask").map((e) => [e.what, e.by]), [["mic", "Vera"]]);
  assert.equal(maraTab.of("ask").length, 0);
  assert.equal((await store.callViewOf(call.id))!.people.find((p) => p.id === ida.id)!.media.mic, false);
  await fails(() => roles.askToSwitchOn(vera, call.id, vc, ida.id, "mic"), 429);
  await roles.askToSwitchOn(vera, call.id, vc, ida.id, "cam");
  await fails(() => roles.askToSwitchOn(ida, call.id, ic, vera.id, "mic"), 403);
  idaTab.stop();
  maraTab.stop();
  // Taken back: Vera no longer moderates.
  await roles.setCoModerator(mara, call.id, mc, vera.id, false);
  view = (await store.callViewOf(call.id))!;
  assert.deepEqual(view.coModerators, []);
  await fails(() => media.muteAll(vera, call.id, vc), 403);
  for (const [who, c] of [[ida, ic], [vera, vc], [mara, mc]] as const) await store.leaveCall(who, call.id, c);
});

// ---- Attendance and the call log ----

test("attendance of a meeting: names, join, leave and duration – for its organiser and editors only", async () => {
  const DAY = 86_400_000;
  const start = new Date(Date.now() + DAY).toISOString().slice(0, 10) + "T10:00";
  const m = createdResult(await command(mara, { action: "scheduling.create", workspaceId: wid, title: "Planung", start, timeZone: "Europe/Berlin", duration: 30, members: [vera.id] }));
  const link = z.object({ url: z.string() }).parse(await command(mara, { action: "scheduling.guestLink", meetingId: m.id, mode: "on" }));
  const token = tokenOf(link.url);
  const g = await guests.knock(token, "Gast Gerda", "addr-m");
  await command(mara, { action: "scheduling.guest", meetingId: m.id, guestId: g.guest, allow: true });
  const t0 = Date.now();
  const mc = id(),
    vc = id(),
    gc = id();
  const { call } = await store.joinCall(mara, { kind: "meeting", id: m.id }, mc, t0);
  await store.joinCall(vera, { kind: "meeting", id: m.id }, vc);
  await guestCall.guestJoin({ t: token, guest: g.guest, key: g.key }, gc);
  await store.leaveCall(vera, call.id, vc);
  await store.joinCall(vera, { kind: "meeting", id: m.id }, vc);
  await guestCall.guestLeaveCall({ t: token, guest: g.guest, key: g.key }, call.id, gc);
  await store.leaveCall(vera, call.id, vc);
  await store.leaveCall(mara, call.id, mc);
  const list = await history.meetingAttendance(mara, m.id);
  assert.equal(list.length, 1);
  assert.ok(list[0].endedAt);
  assert.deepEqual(
    list[0].people.map((p) => [p.name, p.guest, p.leftAt !== null]),
    [
      ["Mara", false, true],
      ["Vera", false, true],
      ["Gast Gerda", true, true],
    ],
  );
  // Vera is invited but does not moderate: no attendance for her.
  await fails(() => history.meetingAttendance(vera, m.id), 403);
  // Summaries: two stays are one line with their time added up.
  const lines = history.summarise(
    [
      { person_id: "a", name: "A", guest: 0, joined_at: 1000, left_at: 61_000 },
      { person_id: "a", name: "A", guest: 0, joined_at: 120_000, left_at: 180_000 },
    ],
    200_000,
  );
  assert.deepEqual(lines, [{ name: "A", guest: false, joinedAt: 1000, leftAt: 180_000, seconds: 120 }]);
});

test("the call log: missed and declined rings, only for who took part or was rung", async () => {
  const dm = createdResult(await command(mara, { action: "chat.dm.open", workspaceId: wid, userIds: [ben.id, vera.id] })).id;
  const mc = id();
  const { call } = await store.joinCall(mara, { kind: "direct", id: dm }, mc);
  await store.ringInCall(mara, call.id, [ben.id, vera.id]);
  await store.declineRing(vera, call.id);
  await store.leaveCall(mara, call.id, mc);
  const forBen = await history.callLog(ben, { workspaceId: wid });
  const entry = forBen.entries.find((e) => e.callId === call.id)!;
  assert.equal(entry.mine, "missed");
  assert.equal(entry.by, "Mara");
  assert.deepEqual(entry.people.map((p) => p.name), ["Mara"]);
  assert.equal((await history.callLog(vera, { workspaceId: wid })).entries.find((e) => e.callId === call.id)!.mine, "declined");
  assert.equal((await history.callLog(mara, { workspaceId: wid })).entries.find((e) => e.callId === call.id)!.mine, "outgoing");
  // Ida was neither in it nor rung.
  assert.equal((await history.callLog(ida, { workspaceId: wid })).entries.some((e) => e.callId === call.id), false);
  // Ben's missed call: a notification leading to the conversation; Vera declined – none.
  const note = await one<{ subtype: string; link: string; actor_id: string }>("SELECT subtype,link,actor_id FROM notifications WHERE user_id=? AND subtype='call_missed'", ben.id);
  assert.deepEqual(note, { subtype: "call_missed", link: `#chat/${dm}`, actor_id: mara.id });
  assert.equal(await one("SELECT 1 x FROM notifications WHERE user_id=? AND subtype='call_missed'", vera.id), undefined);
  // A page's call has no log entry.
  const room = await newPage("Kein Log");
  const pc = id();
  const pageCall = await store.joinCall(mara, { kind: "page", id: room }, pc);
  await store.leaveCall(mara, pageCall.call.id, pc);
  assert.equal(await one("SELECT 1 x FROM call_history WHERE call_id=?", pageCall.call.id), undefined);
});

// ---- Captions ----

test("captions: only through the local Whisper – shown to everyone, nothing stored", async () => {
  const room = await newPage("Untertitel");
  const mc = id(),
    vc = id();
  const { call } = await store.joinCall(mara, { kind: "page", id: room }, mc);
  await store.joinCall(vera, { kind: "page", id: room }, vc);
  // No local service: not available.
  assert.equal((await store.callViewOf(call.id))!.captionsAvailable, false);
  await fails(() => captions.setCaptions(vera, call.id, vc, true), 409);
  // An external service for recordings is never used for captions.
  process.env.CALLS_TRANSCRIBE_URL = "https://transcribe.example.test";
  await saveInstanceSettings({ callTranscription: "external" });
  process.env.CALLS_WHISPER_URL = whisperUrl;
  assert.equal((await store.callViewOf(call.id))!.captionsAvailable, false);
  await saveInstanceSettings({ callTranscription: "local" });
  assert.equal((await store.callViewOf(call.id))!.captionsAvailable, true);
  // Anyone switches them on; everyone sees who did.
  await captions.setCaptions(vera, call.id, vc, true);
  assert.equal((await store.callViewOf(call.id))!.captions?.by, "Vera");
  const veraTab = tab(call.id, vera.id, vc);
  const audio = Buffer.from("OggS fake opus audio").toString("base64");
  const before = whisperRequests;
  const r = await captions.memberCaption(mara, call.id, mc, { audio, mime: "audio/ogg;codecs=opus", age: 200 });
  assert.equal(r.text, "Hallo zusammen, wir fangen an.");
  // The captions' own model first; the service lacks it: the transcripts' model (#1316).
  assert.equal(whisperRequests, before + 2);
  assert.deepEqual(whisperModels.slice(-2), ["Systran/faster-whisper-base", "Systran/faster-whisper-small"]);
  // From then on straight to the one it has.
  assert.equal((await captions.memberCaption(mara, call.id, mc, { audio, mime: "audio/ogg;codecs=opus" })).text, "Hallo zusammen, wir fangen an.");
  assert.deepEqual(whisperModels.slice(-1), ["Systran/faster-whisper-small"]);
  assert.equal(whisperRequests, before + 3);
  // A chunk that is too old by now: dropped, never transcribed.
  assert.deepEqual(await captions.memberCaption(mara, call.id, mc, { audio, mime: "audio/ogg;codecs=opus", age: 9000 }), { ok: true, text: "", dropped: "stale" });
  assert.equal(whisperRequests, before + 3);
  assert.deepEqual(veraTab.of("caption").map((e) => [e.from, e.name, e.text]), [
    [mara.id, "Mara", "Hallo zusammen, wir fangen an."],
    [mara.id, "Mara", "Hallo zusammen, wir fangen an."],
  ]);
  veraTab.stop();
  // Too large a chunk; the AI switched off for the workspace: none.
  await fails(() => captions.memberCaption(mara, call.id, mc, { audio: Buffer.alloc(40_000).toString("base64") }), 400);
  await setWorkspaceModules(mara, { workspaceId: wid, turnOff: ["ai"] });
  await fails(() => captions.memberCaption(mara, call.id, mc, { audio }), 409);
  assert.equal((await store.callViewOf(call.id))!.captionsAvailable, false);
  await setWorkspaceModules(mara, { workspaceId: wid, turnOn: ["ai"] });
  // Switched off: no more chunks.
  await captions.setCaptions(mara, call.id, mc, false);
  await fails(() => captions.memberCaption(mara, call.id, mc, { audio }), 409);
  // Nothing of it is kept anywhere: no table holds the text.
  for (const table of await tableNames()) {
    const text = (await tableColumns(table)).filter((c) => /text|body|name|detail/.test(c));
    for (const c of text) assert.equal(await one(`SELECT 1 x FROM "${table}" WHERE CAST("${c}" AS TEXT) LIKE '%wir fangen an%'`), undefined, `${table}.${c}`);
  }
  // Not in an encrypted space.
  const vault = createdResult(await command(mara, { action: "space.create", workspaceId: wid, name: "Tresor2" })).id;
  const locked = await newPage("Verschlüsselt", vault);
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
  await store.leaveCall(vera, call.id, vc);
  await store.leaveCall(mara, call.id, mc);
  const ec = id();
  const encrypted = await store.joinCall(mara, { kind: "page", id: locked }, ec);
  assert.equal(encrypted.call.captionsAvailable, false);
  await fails(() => captions.setCaptions(mara, encrypted.call.id, ec, true), 409);
  await store.leaveCall(mara, encrypted.call.id, ec);
  delete process.env.CALLS_WHISPER_URL;
  delete process.env.CALLS_TRANSCRIBE_URL;
});
