// Scripts of the CI workflows that decide something: which gallery scenes a
// pull request's screenshots show (scripts/gallery/pr-scenes.ts) and how the
// nightly flake report counts (scripts/flake-report.mjs); and how
// screenshots of several pull requests get onto one branch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { FALLBACK, MAX, SCENE_FILES, SCENES_FILE, changedScenes, isUiFile, parseScenesSource, scenesFor, withoutPicture } from "../scripts/gallery/pr-scenes";
import { SCENES } from "../scripts/gallery/scenes";
import { SETTINGS_SECTIONS } from "../lib/settings-sections";
// @ts-ignore – plain JavaScript module
import { collect, markdown } from "../scripts/flake-report.mjs";

test("PR screenshots: only interface files, covered scenes first, a fallback, a limit", () => {
  assert.ok(isUiFile("components/chat/chat-dialogs.tsx"));
  assert.ok(isUiFile("app/globals.css"));
  assert.ok(isUiFile("app/(app)/page.tsx"));
  assert.ok(!isUiFile("app/api/[...path]/route.ts"));
  assert.ok(!isUiFile("lib/db.ts"));
  assert.ok(!isUiFile("tests/browser/chat.spec.ts"));
  assert.deepEqual(scenesFor(["lib/db.ts", "README.md"]), { scenes: [], files: {}, dropped: [], without: {} }, "no interface file: nothing to render");

  const covered = SCENES.find((s) => s.covers?.length)!;
  const file = covered.covers![0];
  assert.ok(scenesFor([file]).scenes.includes(covered.id), `${file} → ${covered.id}`);
  assert.deepEqual(scenesFor(["app/globals.css"]).scenes, FALLBACK);
  const ids = new Set(SCENES.map((s) => s.id));
  for (const id of FALLBACK) assert.ok(ids.has(id), `fallback scene ${id} exists`);

  const many = scenesFor(SCENES.flatMap((s) => s.covers ?? []));
  assert.equal(many.scenes.length, MAX);
  assert.ok(many.dropped.length > 0);
  for (const id of many.scenes) assert.ok(ids.has(id));
});

// A small scenes.ts: two helpers (one using the other), scenes on one line,
// over several lines, and two made by a spread.
const SOURCE = `import type { Scene } from "./types";

const dialog = (page: Page) => page.getByRole("dialog");
async function openChat(page: Page) {
  await dialog(page).waitFor();
}

const pages: Scene[] = [
  { id: "home", group: "Pages", title: "Start page", path: "#home" },
  // A comment above a scene.
  {
    id: "inbox",
    group: "Pages",
    title: "Inbox",
    steps: async (page) => {
      await openChat(page);
    },
  },
  ...([false, true] as const).map((wide) => ({
    id: wide ? "chat-general" : "chat-overview",
    group: "Pages" as const,
    title: "Chat",
  })),
  { id: "document", group: "Pages", title: "Document", path: "#doc" },
];

export const SCENES: Scene[] = [
  ...pages,
];
`;
const KNOWN = ["home", "inbox", "chat-general", "chat-overview", "document"];

test("PR screenshots: scenes whose own definition in scenes.ts changed", () => {
  const { scenes, helpers } = parseScenesSource(SOURCE, KNOWN);
  assert.deepEqual([...scenes.keys()].sort(), [...KNOWN].sort());
  assert.deepEqual([...helpers.keys()], ["dialog", "openChat"]);
  assert.deepEqual(changedScenes(SOURCE, SOURCE, KNOWN), { direct: [], viaHelpers: [] }, "nothing changed");
  const comment = SOURCE.replace("// A comment above a scene.", "// Another comment.");
  assert.deepEqual(changedScenes(SOURCE, comment, KNOWN), { direct: [], viaHelpers: [] }, "comments don't count");
  assert.deepEqual(changedScenes(SOURCE, SOURCE.replace('title: "Inbox"', 'title: "The inbox"'), KNOWN).direct, ["inbox"]);
  assert.deepEqual(changedScenes(SOURCE, SOURCE.replace('title: "Chat"', 'title: "Chat!"'), KNOWN).direct.sort(), ["chat-general", "chat-overview"], "a spread: all its scenes");
  const added = SOURCE.replace('  { id: "document"', '  { id: "home", group: "Pages", title: "Start again", path: "#home2" },\n  { id: "document"');
  assert.deepEqual(changedScenes(SOURCE, added, KNOWN).direct, ["home"], "a new or repeated definition");
  // A helper used through another helper.
  assert.deepEqual(changedScenes(SOURCE, SOURCE.replace('getByRole("dialog")', 'getByRole("alertdialog")'), KNOWN), { direct: [], viaHelpers: ["inbox"] });

  // In scenesFor: the changed scenes first, then the files round-robin.
  const before = SOURCE;
  const after = before.replace('title: "Inbox"', 'title: "The inbox"');
  const result = scenesFor([SCENES_FILE, "app/globals.css"], { before, after });
  assert.equal(result.scenes[0], "inbox");
  assert.deepEqual(result.files[SCENES_FILE], ["inbox"]);
  assert.ok(FALLBACK.every((id) => result.scenes.includes(id)));
  assert.deepEqual(scenesFor([SCENES_FILE]), { scenes: [], files: {}, dropped: [], without: {} }, "without both versions: nothing from scenes.ts");
  assert.deepEqual(scenesFor(["app/globals.css"], { before, after }).files[SCENES_FILE], undefined, "scenes.ts not in the diff");
});

test("PR screenshots: the real scene files parse to every literal scene id", () => {
  // One after the other, as browser.yml hands them over.
  const gallery = new URL("../scripts/gallery/", import.meta.url);
  const files = ["helpers.ts", "scenes.ts", ...readdirSync(new URL("scenes/", gallery)).map((f) => `scenes/${f}`)];
  assert.ok(files.length > 3);
  for (const file of files) assert.match(`scripts/gallery/${file}`, SCENE_FILES);
  for (const file of ["scripts/gallery/seed.ts", "scripts/gallery/pr-scenes.ts", "scripts/gallery/scenes.json"]) assert.doesNotMatch(file, SCENE_FILES);
  const source = files.map((f) => readFileSync(new URL(f, gallery), "utf8")).join("");
  const { scenes } = parseScenesSource(source);
  const ids = new Set(SCENES.map((s) => s.id));
  for (const id of scenes.keys()) assert.ok(ids.has(id), id);
  // The settings sections come from a map over SETTINGS_SECTIONS; every
  // other scene is found.
  const sections = new Set(SETTINGS_SECTIONS.map((s) => `${s.area}-${s.id}`));
  const missing = [...ids].filter((id) => !scenes.has(id) && !sections.has(id));
  assert.deepEqual(missing, []);
  assert.equal(MAX, 16);
});

const report = (tests: { status: string; results?: { status: string }[] }[], file = "chat.spec.ts", line = 10) => ({
  config: { rootDir: "tests/browser" },
  suites: [{ title: file, specs: [{ title: "sends a message", file, line, tests: tests.map((t) => ({ projectName: "desktop", results: [], ...t })) }] }],
});

test("flake report: flaky across retries and repeats, failing every time apart", () => {
  const result = collect([
    report([{ status: "expected" }, { status: "flaky", results: [{ status: "failed" }, { status: "passed" }] }]),
    report([{ status: "expected" }, { status: "unexpected", results: [{ status: "failed" }, { status: "failed" }] }], "journal.spec.ts", 5),
    report([{ status: "unexpected" }, { status: "unexpected" }], "e2ee.spec.ts", 3),
    report([{ status: "expected" }, { status: "expected" }], "home.spec.ts", 1),
  ]);
  assert.equal(result.total, 4);
  assert.deepEqual(
    result.flaky.map((r: { spec: string; runs: number; passed: number; flaky: number; failed: number }) => [r.spec, r.runs, r.passed, r.flaky, r.failed]),
    [
      ["tests/browser/chat.spec.ts:10", 2, 1, 1, 0],
      ["tests/browser/journal.spec.ts:5", 2, 1, 0, 1],
    ],
  );
  assert.deepEqual(result.failing.map((r: { spec: string }) => r.spec), ["tests/browser/e2ee.spec.ts:3"]);
  const text = markdown(result);
  assert.match(text, /2 flaky, 1 failing every time/);
  assert.match(text, /\*\*Flaky:\*\*/);
  assert.match(markdown(collect([report([{ status: "expected" }])])), /No flaky or failing specs/);
});

test("infrastructure retry: only GitHub's failures, only the first attempt", async () => {
  // @ts-ignore – plain JavaScript module
  const { decide, infraReason } = await import("../scripts/infra-retry.mjs");
  const step = (name: string, conclusion: string | null) => ({ name, conclusion });
  const ours = { id: 1, name: "unit (1)", conclusion: "failure", steps: [step("Set up job", "success"), step("Run npm test", "failure"), step("Complete job", "success")] };
  const lost = { id: 2, name: "build", conclusion: "failure", steps: [step("Set up job", "success"), step("Run npm ci", "success")] };
  const never = { id: 3, name: "shard (4)", conclusion: "failure", steps: [] };
  const cancelled = { id: 4, name: "browser shard 2", conclusion: "cancelled", steps: [step("Set up job", "success"), step("Browser specs", "cancelled")] };
  const run = { run_attempt: 1, conclusion: "failure" };

  assert.equal(infraReason(ours), "", "a failing test is the code's");
  assert.match(infraReason(lost, ["The hosted runner: GitHub Actions 12 lost communication with the server."]), /lost communication/);
  assert.match(infraReason(never), /before any of its own steps/);
  assert.match(infraReason(lost, ["The job was not acquired by Runner of type hosted even after multiple attempts"]), /not acquired/);
  assert.equal(infraReason(cancelled, ["The job running on runner X has exceeded the maximum execution time of 45 minutes."]), "", "its own time limit");
  assert.match(infraReason(cancelled), /cancelled without a newer run/);
  assert.equal(infraReason(cancelled, [], true), "", "replaced by a newer run (concurrency)");

  assert.equal(decide(run, [ours]).retry, false);
  assert.deepEqual(decide(run, [never]).reasons.map((r: { job: string }) => r.job), ["shard (4)"]);
  assert.equal(decide({ ...run, run_attempt: 2 }, [never]).retry, false, "never a second retry");
  assert.equal(decide({ ...run, conclusion: "success" }, [never]).retry, false);
  assert.equal(decide({ ...run, conclusion: "cancelled" }, [ours, cancelled]).retry, false, "siblings cancelled by a real failure (fail-fast)");
  assert.equal(decide(run, [ours, lost], { 2: ["The runner has received a shutdown signal."] }).retry, true, "a lost runner next to a real failure: retried");
});

// The step that writes the comment, its script run as it is on a folder of
// pictures (#2081).
test("PR screenshots: a picture a scene does not have is not called failed", () => {
  assert.deepEqual(withoutPicture("database-group-totals"), ["phone-light", "phone-dark"], "a scene only for the desktop");
  assert.deepEqual(withoutPicture("home"), []);
  assert.deepEqual(withoutPicture("a", [{ id: "a", themes: ["dark"] }]), ["desktop-light", "phone-light"]);
  const only = SCENES.find((s) => s.devices?.length === 1 && s.devices[0] === "desktop" && s.covers?.length)!;
  const chosen = scenesFor(SCENES.filter((s) => s.id === only.id).flatMap((s) => s.covers!));
  for (const id of chosen.scenes) assert.deepEqual(chosen.without[id] ?? [], withoutPicture(id));

  const source = readFileSync(".github/workflows/pr-screenshots.yml", "utf8");
  const script = source.slice(source.indexOf("<<'JS'\n") + 7, source.indexOf("\n          JS\n")).replace(/^ {10}/gm, "");
  const dir = mkdtempSync(join(tmpdir(), "flowplan-pr-comment-"));
  const comment = (meta: object, files: string[]) => {
    const shots = mkdtempSync(join(dir, "shots-"));
    for (const f of files) writeFileSync(join(shots, f), "");
    writeFileSync(join(shots, "screenshots.json"), JSON.stringify(meta));
    return execFileSync(process.execPath, ["-", shots], { input: script, encoding: "utf8", env: { ...process.env, PR: "1", SHA: "abcdef0123", RUN_URL: "https://example.org/run", GITHUB_REPOSITORY: "o/r" } });
  };
  // The cells of a scene's row: a picture, or what is written instead.
  const cells = (text: string, scene: string) => {
    const lines = text.slice(text.indexOf(`<code>${scene}</code>`)).split("\n");
    return lines[4].split("|").slice(1, -1).map((c) => (c.includes("<img") ? "picture" : c.trim()));
  };
  const meta = { scenes: ["totals", "home", "night"], files: {}, dropped: [], without: { totals: ["phone-light", "phone-dark"], night: ["desktop-light", "phone-light"] } };
  const text = comment(meta, ["totals--desktop-light.png", "home--desktop-light.png", "home--desktop-dark.png", "home--phone-dark.png", "night--desktop-dark.png", "night--phone-dark.png"]);
  assert.deepEqual(cells(text, "totals"), ["picture", "failed", "no phone picture of this scene", "no phone picture of this scene"]);
  assert.deepEqual(cells(text, "home"), ["picture", "picture", "failed", "picture"]);
  assert.deepEqual(cells(text, "night"), ["no light picture of this scene", "picture", "no light picture of this scene", "picture"]);
  // A run from before the list existed, or one that is not what it should be.
  assert.deepEqual(cells(comment({}, ["home--desktop-light.png"]), "home"), ["picture", "failed", "failed", "failed"]);
  assert.deepEqual(cells(comment({ without: { home: "phone-light" } }, ["home--desktop-light.png"]), "home"), ["picture", "failed", "failed", "failed"]);
});

// The step of pr-screenshots.yml that puts the pictures on their branch, run
// as it is against a local repository. Several pull requests run it at once.
test("PR screenshots: pictures of several pull requests at once are all kept", async () => {
  const source = readFileSync(".github/workflows/pr-screenshots.yml", "utf8");
  const step = source.slice(source.indexOf("- name: Images onto the branch pr-screenshots"), source.indexOf("- name: Comment\n"));
  const script = step.slice(step.indexOf("run: |\n") + 7).replace(/^ {10}/gm, "");
  const dir = mkdtempSync(join(tmpdir(), "flowplan-pr-screenshots-"));
  const origin = join(dir, "origin.git");
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  git("init", "-q", "--bare", origin);
  // gh says which pull requests are open; slow, so that all start from the same state.
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin", "gh"), '#!/bin/sh\nsleep 0.5\ncase "$2" in */pulls/9) echo closed ;; *) echo open ;; esac\n');
  chmodSync(join(dir, "bin", "gh"), 0o755);
  const run = async (pr: number, sha: string) => {
    const temp = join(dir, `${pr}-${sha}`);
    mkdirSync(join(temp, "shots"), { recursive: true });
    writeFileSync(join(temp, "shots", "home--desktop-light.png"), `${pr} ${sha}`);
    writeFileSync(join(temp, "shots", "other.txt"), "not a picture");
    await promisify(execFile)("bash", ["-e", "-c", script], {
      env: {
        ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}`, RUNNER_TEMP: temp, GITHUB_OUTPUT: join(temp, "output"), GITHUB_REPOSITORY: "o/r", GH_TOKEN: "t", PR: String(pr), SHA: sha,
        GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.${origin}.insteadOf`, GIT_CONFIG_VALUE_0: "https://x-access-token:t@github.com/o/r.git",
      },
    });
    assert.equal(readFileSync(join(temp, "output"), "utf8"), "count=1\n");
  };
  await run(9, "aaa");
  await run(1, "aaa");
  await Promise.all([run(1, "bbb"), run(2, "aaa"), run(3, "aaa")]);
  const files = git("-C", origin, "ls-tree", "-r", "--name-only", "pr-screenshots").split("\n");
  assert.deepEqual(files, ["1/bbb/home--desktop-light.png", "2/aaa/home--desktop-light.png", "3/aaa/home--desktop-light.png"], "the newest commit of each open one, the closed one gone");
  assert.equal(git("-C", origin, "rev-list", "--count", "pr-screenshots"), "1", "no history of old pictures");
});
