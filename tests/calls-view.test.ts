// The call's own view and controls (calls package, B1): which tile takes
// the stage (lib/calls/layout.ts), the gallery's columns, the quality of a
// connection and what a bad network leads to (lib/calls/quality.ts), the
// keyboard shortcuts (lib/calls/shortcuts.ts), reading WebRTC statistics
// (components/calls/call-stats.ts), and the spotlight for everyone as the
// call's state (lib/calls/spotlight.ts) – only moderators set it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-calls-view-"));
process.env.APP_URL = "https://flowplan.example.test";
const { chooseLayout, galleryColumns, parseViewPrefs, screenKey, screenPeer, TILE_KEY } = await import("../lib/calls/layout");
const { adapt, ADAPT_START, linkStats, qualityOf, worse, LOWER_AFTER_MS, SUGGEST_AFTER_MS, RESTORE_AFTER_MS } = await import("../lib/calls/quality");
const { callKeyAction, focusContext } = await import("../lib/calls/shortcuts");
const { sampleOf } = await import("../components/calls/call-stats");

test("layout: the speaker view puts who speaks on the stage, the others in the strip", () => {
  const people = ["me", "ana", "ben"];
  const base = { layout: "speaker" as const, people, screens: [], self: "me" };
  assert.deepEqual(chooseLayout({ ...base, speaking: "ben" }), { stage: ["ben"], strip: ["me", "ana"], grid: [], reason: "speaker" });
  // Nobody spoke yet, or only oneself: the first other person.
  assert.deepEqual(chooseLayout({ ...base, speaking: null }).stage, ["ana"]);
  assert.deepEqual(chooseLayout({ ...base, speaking: "me" }).stage, ["ana"]);
  // Someone who left no longer counts.
  assert.deepEqual(chooseLayout({ ...base, speaking: "gone" }).stage, ["ana"]);
  // Alone: no stage, just the own tile.
  assert.deepEqual(chooseLayout({ ...base, people: ["me"] }), { stage: [], strip: [], grid: ["me"], reason: null });
});

test("layout: the gallery is an even grid until a screen, a pin or a spotlight takes the stage", () => {
  const people = ["me", "ana", "ben"];
  const gallery = { layout: "gallery" as const, people, screens: [] as string[], self: "me", speaking: "ben" };
  assert.deepEqual(chooseLayout(gallery), { stage: [], strip: [], grid: people, reason: null });
  // A share takes the stage, the people go small beside it.
  const shared = chooseLayout({ ...gallery, screens: ["ana"] });
  assert.deepEqual(shared, { stage: ["screen:ana"], strip: people, grid: [], reason: "screens" });
  // Several shares: each large.
  assert.deepEqual(chooseLayout({ ...gallery, screens: ["ana", "ben"] }).stage, ["screen:ana", "screen:ben"]);
  // A spotlight beats the shares; the shares stay in the strip, first.
  const spot = chooseLayout({ ...gallery, screens: ["ana"], spotlight: "ben" });
  assert.deepEqual(spot, { stage: ["ben"], strip: ["screen:ana", "me", "ana"], grid: [], reason: "spotlight" });
  // The own pin beats the spotlight (for this person only).
  assert.deepEqual(chooseLayout({ ...gallery, screens: ["ana"], spotlight: "ben", pinned: "me" }).stage, ["me"]);
  assert.deepEqual(chooseLayout({ ...gallery, pinned: "screen:ana", screens: ["ana"] }).reason, "pinned");
  // A pin or spotlight on someone or something gone is ignored.
  assert.deepEqual(chooseLayout({ ...gallery, pinned: "gone", spotlight: "screen:ben" }), { stage: [], strip: [], grid: people, reason: null });
});

test("layout: tile keys, the gallery's columns and the stored choice", () => {
  assert.equal(screenKey("p1"), "screen:p1");
  assert.equal(screenPeer("screen:p1"), "p1");
  assert.equal(screenPeer("p1"), null);
  for (const ok of ["3f1c2b4e-0000-4000-8000-000000000000", "screen:abc_DEF-1"]) assert.ok(TILE_KEY.test(ok), ok);
  for (const bad of ["", "screen:", "x".repeat(65), "a b", "screen:../x", "<b>"]) assert.ok(!TILE_KEY.test(bad), bad);
  assert.equal(galleryColumns(1, 800, 600), 1);
  assert.equal(galleryColumns(4, 1600, 900), 2);
  assert.equal(galleryColumns(9, 1600, 900), 3);
  // A wide, low box: more columns; a narrow, tall one: fewer.
  assert.equal(galleryColumns(4, 2000, 300), 4);
  assert.equal(galleryColumns(4, 400, 1600), 1);
  assert.equal(galleryColumns(6, 0, 0), 3);
  assert.deepEqual(parseViewPrefs(null), { layout: "speaker", autoPip: true });
  assert.deepEqual(parseViewPrefs({ layout: "gallery", autoPip: false }), { layout: "gallery", autoPip: false });
  assert.deepEqual(parseViewPrefs({ layout: "<script>", autoPip: "no" }), { layout: "speaker", autoPip: true });
});

test("quality: loss, round trip and a frozen picture make a connection fair or poor", () => {
  const sample = (at: number, received: number, lost: number, bytes: number, extra: Partial<{ outLoss: number | null; rtt: number | null; video: boolean }> = {}) => ({
    at,
    packetsReceived: received,
    packetsLost: lost,
    bytesReceived: bytes,
    outLoss: null,
    rtt: null,
    ...extra,
  });
  const good = linkStats(sample(0, 1000, 0, 0), sample(2000, 2000, 5, 250_000, { rtt: 0.08 }));
  assert.equal(good.rtt, 80);
  assert.ok(Math.abs(good.loss - 5 / 1005) < 1e-9);
  assert.equal(good.bitrate, 1_000_000);
  assert.equal(qualityOf(good), "good");
  assert.equal(qualityOf(linkStats(sample(0, 0, 0, 0), sample(2000, 960, 40, 0))), "fair");
  assert.equal(qualityOf(linkStats(sample(0, 0, 0, 0), sample(2000, 800, 200, 0))), "poor");
  assert.equal(qualityOf({ loss: 0, rtt: 350, bitrate: 1e6 }), "fair");
  assert.equal(qualityOf({ loss: 0, rtt: 700, bitrate: 1e6 }), "poor");
  // What they report of this browser's sending counts as well.
  assert.equal(qualityOf(linkStats(null, sample(0, 0, 0, 0, { outLoss: 0.12 }))), "poor");
  // Video arriving at a trickle looks frozen.
  assert.equal(qualityOf({ loss: 0, rtt: 50, bitrate: 20_000 }, { video: true }), "fair");
  assert.equal(qualityOf({ loss: 0, rtt: 50, bitrate: 20_000 }, { video: false }), "good");
  // The media server's judgement: the worse one wins; nothing known.
  assert.equal(qualityOf({ loss: 0, rtt: 50, bitrate: 1e6 }, { server: "poor" }), "poor");
  assert.equal(qualityOf(null, { server: "good" }), "good");
  assert.equal(qualityOf(null), "unknown");
  assert.equal(worse("good", "fair"), "fair");
  assert.equal(worse("unknown", "good"), "good");
  // Counters that went back (a new connection) give no negative loss.
  assert.equal(linkStats(sample(0, 500, 50, 9000), sample(2000, 10, 0, 100)).loss, 0);
});

test("quality: a bad network first lowers the own video, then suggests audio only, and recovers", () => {
  let state = ADAPT_START;
  const run = (quality: "good" | "fair" | "poor" | "unknown", at: number) => {
    const step = adapt(state, quality, at);
    state = step.state;
    return step.action;
  };
  assert.equal(run("poor", 0), null);
  assert.equal(run("poor", LOWER_AFTER_MS - 1), null);
  assert.equal(run("poor", LOWER_AFTER_MS), "lower");
  assert.equal(run("poor", LOWER_AFTER_MS + 2000), null);
  assert.equal(run("poor", SUGGEST_AFTER_MS), "suggest");
  // Suggested once per call.
  assert.equal(run("poor", SUGGEST_AFTER_MS + 10_000), null);
  // Good for a while: full quality again.
  assert.equal(run("good", 100_000), null);
  assert.equal(run("good", 100_000 + RESTORE_AFTER_MS - 1), null);
  assert.equal(run("good", 100_000 + RESTORE_AFTER_MS), "restore");
  assert.equal(run("good", 200_000), null);
  // A break in the bad patch starts the count again.
  state = ADAPT_START;
  run("poor", 0);
  run("fair", 4000);
  assert.equal(run("poor", 7000), null);
  assert.equal(run("poor", 7000 + LOWER_AFTER_MS), "lower");
  // After lowering, an interruption delays the suggestion as well.
  run("fair", 7000 + LOWER_AFTER_MS + 1000);
  assert.equal(run("poor", 7000 + LOWER_AFTER_MS + 2000), null);
  assert.equal(run("poor", 7000 + LOWER_AFTER_MS + 2000 + SUGGEST_AFTER_MS - LOWER_AFTER_MS), "suggest");
});

test("statistics: inbound counters add up, what the others report back and the pair's round trip", () => {
  const report = (entries: Record<string, unknown>[]) => new Map(entries.map((e, i) => [String(i), e])) as unknown as RTCStatsReport;
  const s = sampleOf(
    [
      report([
        { type: "inbound-rtp", kind: "audio", packetsReceived: 100, packetsLost: 2, bytesReceived: 1000 },
        { type: "inbound-rtp", kind: "video", packetsReceived: 300, packetsLost: -1, bytesReceived: 9000 },
        { type: "remote-inbound-rtp", fractionLost: 0.05, roundTripTime: 0.12 },
        { type: "candidate-pair", nominated: true, state: "succeeded", currentRoundTripTime: 0.3 },
      ]),
      undefined,
    ],
    42,
  )!;
  assert.deepEqual(s, { at: 42, packetsReceived: 400, packetsLost: 2, bytesReceived: 10_000, outLoss: 0.05, rtt: 0.12, video: true });
  // Without the others' report: the candidate pair's round trip.
  assert.equal(sampleOf([report([{ type: "candidate-pair", selected: true, state: "succeeded", currentRoundTripTime: 0.2 }])])!.rtt, 0.2);
  assert.equal(sampleOf([undefined, null]), null);
});

test("shortcuts: ⌘/Ctrl+D microphone, ⌘/Ctrl+E camera (not while writing), Space to talk, F full screen", () => {
  const key = (key: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; repeat: boolean }> = {}, code?: string) => ({
    key,
    code,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...mods,
  });
  const ctx = { mac: false, typing: false, control: false, full: false };
  assert.equal(callKeyAction(key("d", { ctrlKey: true }), ctx), "mic");
  assert.equal(callKeyAction(key("D", { ctrlKey: true }), ctx), "mic");
  assert.equal(callKeyAction(key("e", { ctrlKey: true }), ctx), "cam");
  // On the Mac ⌘, not Ctrl.
  assert.equal(callKeyAction(key("d", { metaKey: true }), { ...ctx, mac: true }), "mic");
  assert.equal(callKeyAction(key("d", { ctrlKey: true }), { ...ctx, mac: true }), null);
  assert.equal(callKeyAction(key("d", { metaKey: true }), ctx), null);
  // Other modifiers: not the call's.
  assert.equal(callKeyAction(key("d", { ctrlKey: true, shiftKey: true }), ctx), null);
  assert.equal(callKeyAction(key("e", { ctrlKey: true, altKey: true }), ctx), null);
  // While writing: the microphone still, the camera not (⌘E is inline code there).
  assert.equal(callKeyAction(key("d", { ctrlKey: true }), { ...ctx, typing: true }), "mic");
  assert.equal(callKeyAction(key("e", { ctrlKey: true }), { ...ctx, typing: true }), null);
  // A Cyrillic layout: the physical key.
  assert.equal(callKeyAction(key("в", { ctrlKey: true }, "KeyD"), ctx), "mic");
  // Space: not while writing, not on a button, not with modifiers.
  assert.equal(callKeyAction(key(" ", {}, "Space"), ctx), "talk");
  assert.equal(callKeyAction(key(" ", {}, "Space"), { ...ctx, typing: true }), null);
  assert.equal(callKeyAction(key(" ", {}, "Space"), { ...ctx, control: true }), null);
  assert.equal(callKeyAction(key(" ", { shiftKey: true }, "Space"), ctx), null);
  assert.equal(callKeyAction(key(" ", { ctrlKey: true }, "Space"), ctx), null);
  // F only in the full view, not repeated, not while writing.
  assert.equal(callKeyAction(key("f"), ctx), null);
  assert.equal(callKeyAction(key("f"), { ...ctx, full: true }), "fullscreen");
  assert.equal(callKeyAction(key("f", { repeat: true }), { ...ctx, full: true }), null);
  assert.equal(callKeyAction(key("f"), { ...ctx, full: true, typing: true }), null);
  assert.equal(callKeyAction(key("x", { ctrlKey: true }), ctx), null);
  assert.equal(callKeyAction(key("Control", { ctrlKey: true }), ctx), null);
  // Where focus is.
  const el = (match: string | null, editable = false) => ({ isContentEditable: editable, closest: (sel: string) => (match && sel.split(",").some((s) => s.trim() === match) ? {} : null) });
  assert.deepEqual(focusContext(el("textarea") as never), { typing: true, control: false });
  assert.deepEqual(focusContext(el(null, true) as never), { typing: true, control: false });
  assert.deepEqual(focusContext(el("button") as never), { typing: false, control: true });
  assert.deepEqual(focusContext(el(null) as never), { typing: false, control: false });
  assert.deepEqual(focusContext(null), { typing: false, control: false });
});

test("a shared screen's zoom: steps keep the middle, nothing leaves the box, the arrows show more of their side", async () => {
  const { arrowZoom, clampZoom, MAX_ZOOM, NO_ZOOM, stepZoom } = await import("../lib/calls/screen-zoom");
  const box = { width: 400, height: 200 };
  let zoom = stepZoom(NO_ZOOM, 1, box);
  assert.deepEqual(zoom, { scale: 1.5, x: 0, y: 0 });
  assert.equal(arrowZoom(NO_ZOOM, "ArrowRight", box), null, "nothing to move");
  assert.equal(arrowZoom(zoom, "Enter", box), null);
  zoom = arrowZoom(zoom, "ArrowRight", box)!;
  assert.deepEqual(zoom, { scale: 1.5, x: -60, y: 0 });
  // Up to the edge, no further.
  assert.equal(arrowZoom(zoom, "ArrowRight", box)!.x, -100);
  assert.equal(arrowZoom(zoom, "ArrowUp", box)!.y, 50);
  // Larger: the same spot stays in the middle.
  assert.deepEqual(stepZoom(zoom, 1, box), { scale: 2.25, x: -90, y: 0 });
  for (let i = 0; i < 9; i++) zoom = stepZoom(zoom, 1, box);
  assert.equal(zoom.scale, MAX_ZOOM);
  for (let i = 0; i < 9; i++) zoom = stepZoom(zoom, -1, box);
  assert.equal(zoom.scale, 1);
  assert.ok(zoom.x === 0 && zoom.y === 0);
  // Out of full screen the box shrinks.
  assert.deepEqual(clampZoom({ scale: 2, x: 800, y: -10 }, box), { scale: 2, x: 200, y: -10 });
});

// ---- The spotlight as the call's state ----
const { id, run } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { setWorkspaceModules } = await import("../lib/workspace-modules");
const store = await import("../lib/calls/store");
const { setSpotlight } = await import("../lib/calls/spotlight");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.com`);
  return { id: uid, name, email: `${uid}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const fails = async (fn: () => unknown, status: number) => assert.rejects(async () => fn(), (e: { status?: number }) => e.status === status);

test("spotlight: moderators put a tile large for everyone; it is in the call's state", async () => {
  const mara = await user("Mara"),
    ben = await user("Ben"),
    wid = await createWorkspace(mara.id, "Spotlight"),
    boot = await bootstrap(mara, wid);
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  await setWorkspaceModules(mara, { workspaceId: wid, turnOn: ["calls"] });
  const page = ((await command(mara, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Board", kind: "whiteboard" })) as { id: string }).id;
  const context = { kind: "page" as const, id: page };
  const mc = id(),
    bc = id();
  const started = await store.joinCall(mara, context, mc);
  const callId = started.call.id;
  assert.equal(started.call.spotlight, null);
  await store.joinCall(ben, context, bc);
  // Ben speaks but does not moderate (as when the context names other organisers).
  await run("UPDATE call_members SET moderator=0 WHERE call_id=? AND user_id=?", callId, ben.id);
  assert.ok(started.me.moderator);
  // Not a moderator: refused; nonsense: refused.
  await fails(() => setSpotlight(ben, callId, bc, mara.id), 403);
  await fails(() => setSpotlight(mara, callId, mc, "<img>"), 400);
  await setSpotlight(mara, callId, mc, ben.id);
  assert.equal((await store.callState(ben, context)).call!.spotlight, ben.id);
  await setSpotlight(mara, callId, mc, `screen:${ben.id}`);
  assert.equal((await store.callViewOf(callId))!.spotlight, `screen:${ben.id}`);
  await setSpotlight(mara, callId, mc, null);
  assert.equal((await store.callViewOf(callId))!.spotlight, null);
  await store.leaveCall(ben, callId, bc);
  await store.leaveCall(mara, callId, mc);
});
