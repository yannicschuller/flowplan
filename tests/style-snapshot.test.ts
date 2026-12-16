// scripts/style-snapshot.mjs (fork-owned, Tailwind step, docs/research/tailwind-v4.md §7):
// a comparison that compares nothing is not "no differences", and a state
// named for --only that does not exist is refused before the run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { diffSnapshots as diffUntyped, load, pinLiveAdmin, save, unexpectedErrors, unknownStates } from "../scripts/style-snapshot.mjs";
import type { JsonValue } from "../modules/shared/json-value";
import { z } from "zod";

type SeedSettings = { aiEnabled: unknown; startScreen: unknown; settingsLevel: unknown };
type Snapshot = { meta: Record<string, never>; states: Record<string, { elements: Record<string, JsonValue> }> };
const diff = z.object({ total: z.number(), error: z.string().optional(), states: z.record(z.string(), z.object({ error: z.string().optional(), changes: z.array(z.object({ prop: z.string(), paths: z.array(z.string()) })) })) });
const diffSnapshots = (a: Snapshot, b: Snapshot) => diff.parse(diffUntyped(a, b));

const state = { styles: ["color:red"], elements: { html: [0, "0,0 10×10"] } };
const snapshot = (states: Record<string, typeof state>) => ({ meta: {}, states });

test("diff of two snapshots without states is a failure, not 'no differences'", () => {
  const result = diffSnapshots(snapshot({}), snapshot({}));
  assert.ok(result.total > 0);
  assert.match(result.error ?? "", /no states/);
});

test("a state in only one snapshot counts as a difference", () => {
  const result = diffSnapshots(snapshot({ home: state, "home-dark": state }), snapshot({ home: state }));
  assert.equal(result.total, 1);
  assert.equal(result.states["home-dark"].error, "missing in B");
});

test("two equal snapshots have no differences", () => {
  assert.equal(diffSnapshots(snapshot({ home: state }), snapshot({ home: state })).total, 0);
});

test("a state that is an error message accepts only that message, whole, inside its dialog", () => {
  const alert = { dialog: "bericht.html", text: "Die Datei ist zu groß für die Vorschau." };
  const own = { text: alert.text, dialog: "bericht.html" };
  const crash = { text: "Etwas ist schiefgelaufen.", dialog: null };
  assert.deepEqual(unexpectedErrors([own], alert), []);
  // Twice is not the state either.
  assert.deepEqual(unexpectedErrors([own, own], alert), ['shown 2 times: "Die Datei ist zu groß für die Vorschau." in "bericht.html"']);
  // The root error boundary instead of, or next to, the state's message.
  assert.deepEqual(unexpectedErrors([crash], alert), ["Etwas ist schiefgelaufen.", 'not shown: "Die Datei ist zu groß für die Vorschau." in "bericht.html"']);
  assert.deepEqual(unexpectedErrors([own, crash], alert), ["Etwas ist schiefgelaufen."]);
  // The same text outside the dialog, or only part of it: not the state.
  assert.equal(unexpectedErrors([{ ...own, dialog: null }], alert).length, 2);
  assert.equal(unexpectedErrors([{ ...own, text: `${alert.text} Mehr` }], alert).length, 2);
  // A state without a message of its own accepts none.
  assert.deepEqual(unexpectedErrors([own], undefined), ['Die Datei ist zu groß für die Vorschau. (in "bericht.html")']);
  assert.deepEqual(unexpectedErrors([], undefined), []);
});

test("--only names that are not states are reported", () => {
  const states = [{ name: "home" }, { name: "home-dark" }];
  assert.deepEqual(unknownStates("hom-dark,home", states), ["hom-dark"]);
  assert.deepEqual(unknownStates("home,home-dark", states), []);
  assert.deepEqual(unknownStates("home,", states), [""]);
});

test("the build's commit and id come from the standalone build, and a build of another commit is refused", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { buildInfo, staleBuild } = await import("../scripts/style-snapshot.mjs");
  const root = mkdtempSync(join(tmpdir(), "snap-build-"));
  const dir = join(root, "dist");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "BUILD_ID"), "abc123\n");
  writeFileSync(join(dir, "start-build.json"), JSON.stringify({ commit: "859c917b8ec147c6", builtAt: "2026-12-09T04:39:21.206Z" }));
  const info = buildInfo("dist", root);
  assert.deepEqual(info, { commit: "859c917b8ec147c6", buildId: "abc123", builtAt: "2026-12-09T04:39:21.206Z", dirty: false });
  writeFileSync(join(dir, "start-build.json"), JSON.stringify({ commit: "859c917b8ec147c6", dirty: "1" }));
  assert.equal(buildInfo("dist", root).dirty, true, "a build from uncommitted changes says so");
  assert.equal(staleBuild(info, "859c917b8ec147c6cf8f7857e5010bb77ee88d95"), null);
  assert.match(staleBuild(info, "6d5299a3a0c84f5c614a709a0bd1a90e7f00c3a3") ?? "", /859c917b8ec1.*6d5299a3a0c8/);
  assert.match(staleBuild({ ...info, commit: "" }, "6d5299a3a0c8") ?? "", /no commit/);
});

test("a list item's ::marker is recorded, so a marker colour change shows in the diff", async (t) => {
  const { launchChromium } = await import("../scripts/chromium.mjs");
  const { captureInPage } = await import("../scripts/style-snapshot.mjs");
  const { browser, error } = await launchChromium();
  if (!browser) return t.skip(`no Chromium: ${error}`);
  try {
    const page = await browser.newPage();
    const capture = async (style: string) => {
      await page.setContent(`<style>${style}</style><ol><li>eins</li></ol>`);
      return page.evaluate(captureInPage);
    };
    const a = await capture("");
    const b = await capture("li::marker { color: rgb(255, 0, 0) }");
    const marker = "html>body>ol>li::marker";
    assert.ok(marker in a.elements, `recorded: ${Object.keys(a.elements).join(", ")}`);
    const change = diffSnapshots({ meta: {}, states: { s: a } }, { meta: {}, states: { s: b } }).states.s.changes.find((c) => c.prop === "color");
    assert.deepEqual(change?.paths, [marker]);
  } finally {
    await browser.close();
  }
});

test("the administration's live measurements are the same on every run, times are kept", () => {
  const summary = (requests: number, bytes: number) => ({ charts: { requests24h: [null, requests], errors24h: [null, 0] }, push: { hourly: [requests] }, storage: { bytes, databaseBytes: bytes, uploadBytes: 0, backup: { lastAt: 5 } } });
  assert.deepEqual(pinLiveAdmin("/api/admin/summary", summary(3, 100)), pinLiveAdmin("/api/admin/summary", summary(70, 2000)));
  const monitoring = (cpu: number | null, rss: number) => ({ at: 9, server: { series: { bucketMs: 300000, points: [{ at: 1, cpu, rss }] } }, system: { instances: [{ seenAt: 7, rssMb: rss }] } });
  const a = pinLiveAdmin("/api/admin/monitoring", monitoring(null, 5));
  assert.deepEqual(a, pinLiveAdmin("/api/admin/monitoring", monitoring(0.4, 900)));
  const { server, system } = z.object({ server: z.object({ series: z.object({ bucketMs: z.number(), points: z.array(z.object({ at: z.number(), cpu: z.number() })) }) }), system: z.object({ instances: z.array(z.object({ seenAt: z.number() })) }) }).parse(a);
  assert.equal(server.series.bucketMs, 300000);
  assert.equal(server.series.points[0].at, 1);
  assert.equal(system.instances[0].seenAt, 7);
  z.number().parse(server.series.points[0].cpu);
  const storage = (bytes: number) => ({ checkedAt: "x", local: { database: [{ name: "db", bytes }] } });
  assert.deepEqual(pinLiveAdmin("/api/admin/storage", storage(1)), pinLiveAdmin("/api/admin/storage", storage(2)));
  // Other answers pass unchanged.
  assert.deepEqual(pinLiveAdmin("/api/admin/operations", { workers: [{ lastRun: 3 }] }), { workers: [{ lastRun: 3 }] });
});

test("the capture segment's prepares leave the settings its states need, in runner order", async () => {
  const { STATES } = await import("../scripts/style-snapshot-states.mjs");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { DatabaseSync } = await import("node:sqlite");
  // The capture prepares clear demo_until in the data dir's database.
  const data = mkdtempSync(join(tmpdir(), "snap-capture-"));
  try {
    const db = new DatabaseSync(join(data, "flowplan.sqlite"));
    try {
      db.exec("CREATE TABLE users (demo_until TEXT); INSERT INTO users VALUES (NULL);");
    } finally {
      db.close();
    }
    // The seed's initial settings, mutated by the prepares' commands.
    const settings: SeedSettings = { aiEnabled: false, startScreen: "home", settingsLevel: "normal" };
    let seq = 0;
    const command = async (body: Record<string, JsonValue | undefined>) => {
      if (body.action === "admin.ai") settings.aiEnabled = z.looseObject({ enabled: z.boolean().optional() }).optional().parse(body.settings)?.enabled;
      else if (body.action === "profile.startScreen") settings.startScreen = body.startScreen;
      else if (body.action === "profile.settingsLevel") settings.settingsLevel = body.level;
      else if (body.action === "page.create") return { id: `created-${++seq}` };
      return {};
    };
    const ids = { workspaceId: "ws", spaceId: "sp", databaseId: "db", aiBase: "http://ai.invalid" };
    const admin = { api: { get: () => assert.fail("capture prepares must not fetch from the server") }, data, origin: "http://x.invalid" };
    // The runner (style-snapshot.mjs, snap) prepares every state in STATES
    // order and only then skips the ones --only did not name, so a filtered
    // run still executes the prepares above each selected state. Run the
    // capture segment the same way and assert at the selected points.
    const from = STATES.findIndex((s) => s.name === "phone-share-target");
    const to = STATES.findIndex((s) => s.name === "phone-settings-clipper");
    assert.ok(from >= 0 && to >= from, "the capture segment is in STATES");
    for (const state of STATES.slice(from, to + 1)) {
      await state.prepare?.(command, ids, admin);
      if (state.name === "phone-start-capture") {
        // capture-inbox-sort's prepare above turned AI off again, after the
        // AI states raised it, so the start screen shows no improve button.
        assert.equal(settings.aiEnabled, false);
        assert.equal(settings.startScreen, "capture");
      }
      if (state.name === "phone-settings-clipper") {
        // This state has no prepare of its own: settings-clipper's, just
        // above it, restored the start screen to home.
        assert.equal(settings.startScreen, "home");
        assert.equal(settings.aiEnabled, false);
      }
    }
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test("a snapshot is saved as lines and loads again, also in the old one-object form", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { gzipSync } = await import("node:zlib");
  const dir = mkdtempSync(join(tmpdir(), "style-snapshot-"));
  const result = { meta: { commit: "abc" }, states: { one: state, two: { ...state, error: "x" } } };
  await save(join(dir, "new.json.gz"), result);
  assert.deepEqual(await load(join(dir, "new.json.gz")), result);
  writeFileSync(join(dir, "old.json.gz"), gzipSync(JSON.stringify(result)));
  assert.deepEqual(await load(join(dir, "old.json.gz")), result);
});
