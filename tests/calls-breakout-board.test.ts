// Breakout rooms with a whiteboard area each (modules/calls/breakout-board.ts):
// one frame per room on the call's whiteboard (or on a new one with the
// context's rights), placed in a free area, kept when rooms are added or
// closed; each person's board follows them to their room's frame
// (modules/whiteboards/ui/breakout-follow.ts); only moderators who may edit
// the board open them, and drawing stays with who may edit the board.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-calls-breakout-board-"));
process.env.APP_URL = "https://flowplan.example.test";
for (const key of ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "LIVEKIT_API_URL", "LIVEKIT_EGRESS", "LIVEKIT_EGRESS_DIR", "CALLS_MAX_PARTICIPANTS"]) delete process.env[key];
const { id, one, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { setWorkspaceModules } = await import("../modules/feature-modules/workspace-modules");
const { pageRole } = await import("../modules/workspaces/permissions");
const { whiteboardSnapshotItems } = await import("../modules/whiteboards/whiteboard");
const wb = await import("../modules/whiteboards/whiteboard-change");
const store = await import("../modules/calls/store");
const media = await import("../modules/calls/media");
const bb = await import("../modules/calls/breakout-board");
const { breakoutFollowKey, parseBreakoutFollow } = await import("../modules/whiteboards/ui/breakout-follow");
import { createdResult } from "./helpers/created-result";
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.com`);
  return { id: uid, name, email: `${uid}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const fails = async <Result>(fn: () => Result, status: number) => assert.rejects(async () => fn(), (e: { status?: number }) => e.status === status);

// Mara owns the workspace; Ben edits; Cleo reads (comments on: she
// speaks in calls, and moderates one she starts); Gus is a guest who reads one page.
const mara = await user("Mara"),
  ben = await user("Ben"),
  cleo = await user("Cleo"),
  gus = await user("Gus"),
  wid = await createWorkspace(mara.id, "Breakout boards"),
  boot = await bootstrap(mara, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, cleo.id, "viewer");
await run("INSERT INTO members VALUES(?,?,?)", wid, gus.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gus.id);
await setWorkspaceModules(mara, { workspaceId: wid, turnOn: ["calls"] });
const newPage = async (title: string, kind: "whiteboard" | "document") => {
  const pid = createdResult(await command(mara, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title, kind })).id;
  await command(mara, { action: "grant.set", resourceId: pid, userId: gus.id, role: "viewer" });
  return { kind: "page" as const, id: pid };
};
const pageOf = async (pid: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!;
const framesOn = async (pid: string) => (await whiteboardSnapshotItems(await pageOf(pid))).filter((i) => i.type === "frame");
const client = () => id();
const followOf = (view: Awaited<ReturnType<typeof store.callViewOf>>, who: Identity, pageId: string) => {
  const me = view!.people.find((p) => p.id === who.id)!;
  return parseBreakoutFollow(breakoutFollowKey({ status: "joined", call: view, room: me.room, self: { id: who.id, name: who.name } }, pageId));
};

test("the rules: a grid of frames right of the content, a room's frame, the stored board checked", () => {
  const { w, h, gap } = bb.BREAKOUT_FRAME;
  assert.deepEqual(bb.breakoutFrameRects(1, []), [{ x: 0, y: 0, w, h }]);
  const rects = bb.breakoutFrameRects(5, [
    { type: "sticky", x: -100, y: 40, w: 200, h: 200 },
    { type: "connector", x: 9999, y: 9999, w: 0, h: 0 },
  ]);
  // Three columns for five rooms, beginning right of the sticky, aligned with its top.
  assert.deepEqual(rects.map((r) => [r.x, r.y]), [
    [100 + gap, 40],
    [100 + gap + (w + gap), 40],
    [100 + gap + 2 * (w + gap), 40],
    [100 + gap, 40 + h + gap],
    [100 + gap + (w + gap), 40 + h + gap],
  ]);
  const board = { pageId: id(), frames: ["a", "b"] };
  assert.equal(bb.roomFrame(board, 0), null);
  assert.equal(bb.roomFrame(board, 2), "b");
  assert.equal(bb.roomFrame(board, 3), null);
  assert.equal(bb.roomFrame(null, 1), null);
  assert.deepEqual(bb.boardOf({ pageId: "p", frames: ["a", 3, "b"] }), { pageId: "p", frames: ["a", "b"] });
  assert.equal(bb.boardOf({ frames: [] }), null);
  assert.equal(bb.boardOf(null), null);
});

test("on the call's whiteboard: a frame per room in a free area, everyone follows their room's frame, the frames stay", async () => {
  const context = await newPage("Workshop", "whiteboard");
  const page = await pageOf(context.id);
  // Something on the board already: the frames go right of it.
  await wb.changeBoard(mara, page, (items) => wb.setItem(items, { id: "note", type: "sticky", x: 0, y: 0, w: 200, h: 200, z: 1, text: "Hallo", fill: "#fef08a" }));
  const m = client();
  const { call } = await store.joinCall(mara, context, m);
  // Ben edits (he moderates, stays in the main room); Cleo and Gus go to the rooms.
  for (const p of [ben, cleo, gus]) await store.joinCall(p, context, client());
  let view = (await store.callViewOf(call.id))!;
  assert.deepEqual(view.boards, { context: true, create: true });
  await media.openBreakouts(mara, call.id, m, { rooms: 2, board: "context" }, Date.now(), () => 0.3);
  view = (await store.callViewOf(call.id))!;
  const board = view.breakout?.board;
  assert.equal(board?.pageId, context.id);
  assert.equal(board?.frames.length, 2);
  const frames = await framesOn(context.id);
  assert.deepEqual(
    board!.frames.map((f) => frames.find((x) => x.id === f)?.text),
    ["Raum 1", "Raum 2"],
  );
  // In a free area: right of the sticky, not over each other, below the other elements.
  for (const f of frames) assert.ok(f.x >= 200 && f.z < 1);
  assert.notEqual(frames[0].x === frames[1].x && frames[0].y === frames[1].y, true);
  // Everyone but the moderator is in a room, and follows that room's frame;
  // the cursors of the other room's people are not shown.
  for (const p of [cleo, gus]) {
    const room = view.people.find((x) => x.id === p.id)!.room;
    assert.ok(room > 0);
    const follow = followOf(view, p, context.id)!;
    assert.equal(follow.frame, board!.frames[room - 1]);
    const otherRoom = view.people.filter((x) => x.id !== p.id && x.room !== room).map((x) => x.id);
    assert.deepEqual([...follow.away].sort(), otherRoom.sort());
  }
  // The moderators stay in the main room: no frame to follow.
  assert.equal(followOf(view, mara, context.id)?.frame, null);
  assert.equal(followOf(view, ben, context.id)?.frame, null);
  // Another board shows nothing of it.
  assert.equal(followOf(view, ben, id()), null);
  // Moved by the moderator: the person's board follows them to the other frame.
  const cleoRoom = view.people.find((x) => x.id === cleo.id)!.room;
  await media.moveToRoom(mara, call.id, m, cleo.id, cleoRoom === 1 ? 2 : 1);
  view = (await store.callViewOf(call.id))!;
  assert.equal(followOf(view, cleo, context.id)?.frame, board!.frames[(cleoRoom === 1 ? 2 : 1) - 1]);
  // More rooms while open: the frames there stay, the new room gets one.
  await media.openBreakouts(mara, call.id, m, { rooms: 3 }, Date.now(), () => 0.3);
  view = (await store.callViewOf(call.id))!;
  assert.deepEqual(view.breakout?.board?.frames.slice(0, 2), board!.frames);
  assert.equal(view.breakout?.board?.frames.length, 3);
  assert.equal((await framesOn(context.id)).length, 3);
  // Everyone back: the rooms end, the frames stay on the board, nobody follows a frame.
  await media.closeBreakouts(mara, call.id, m);
  view = (await store.callViewOf(call.id))!;
  assert.equal(view.breakout, null);
  assert.equal((await framesOn(context.id)).length, 3);
  assert.equal(followOf(view, cleo, context.id), null);
  // Without the board option the rooms open without frames.
  await media.openBreakouts(mara, call.id, m, { rooms: 2 }, Date.now(), () => 0.3);
  assert.equal((await store.callViewOf(call.id))?.breakout?.board, undefined);
  await media.closeBreakouts(mara, call.id, m);
});

test("rights: only moderators open rooms, only on a board they may edit; drawing stays with who may edit the board", async () => {
  const context = await newPage("Rights", "whiteboard");
  const c = client();
  // Cleo reads the page and may comment: she starts the call and moderates it – but may not edit the board.
  const { call } = await store.joinCall(cleo, context, c);
  const g = client();
  await store.joinCall(gus, context, g);
  const b = client();
  await store.joinCall(ben, context, b);
  assert.equal((await store.callViewOf(call.id))?.people.find((p) => p.id === cleo.id)?.moderator, true);
  await assert.rejects(
    async () => media.openBreakouts(cleo, call.id, c, { rooms: 2, board: "context" }),
    (e: { status?: number; message?: string }) => e.status === 403 && e.message === bb.BREAKOUT_BOARD_TEXTS.mayNotEdit,
  );
  // Nothing opened, nothing drawn.
  assert.equal((await store.callViewOf(call.id))?.breakout, null);
  assert.equal((await framesOn(context.id)).length, 0);
  // A participant who does not moderate (Gus listens) opens nothing at all.
  await fails(() => media.openBreakouts(gus, call.id, g, { rooms: 2, board: "context" }), 403);
  // Ben edits the page – he moderates and may edit the board.
  await media.openBreakouts(ben, call.id, b, { rooms: 2, board: "context" });
  assert.equal((await framesOn(context.id)).length, 2);
  // Gus follows his frame but only watches: he may read the board, not change it.
  const view = (await store.callViewOf(call.id))!;
  assert.ok(followOf(view, gus, context.id)?.frame);
  await wb.board(gus, context.id, false);
  await fails(() => wb.board(gus, context.id, true), 403);
  const boardPage = await pageOf(context.id);
  await fails(() => wb.changeBoard(gus, boardPage, (items) => wb.setItem(items, { id: "x", type: "sticky", x: 0, y: 0, w: 1, h: 1, z: 0 })), 403);
  // Not a whiteboard: "context" is refused, the rooms stay as they were.
  const doc = await newPage("Notes", "document");
  const d = client();
  const docCall = await store.joinCall(mara, doc, d);
  await store.joinCall(ben, doc, client());
  await fails(() => media.openBreakouts(mara, docCall.call.id, d, { rooms: 2, board: "context" }), 409);
  assert.equal((await store.callViewOf(docCall.call.id))?.breakout, null);
});

test("on a page without a whiteboard: a new whiteboard below it, with its rights, a frame per room", async () => {
  const context = await newPage("Planning", "document");
  const m = client();
  const { call } = await store.joinCall(mara, context, m);
  for (const p of [ben, gus]) await store.joinCall(p, context, client());
  assert.deepEqual((await store.callViewOf(call.id))?.boards, { context: false, create: true });
  await media.openBreakouts(mara, call.id, m, { rooms: 2, board: "new" }, Date.now(), () => 0.6);
  const view = (await store.callViewOf(call.id))!;
  const board = view.breakout!.board!;
  assert.notEqual(board.pageId, context.id);
  const made = await pageOf(board.pageId);
  assert.equal(made.kind, "whiteboard");
  assert.equal(made.parent_id, context.id);
  assert.equal(made.title, "Breakout-Räume");
  assert.equal((await framesOn(board.pageId)).length, 2);
  // The same rights as the call's page: Gus reads (watches), Ben edits.
  assert.equal(await pageRole(gus, made), "viewer");
  assert.equal(await pageRole(ben, made), "editor");
  assert.ok(followOf(view, gus, board.pageId)?.frame);
  // Reassigning keeps that board (no second one).
  await media.openBreakouts(mara, call.id, m, { rooms: 3 }, Date.now(), () => 0.6);
  assert.equal((await store.callViewOf(call.id))?.breakout?.board?.pageId, board.pageId);
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM pages WHERE parent_id=?", context.id))?.n, 1);
  await media.closeBreakouts(mara, call.id, m);
  assert.equal((await framesOn(board.pageId)).length, 3);
});

test("where no board can keep the context's rights, none is offered", async () => {
  assert.deepEqual(await bb.boardOptions({ kind: "direct", id: id() }), { context: false, create: false });
  assert.deepEqual(await bb.boardOptions({ kind: "meeting", id: id() }), { context: false, create: false });
  assert.deepEqual(await bb.boardOptions({ kind: "channel", id: id() }), { context: false, create: false });
  assert.deepEqual(await bb.boardOptions({ kind: "page", id: id() }), { context: false, create: false });
});
