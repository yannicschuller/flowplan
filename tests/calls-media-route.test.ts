// The media server per call (modules/calls/route.ts): the limit `mediaServer`
// (modules/admin/user-limits.ts – own value, else true wins among the groups, else
// CALLS_DEFAULT_MEDIA_SERVER; administrators always), the route decided by
// who starts a call and kept for everyone in it, and what a call peer to
// peer by the plan offers. LiveKit is a local stand-in, keys are made up at
// runtime. Never the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-calls-route-"));
process.env.APP_URL = "https://flowplan.example.test";
for (const key of ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "LIVEKIT_API_URL", "LIVEKIT_EGRESS", "LIVEKIT_EGRESS_DIR", "CALLS_MAX_PARTICIPANTS", "CALLS_DEFAULT_MEDIA_SERVER", "FLOWPLAN_AI"]) delete process.env[key];
const EGRESS_DIR = mkdtempSync(join(tmpdir(), "flowplan-route-egress-"));
function mediaServerOn() {
  process.env.LIVEKIT_URL = "wss://livekit.example.test";
  process.env.LIVEKIT_API_KEY = `key-${randomBytes(6).toString("hex")}`;
  process.env.LIVEKIT_API_SECRET = randomBytes(24).toString("hex");
  process.env.LIVEKIT_EGRESS = "on";
  process.env.LIVEKIT_EGRESS_DIR = EGRESS_DIR;
}
function mediaServerOff() {
  for (const key of ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "LIVEKIT_EGRESS", "LIVEKIT_EGRESS_DIR"]) delete process.env[key];
}

const { id, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { setWorkspaceModules } = await import("../modules/feature-modules/workspace-modules");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const limits = await import("../modules/admin/user-limits");
const route = await import("../modules/calls/route");
const livekit = await import("../modules/calls/livekit");
const store = await import("../modules/calls/store");
const media = await import("../modules/calls/media");
const recording = await import("../modules/calls/recording");

livekit.setMediaServerApi({
  async setPublish() {},
  async remove() {},
  async muteAll() {},
  async startRecording() {
    return { egressId: "EG_1" };
  },
  async stopRecording() {},
  async ping() {
    return { rooms: 0 };
  },
});

async function user(name: string, isAdmin = false): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.com`);
  return { id: uid, name, email: `${uid}@example.com`, groups: [], isAdmin, disabled: 0, created_at: "" };
}
const fails = async <Result>(fn: () => Result, status: number, message?: string) =>
  assert.rejects(async () => fn(), (e: { status?: number; message?: string }) => e.status === status && (!message || e.message === message));
const client = () => id();

const mara = await user("Mara"),
  ben = await user("Ben"),
  ada = await user("Ada", true),
  wid = await createWorkspace(mara.id, "Route"),
  boot = await bootstrap(mara, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, ada.id, "editor");
await setWorkspaceModules(mara, { workspaceId: wid, turnOn: ["calls"] });
const newPage = async (title: string) => ({ kind: "page" as const, id: createdResult(await command(mara, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title })).id });
const settings = { defaultUserStorageMb: 0, defaultUserWorkspaces: 0, maxUploadMb: 100 };

test("the limit: own value, else true wins among the groups, else the instance's default", () => {
  assert.equal(limits.mediaServerDefault({}), true, "default on: nothing changes for self-hosters");
  assert.equal(limits.mediaServerDefault({ CALLS_DEFAULT_MEDIA_SERVER: "off" }), false);
  assert.equal(limits.mediaServerDefault({ CALLS_DEFAULT_MEDIA_SERVER: "0" }), false);
  assert.equal(limits.mediaServerDefault({ CALLS_DEFAULT_MEDIA_SERVER: "on" }), true);
  const rules = [
    { target: "dir:Free", limits: { mediaServer: false } },
    { target: "dir:Plus", limits: { mediaServer: true } },
  ];
  const resolve = (own: Parameters<typeof limits.resolveUserLimits>[0], groups: string[], fallback: boolean) => limits.resolveUserLimits(own, rules, groups, settings, undefined, fallback);
  let r = resolve({}, [], false);
  assert.equal(r.values.mediaServer, false);
  assert.equal(r.sources.mediaServer.from, "default");
  assert.equal(resolve({}, [], true).values.mediaServer, true);
  // A group's true wins over another's false.
  r = resolve({}, ["dir:Free", "dir:Plus"], false);
  assert.equal(r.values.mediaServer, true);
  assert.deepEqual(r.sources.mediaServer, { from: "group", group: "dir:Plus" });
  assert.equal(resolve({}, ["dir:Free"], true).values.mediaServer, false, "a group's false applies over the default");
  // The own value wins.
  r = resolve({ mediaServer: false }, ["dir:Plus"], true);
  assert.equal(r.values.mediaServer, false);
  assert.equal(r.sources.mediaServer.from, "user");
});

test("the route: decided at the start, kept while the call runs, peer to peer without the media server", () => {
  assert.equal(route.startRoute(false, true), "mesh");
  assert.equal(route.startRoute(true, true), "livekit");
  assert.equal(route.startRoute(true, false), "plan");
  // Stored; a row from before (NULL) follows the instance's setup.
  assert.equal(route.routeOf("plan", true), "plan");
  assert.equal(route.routeOf("mesh", true), "mesh");
  assert.equal(route.routeOf("livekit", true), "livekit");
  assert.equal(route.routeOf(null, true), "livekit");
  assert.equal(route.routeOf(null, false), "mesh");
  assert.equal(route.routeOf("livekit", false), "mesh", "a media server that is gone");
  // What a call offers: the mesh's limits peer to peer, the plan's link with "plan".
  const on = { LIVEKIT_URL: "wss://lk.example.test", LIVEKIT_API_KEY: "k", LIVEKIT_API_SECRET: "s", LIVEKIT_EGRESS: "on", LIVEKIT_EGRESS_DIR: "/rec" };
  assert.deepEqual(route.routeFeatures("livekit", null, on), { mediaServer: true, maxPeople: 100, recording: true, breakouts: true, webinar: true });
  assert.deepEqual(route.routeFeatures("plan", "https://billing.example.test/preise", on), { mediaServer: false, maxPeople: 12, recording: false, breakouts: true, webinar: false, plan: { url: "https://billing.example.test/preise" } });
  assert.deepEqual(route.routeFeatures("mesh", null, {}), { mediaServer: false, maxPeople: 12, recording: false, breakouts: true, webinar: false });
  assert.equal(route.routeMaxPeople({ media_route: "plan" }, on), 12);
  assert.equal(route.routeMaxPeople({ media_route: "livekit" }, on), 100);
  assert.equal(route.usesMediaServer("plan"), false);
});

test("who starts the call decides for everyone in it; recording and webinar need the media server", async () => {
  mediaServerOn();
  process.env.CALLS_DEFAULT_MEDIA_SERVER = "off";
  await saveInstanceSettings({ moreLimitsUrl: "https://billing.example.test/preise" });
  try {
    // Ben has no media server: his call runs peer to peer – Mara (who has it) joins it so too.
    await limits.setUserLimits(mara.id, { mediaServer: true });
    const ctx = await newPage("Free call");
    const bc = client(),
      mc = client();
    const started = await store.joinCall(ben, ctx, bc, Date.now(), { webinar: true });
    assert.equal(started.media.kind, "mesh");
    assert.equal(started.call.media, "mesh");
    assert.equal(started.call.webinar, false, "no webinar peer to peer");
    assert.deepEqual(started.call.features.plan, { url: "https://billing.example.test/preise" });
    assert.equal(started.call.features.maxPeople, 12);
    const joined = await store.joinCall(mara, ctx, mc);
    assert.equal(joined.media.kind, "mesh");
    assert.equal((await store.mediaToken(mara, started.call.id, mc)).kind, "mesh");
    await fails(() => recording.requestRecording(ben, started.call.id, bc, {}), 409, recording.RECORDING_TEXTS.needsPlan);
    await fails(() => media.setWebinar(ben, started.call.id, bc, true), 409, media.MEDIA_TEXTS.needsPlan);
    // Ben getting the right mid-call changes nothing: a call never switches.
    await limits.setUserLimits(ben.id, { mediaServer: true });
    assert.equal((await store.mediaToken(ben, started.call.id, bc)).kind, "mesh");
    await store.leaveCall(mara, started.call.id, mc);
    await store.leaveCall(ben, started.call.id, bc);

    // Started by someone with the right: over LiveKit for everyone, Ben's new call too.
    await limits.setUserLimits(ben.id, {});
    const paid = await newPage("Plus call");
    const m2 = client(),
      b2 = client();
    const big = await store.joinCall(mara, paid, m2, Date.now(), { webinar: true });
    assert.equal(big.media.kind, "livekit");
    assert.equal(big.call.webinar, true);
    assert.equal(big.call.features.plan, undefined);
    assert.equal(big.call.features.maxPeople, 100);
    assert.equal((await store.joinCall(ben, paid, b2)).media.kind, "livekit", "Ben joins a call over the media server");
    // Mara losing the right mid-call changes nothing either.
    await limits.setUserLimits(mara.id, { mediaServer: false });
    assert.equal((await store.mediaToken(ben, big.call.id, b2)).kind, "livekit");
    await store.leaveCall(ben, big.call.id, b2);
    await store.leaveCall(mara, big.call.id, m2);

    // Administrators are not limited.
    const adminCall = await newPage("Admin call");
    const ac = client();
    const byAdmin = await store.joinCall(ada, adminCall, ac);
    assert.equal(byAdmin.media.kind, "livekit");
    await store.leaveCall(ada, byAdmin.call.id, ac);

    // Without the default off: everyone has it (the self-hosted case).
    delete process.env.CALLS_DEFAULT_MEDIA_SERVER;
    await limits.setUserLimits(mara.id, {});
    const open = await newPage("Default call");
    const oc = client();
    assert.equal((await store.joinCall(ben, open, oc)).media.kind, "livekit");
    assert.equal(await route.mayUseMediaServer(ben), true);
    const running = await store.callState(ben, open);
    await store.leaveCall(ben, running.call!.id, oc);

    // The bootstrap tells the person (Speicher & KI).
    process.env.CALLS_DEFAULT_MEDIA_SERVER = "off";
    const mine = (await bootstrap(ben, wid)).myLimits!;
    assert.equal(mine.mediaServer, false);
    assert.equal(mine.mediaServerConfigured, true);
  } finally {
    delete process.env.CALLS_DEFAULT_MEDIA_SERVER;
    await saveInstanceSettings({ moreLimitsUrl: "" });
    mediaServerOff();
  }
});

test("without a media server every call is peer to peer, without the plan hint", async () => {
  process.env.CALLS_DEFAULT_MEDIA_SERVER = "off";
  try {
    const ctx = await newPage("Mesh call");
    const c = client();
    const joined = await store.joinCall(ben, ctx, c);
    assert.equal(joined.media.kind, "mesh");
    assert.equal(joined.call.features.plan, undefined);
    // The media server configured later: the running call stays peer to peer.
    mediaServerOn();
    assert.equal((await store.mediaToken(ben, joined.call.id, c)).kind, "mesh");
    await store.leaveCall(ben, joined.call.id, c);
  } finally {
    delete process.env.CALLS_DEFAULT_MEDIA_SERVER;
    mediaServerOff();
  }
});
