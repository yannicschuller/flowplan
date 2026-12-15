// Fork paths of .claude/skills/sync-upstream/move.mjs: targetOf, a modules.json entry
// for one file inside a FOLDERS folder winning over the folder rule, and
// renames.json (a whole upstream file the fork renamed) – as a unit and in a
// real run of the tool on a scratch repository.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { compareWarnings, plannedTreeProblems, renameProblems, renamesOf, targetOf } from "../.claude/skills/sync-upstream/move.mjs";
import { forkPathOf } from "../.claude/skills/sync-upstream/port-list.mjs";

const MOVE = path.resolve(".claude/skills/sync-upstream/move.mjs");

test("top-level files go to the named module, components into ui/", () => {
  assert.equal(targetOf("lib/keymap.ts", "ui"), "modules/ui/keymap.ts");
  assert.equal(targetOf("components/chat-view.tsx", "chat"), "modules/chat/ui/chat-view.tsx");
  assert.equal(targetOf("app/chat.css", "chat"), "modules/chat/ui/chat.css");
});

test("a file in a folder follows the folder rule, its folder name kept or dropped", () => {
  assert.equal(targetOf("lib/restarts/history.ts", "platform"), "modules/platform/restarts/history.ts");
  assert.equal(targetOf("lib/calls/a.ts", "calls"), "modules/calls/a.ts");
  assert.equal(targetOf("components/home/format.ts", "home"), "modules/home/ui/format.ts");
  assert.throws(() => targetOf("lib/brand-new/x.ts", "x"), /no folder rule for lib\/brand-new/);
});

test("an override changes only the module segment of a folder file", () => {
  assert.equal(targetOf("lib/restarts/history.ts", "admin"), "modules/admin/restarts/history.ts");
  assert.equal(targetOf("lib/cluster/system.ts", "admin"), "modules/admin/cluster/system.ts");
  assert.equal(targetOf("lib/workers/job-worker.ts", "api"), "modules/api/workers/job-worker.ts");
  assert.equal(targetOf("components/home/format.ts", "ui"), "modules/ui/ui/format.ts");
});

test("an override keeps the nested path below the folder", () => {
  assert.equal(targetOf("lib/importers/notion/parse.ts", "admin"), "modules/admin/importers/notion/parse.ts");
  assert.equal(targetOf("lib/ai/tools/search.ts", "chat"), "modules/chat/tools/search.ts");
  assert.equal(targetOf("components/home/cards/today.tsx", "ui"), "modules/ui/ui/cards/today.tsx");
});

test("the port list maps an overridden folder file the same way, its siblings by the folder rule", () => {
  const assigned = { "lib/restarts/history.ts": "admin" };
  assert.deepEqual(forkPathOf("lib/restarts/history.ts", assigned), { path: "modules/admin/restarts/history.ts" });
  assert.deepEqual(forkPathOf("lib/restarts/tracker.ts", assigned), { path: "modules/platform/restarts/tracker.ts" });
});

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
function scratchRepo(files: Record<string, string>, map: Record<string, string>) {
  const dir = mkdtempSync(path.join(tmpdir(), "move-target-"));
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.join(dir, path.dirname(f)), { recursive: true });
    writeFileSync(path.join(dir, f), text);
  }
  writeFileSync(path.join(dir, "map.json"), JSON.stringify(map));
  git(dir, "init", "-q");
  git(dir, "add", "-A");
  return dir;
}
const run = (dir: string) =>
  execFileSync("node", [MOVE, "--repo", dir, "--map", path.join(dir, "map.json"), "--all"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

test("move.mjs moves an overridden folder file to its module and re-points its importers", () => {
  const dir = scratchRepo(
    {
      "lib/restarts/history.ts": 'import { track } from "./tracker";\nexport const history = () => track();\n',
      "lib/restarts/tracker.ts": "export const track = () => 1;\n",
      "lib/ops.ts": 'import { history } from "./restarts/history";\nexport const ops = history;\n',
    },
    { "lib/ops.ts": "admin", "lib/restarts/history.ts": "admin" },
  );
  try {
    run(dir);
    assert.ok(existsSync(path.join(dir, "modules/admin/restarts/history.ts")));
    assert.ok(existsSync(path.join(dir, "modules/platform/restarts/tracker.ts")));
    assert.ok(!existsSync(path.join(dir, "lib")));
    // Same module: relative; across modules: "@/…".
    assert.match(readFileSync(path.join(dir, "modules/admin/ops.ts"), "utf8"), /from "\.\/restarts\/history"/);
    assert.match(readFileSync(path.join(dir, "modules/admin/restarts/history.ts"), "utf8"), /from "@\/modules\/platform\/restarts\/tracker"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an override that lands on another file's path is a collision and moves nothing", () => {
  const dir = scratchRepo(
    {
      "lib/restarts/history.ts": "export const a = 1;\n",
      "modules/admin/restarts/history.ts": "export const b = 2;\n",
    },
    { "lib/restarts/history.ts": "admin" },
  );
  try {
    assert.throws(() => run(dir), (e: { stderr?: string }) => /collision: lib\/restarts\/history\.ts → modules\/admin\/restarts\/history\.ts \(already exists\)/.test(e.stderr ?? ""));
    assert.ok(existsSync(path.join(dir, "lib/restarts/history.ts")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("nested files of an overridden folder, a same-module entry and plain Node importers", () => {
  const dir = scratchRepo(
    {
      "lib/importers/notion/parse.ts": 'import { read } from "../read";\nexport const parse = () => read();\n',
      "lib/importers/read.ts": "export const read = () => 1;\n",
      "lib/restarts/history.ts": "export const history = () => 1;\n",
      "lib/restarts/tracker.ts": "export const track = () => 1;\n",
      "lib/restarts/report.mjs": 'import { history } from "./history.ts";\nexport const report = history;\n',
      "scripts/restarts.mjs": 'import { parse } from "../lib/importers/notion/parse.ts";\nimport { report } from "../lib/restarts/report.mjs";\n',
    },
    // tracker.ts names its folder's own module: no override, no collision.
    { "lib/importers/notion/parse.ts": "admin", "lib/restarts/history.ts": "admin", "lib/restarts/tracker.ts": "platform" },
  );
  try {
    const out = run(dir);
    assert.doesNotMatch(out, /tracker\.ts → follows its folder/);
    assert.ok(existsSync(path.join(dir, "modules/admin/importers/notion/parse.ts")));
    assert.ok(existsSync(path.join(dir, "modules/import-export/importers/read.ts")));
    assert.ok(existsSync(path.join(dir, "modules/platform/restarts/tracker.ts")));
    assert.match(readFileSync(path.join(dir, "modules/admin/importers/notion/parse.ts"), "utf8"), /from "@\/modules\/import-export\/importers\/read"/);
    // Plain Node importers keep relative specifiers, across modules too.
    assert.match(readFileSync(path.join(dir, "modules/platform/restarts/report.mjs"), "utf8"), /from "\.\.\/\.\.\/admin\/restarts\/history\.ts"/);
    const script = readFileSync(path.join(dir, "scripts/restarts.mjs"), "utf8");
    assert.match(script, /from "\.\.\/modules\/admin\/importers\/notion\/parse\.ts"/);
    assert.match(script, /from "\.\.\/modules\/platform\/restarts\/report\.mjs"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const WORKERS = {
  "lib/workers/job-worker.ts": "export const job = 1;\n",
  "lib/workers/pdf-worker.mjs": 'import "./pdf-core.mjs";\n',
  "lib/workers/pdf-core.mjs": "export const core = 1;\n",
  "lib/pdf-text.ts":
    'import { join } from "node:path";\n// The worker (lib/workers/pdf-worker.mjs) sits in lib/workers.\nexport const workerDir = () => join(process.cwd(), "lib", "workers");\nexport const script = () => join(workerDir(), "pdf-worker.mjs");\n',
  "next.config.ts": 'export default { includes: ["./lib/workers/*.mjs"] };\n',
  "docs/workers.md": "The PDF worker is plain `.mjs` in `lib/workers/`, matched by lib/workers/*.mjs.\n",
};

test("folder paths and globs of a folder with an overridden file follow the files they name", () => {
  const dir = scratchRepo(WORKERS, { "lib/pdf-text.ts": "platform", "lib/workers/job-worker.ts": "api" });
  try {
    run(dir);
    assert.ok(existsSync(path.join(dir, "modules/api/workers/job-worker.ts")));
    assert.ok(existsSync(path.join(dir, "modules/platform/workers/pdf-worker.mjs")));
    const pdf = readFileSync(path.join(dir, "modules/platform/pdf-text.ts"), "utf8");
    assert.match(pdf, /join\(process\.cwd\(\), "modules", "platform", "workers"\)/);
    assert.match(pdf, /\(modules\/platform\/workers\/pdf-worker\.mjs\) sits in modules\/platform\/workers\./);
    assert.match(readFileSync(path.join(dir, "next.config.ts"), "utf8"), /"\.\/modules\/platform\/workers\/\*\.mjs"/);
    // A glob at the end of a sentence: the full stop is not part of its suffix.
    assert.match(readFileSync(path.join(dir, "docs/workers.md"), "utf8"), /`modules\/platform\/workers\/`, matched by modules\/platform\/workers\/\*\.mjs\.$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const [name, extra] of [
  ["a folder path naming files in two places", { "lib/both.ts": 'export const d = ["lib", "workers"];\nexport const f = ["job-worker.ts", "pdf-core.mjs"];\n' }],
  ["a glob over files in two places", { "lib/both.ts": 'export const g = "lib/workers/*";\n' }],
] as const)
  test(`${name} fails and moves nothing`, () => {
    const dir = scratchRepo({ ...WORKERS, ...extra }, { "lib/pdf-text.ts": "platform", "lib/both.ts": "platform", "lib/workers/job-worker.ts": "api" });
    try {
      assert.throws(() => run(dir), (e: { stderr?: string }) => /more than one place/.test(e.stderr ?? ""));
      assert.ok(existsSync(path.join(dir, "lib/workers/pdf-worker.mjs")));
      assert.ok(!existsSync(path.join(dir, "modules")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

test("in prose a split folder follows its folder rule and a split glob stays, both reported", () => {
  const doc = "`lib/workers/` holds job-worker.ts and pdf-core.mjs; see lib/workers/* for all.\n";
  const dir = scratchRepo({ ...WORKERS, "docs/split.md": doc }, { "lib/pdf-text.ts": "platform", "lib/workers/job-worker.ts": "api" });
  try {
    const out = run(dir);
    assert.match(out, /warning: docs\/split\.md: the folder lib\/workers → modules\/platform\/workers \(its folder rule\)/);
    assert.match(out, /warning: docs\/split\.md: the glob lib\/workers\/\* left as is/);
    assert.equal(readFileSync(path.join(dir, "docs/split.md"), "utf8"), doc.replace("`lib/workers/`", "`modules/platform/workers/`"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a split folder named in a comment of a code file follows its folder rule, with a note", () => {
  // The comment names files in two places; as prose that is a note, not an error.
  const notes = "// Workers (lib/workers): job-worker.ts and pdf-core.mjs.\nexport const n = 1;\n";
  const dir = scratchRepo({ ...WORKERS, "lib/notes.ts": notes }, { "lib/pdf-text.ts": "platform", "lib/notes.ts": "platform", "lib/workers/job-worker.ts": "api" });
  try {
    const out = run(dir);
    assert.match(out, /warning: lib\/notes\.ts: the folder lib\/workers → modules\/platform\/workers \(its folder rule\)/);
    assert.match(readFileSync(path.join(dir, "modules/platform/notes.ts"), "utf8"), /^\/\/ Workers \(modules\/platform\/workers\): /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a folder path in code is placed by the file names of its code, not of its comments", () => {
  // Before: the comment's job-worker.ts sent the folder to modules/api/workers.
  const runner = 'import { join } from "node:path";\n// job-worker.ts moved away.\nexport const d = join("lib", "workers");\n';
  const dir = scratchRepo({ ...WORKERS, "lib/runner.ts": runner }, { "lib/pdf-text.ts": "platform", "lib/runner.ts": "platform", "lib/workers/job-worker.ts": "api" });
  try {
    run(dir);
    assert.match(readFileSync(path.join(dir, "modules/platform/runner.ts"), "utf8"), /join\("modules", "platform", "workers"\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("// in a string or a regular expression is code: names after it still count", () => {
  const both = 'export const u = "http://host/job-worker.ts";\nexport const r = /https?:\\/\\//;\nexport const d = ["lib", "workers"];\nexport const p = "pdf-core.mjs";\n';
  const dir = scratchRepo({ ...WORKERS, "lib/both.ts": both }, { "lib/pdf-text.ts": "platform", "lib/both.ts": "platform", "lib/workers/job-worker.ts": "api" });
  try {
    assert.throws(() => run(dir), (e: { stderr?: string }) => /lib\/both\.ts mentions the folder lib\/workers, whose files it names go to more than one place/.test(e.stderr ?? ""));
    assert.ok(!existsSync(path.join(dir, "modules")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a dry run with a path the tool cannot place exits non-zero", () => {
  const dir = scratchRepo({ ...WORKERS, "lib/both.ts": 'export const g = "lib/workers/*";\n' }, { "lib/pdf-text.ts": "platform", "lib/both.ts": "platform", "lib/workers/job-worker.ts": "api" });
  try {
    assert.throws(
      () => execFileSync("node", [MOVE, "--repo", dir, "--map", path.join(dir, "map.json"), "--all", "--dry-run"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }),
      (e: { status?: number; stderr?: string }) => e.status === 1 && /more than one place/.test(e.stderr ?? ""),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a recursive glob is matched as a whole against the tracked files", () => {
  const nested = { ...WORKERS, "lib/workers/pdf/deep.mjs": "export const deep = 1;\n", "next.config.ts": 'export default { includes: ["./lib/workers/**/*.mjs", "./lib/workers/{pdf-core,pdf-worker}.mjs"] };\n' };
  const dir = scratchRepo(nested, { "lib/pdf-text.ts": "platform", "lib/workers/job-worker.ts": "api" });
  try {
    run(dir);
    assert.match(readFileSync(path.join(dir, "next.config.ts"), "utf8"), /\["\.\/modules\/platform\/workers\/\*\*\/\*\.mjs", "\.\/modules\/platform\/workers\/\{pdf-core,pdf-worker\}\.mjs"\]/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a glob the tool cannot evaluate in code fails and moves nothing", () => {
  // Built, so that move.mjs --catch-up on this repository does not stop at it.
  const dir = scratchRepo({ ...WORKERS, "lib/both.ts": `export const g = "lib/${"workers"}/*.[jt]s";\n` }, { "lib/pdf-text.ts": "platform", "lib/both.ts": "platform", "lib/workers/job-worker.ts": "api" });
  try {
    assert.throws(() => run(dir), (e: { stderr?: string }) => /cannot evaluate the glob/.test(e.stderr ?? ""));
    assert.ok(!existsSync(path.join(dir, "modules")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a regular file where a destination folder must go stops the move before the first rename", () => {
  const dir = scratchRepo({ "lib/a.ts": "export const a = 1;\n", "lib/b.ts": "export const b = 1;\n" }, { "lib/a.ts": "x", "lib/b.ts": "y" });
  mkdirSync(path.join(dir, "modules"), { recursive: true });
  writeFileSync(path.join(dir, "modules/y"), "untracked\n");
  try {
    assert.throws(() => run(dir), (e: { stderr?: string }) => /modules\/y is not a folder/.test(e.stderr ?? ""));
    assert.ok(existsSync(path.join(dir, "lib/a.ts")));
    assert.ok(!existsSync(path.join(dir, "modules/x")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a dangling symlink at a destination stops the move and stays", () => {
  const dir = scratchRepo({ "lib/a.ts": "export const a = 1;\n", "lib/b.ts": "export const b = 1;\n" }, { "lib/a.ts": "x", "lib/b.ts": "x" });
  mkdirSync(path.join(dir, "modules/x"), { recursive: true });
  symlinkSync("nowhere.ts", path.join(dir, "modules/x/b.ts"));
  try {
    assert.throws(() => run(dir), (e: { stderr?: string }) => /modules\/x\/b\.ts already exists/.test(e.stderr ?? ""));
    assert.ok(existsSync(path.join(dir, "lib/a.ts")));
    assert.equal(readlinkSync(path.join(dir, "modules/x/b.ts")), "nowhere.ts");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Paths built from L, so that move.mjs --catch-up on this repository does not read them as mentions.
const L = "lib";
const SPLIT = { "lib/pdf-text.ts": "platform", "lib/both.ts": "platform", "lib/workers/job-worker.ts": "api" };
const fails = (files: Record<string, string>, map: Record<string, string>, error: RegExp, kept: string) => {
  const dir = scratchRepo(files, map);
  try {
    assert.throws(() => run(dir), (e: { stderr?: string }) => error.test(e.stderr ?? ""));
    assert.ok(existsSync(path.join(dir, kept)));
    assert.ok(!existsSync(path.join(dir, "modules")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("two destinations that differ only by case stop the move before the first rename", () => {
  fails({ "lib/X.ts": "export const a = 1;\n", "lib/ai/x.ts": "export const b = 1;\n" }, { "lib/X.ts": "ai" }, /modules\/ai\/X\.ts \+ modules\/ai\/x\.ts differ only by case/, "lib/X.ts");
});

test("a destination that is a folder of another destination stops the move before the first rename", () => {
  fails({ "lib/x": "data\n", "lib/ai/x/z.ts": "export const z = 1;\n" }, { "lib/x": "ai" }, /modules\/ai\/x is a file and a folder of modules\/ai\/x\/z\.ts/, "lib/ai/x/z.ts");
});

test("a rewritten glob that does not match the destinations of its files stops the move", () => {
  const config = `export default { includes: ["./${L}/c*/*.ts"] };\n`;
  fails({ "lib/calls/foo.ts": "export const foo = 1;\n", "next.config.ts": config }, { "lib/calls/foo.ts": "api" }, /the glob \.\/lib\/c\*\/\*\.ts cannot be rewritten to match the destinations of its files/, "lib/calls/foo.ts");
});

test("a pattern with only ? or {a,b} is a glob and follows the files it names", () => {
  const config = `export default { includes: ["./${L}/workers/job-worke?.ts", "./${L}/workers/{job-worker,gone}.ts"] };\n`;
  const dir = scratchRepo({ ...WORKERS, "next.config.ts": config }, { "lib/pdf-text.ts": "platform", "lib/workers/job-worker.ts": "api" });
  try {
    run(dir);
    assert.match(readFileSync(path.join(dir, "next.config.ts"), "utf8"), /\["\.\/modules\/api\/workers\/job-worke\?\.ts", "\.\/modules\/api\/workers\/\{job-worker,gone\}\.ts"\]/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a glob that goes on with an escaped character is rejected as one the tool cannot evaluate", () => {
  const both = `export const g = "${L}/workers/*\\\\.mjs";\n`;
  fails({ ...WORKERS, "lib/both.ts": both }, SPLIT, /the glob lib\/workers\/\*\\\\… goes on with a pattern the tool cannot evaluate/, "lib/workers/pdf-worker.mjs");
});

test("a glob the tool cannot evaluate in a JSON config fails and moves nothing", () => {
  const tsconfig = `{ "include": ["${L}/workers/*.[jt]s"] }\n`;
  fails({ ...WORKERS, "tsconfig.json": tsconfig }, { "lib/pdf-text.ts": "platform", "lib/workers/job-worker.ts": "api" }, /tsconfig\.json: .*cannot evaluate the glob/, "lib/workers/pdf-worker.mjs");
});

test("a glob over a whole upstream root is left as is, with one warning that says what to check", () => {
  const config = `export default { x: ["./${L}/**/*.{ts,tsx}", "./${L}/**/*.{ts,tsx}"] };\n`;
  const dir = scratchRepo({ ...WORKERS, "next.config.ts": config }, { "lib/pdf-text.ts": "platform", "lib/workers/job-worker.ts": "api" });
  try {
    const out = run(dir);
    assert.equal(out.match(/warning: next\.config\.ts: the glob \.\/lib\/\*\*\/\*\.\{ts,tsx\} names files that go to more than one place, left as is: check the fork's own line in next\.config\.ts/g)?.length, 1);
    assert.equal(readFileSync(path.join(dir, "next.config.ts"), "utf8"), config);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a glob whose files partly move and partly stay is left as is, with a warning", () => {
  // Before: ./app/*.css silently stayed, and lost app/chat.css.
  const A = "app";
  const check = `export const sheets = "./${A}/*.css";\n`;
  const dir = scratchRepo(
    { "app/chat.css": ".chat {}\n", "app/globals.css": "body {}\n", "lib/chat.ts": "export const chat = 1;\n", "tests/css.test.ts": check },
    { "app/chat.css": "chat", "lib/chat.ts": "chat" },
  );
  try {
    const out = run(dir);
    assert.match(out, /warning: tests\/css\.test\.ts: the glob \.\/app\/\*\.css names files that move \(app\/chat\.css → modules\/chat\/ui\/chat\.css\) and files that stay, left as is: check it in tests\/css\.test\.ts/);
    assert.equal(readFileSync(path.join(dir, "tests/css.test.ts"), "utf8"), check);
    assert.ok(existsSync(path.join(dir, "modules/chat/ui/chat.css")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a glob ending in ? is a glob and follows the file it names", () => {
  // Before: the trailing ? was cut off and the plain pass sent the path to the folder rule (modules/platform/workers).
  const config = `export default { includes: ["./${L}/workers/job-worker.t?"] };\n`;
  const dir = scratchRepo({ ...WORKERS, "next.config.ts": config }, { "lib/pdf-text.ts": "platform", "lib/workers/job-worker.ts": "api" });
  try {
    run(dir);
    assert.match(readFileSync(path.join(dir, "next.config.ts"), "utf8"), /\["\.\/modules\/api\/workers\/job-worker\.t\?"\]/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a pattern that starts with a character class is rejected as one the tool cannot evaluate", () => {
  // Before: lib/workers/[jp]*.ts was not seen as a pattern and its folder was rewritten by the plain pass.
  const both = `export const g = "${L}/workers/[jp]*.ts";\n`;
  fails({ ...WORKERS, "lib/both.ts": both }, SPLIT, /lib\/both\.ts: the glob lib\/workers\/\[… goes on with a pattern the tool cannot evaluate/, "lib/workers/pdf-worker.mjs");
});

test("a path that stays and differs only by case from a destination's folder is a planned-tree problem", () => {
  // modules/ai/X stays, modules/ai/x/z.ts is planned: one cannot be a file and the other's folder on macOS.
  assert.deepEqual(plannedTreeProblems(["modules/ai/X"], ["modules/ai/x/z.ts"]), ["modules/ai/X is a file and a folder of modules/ai/x/z.ts"]);
  assert.deepEqual(plannedTreeProblems(["modules/ai/x"], ["modules/ai/x/z.ts"]), ["modules/ai/x is a file and a folder of modules/ai/x/z.ts"]);
  assert.deepEqual(plannedTreeProblems(["modules/ai/X.ts"], ["modules/ai/x.ts"]), ["modules/ai/X.ts + modules/ai/x.ts differ only by case"]);
  assert.deepEqual(plannedTreeProblems(["modules/ai/y/a.ts", "README.md"], ["modules/ai/x/z.ts", "modules/ai/y/b.ts"]), []);
});

test("sync-upstream reports the mover's warnings: tip-only in full, shared ones as a count", () => {
  const base = "map: 1\n  warning: a.md: old\n  warning: b.md: gone at the tip\n  note: x\n";
  const tip = "map: 2\n  warning: a.md: old\n  warning: c.ts: new at the tip\n  warning: c.ts: new at the tip\n";
  assert.deepEqual(compareWarnings(base, tip), [
    "1 move.mjs warning(s) on both the base and the tip (not new, not repeated)",
    "1 move.mjs warning(s) only on the base (gone at the tip)",
    "warning (tip only): c.ts: new at the tip",
  ]);
  assert.deepEqual(compareWarnings("", ""), []);
});

for (const [name, file, text] of [
  ["a regular expression after if (…)", "lib/both.ts", `let x: unknown; const ready = 1; if (ready) /[//]/.test("a") && (x = [["${L}", "workers"], "job-worker.ts"]);\nexport { x };\n`],
  ["JSX text with //", "lib/both.tsx", `export const V = () => <p>see a // b</p>; export const d = [["${L}", "workers"], "job-worker.ts"];\n`],
] as const)
  test(`code after ${name} is code: the names in it place a split folder`, () => {
    const dir = scratchRepo({ ...WORKERS, [file]: text }, { "lib/pdf-text.ts": "platform", [file]: "platform", "lib/workers/job-worker.ts": "api" });
    try {
      run(dir);
      assert.match(readFileSync(path.join(dir, file.replace("lib/", "modules/platform/")), "utf8"), /\["modules", "api", "workers"\]/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

test("a file path in a comment is still rewritten per file", () => {
  const notes = `// see ${L}/workers/job-worker.ts and ${L}/workers/pdf-core.mjs\nexport const n = 1;\n`;
  const dir = scratchRepo({ ...WORKERS, "lib/notes.ts": notes }, { "lib/pdf-text.ts": "platform", "lib/notes.ts": "platform", "lib/workers/job-worker.ts": "api" });
  try {
    run(dir);
    assert.match(readFileSync(path.join(dir, "modules/platform/notes.ts"), "utf8"), /^\/\/ see modules\/api\/workers\/job-worker\.ts and modules\/platform\/workers\/pdf-core\.mjs$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an untracked file at a destination stops the move before the first rename", () => {
  const dir = scratchRepo({ "lib/a.ts": "export const a = 1;\n", "lib/b.ts": "export const b = 1;\n" }, { "lib/a.ts": "x", "lib/b.ts": "x" });
  mkdirSync(path.join(dir, "modules/x"), { recursive: true });
  writeFileSync(path.join(dir, "modules/x/b.ts"), "untracked\n");
  try {
    assert.throws(() => run(dir), (e: { stderr?: string }) => /modules\/x\/b\.ts/.test(e.stderr ?? ""));
    assert.ok(existsSync(path.join(dir, "lib/a.ts")));
    assert.ok(!existsSync(path.join(dir, "modules/x/a.ts")));
    assert.equal(readFileSync(path.join(dir, "modules/x/b.ts"), "utf8"), "untracked\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// renames.json: a whole upstream file the fork renamed (anti-slop/test-file-names: tests/pexels-mock.ts → tests/pexels.test-utils.ts).
const RENAMES = { renames: [{ from: "tests/pexels-mock.ts", to: "tests/pexels.test-utils.ts", note: "anti-slop/test-file-names" }] };
const PEXELS = {
  "lib/image.ts": "export const image = 1;\n",
  "tests/pexels-mock.ts": 'import { image } from "../lib/image";\nexport const pexelsMock = () => image;\n',
  // An upstream test of the new image provider: its import, its comment and a path string name the old path.
  "tests/image-library-providers.test.ts":
    '// The providers are local mocks (tests/pexels-mock.ts), never the network.\nimport { pexelsMock } from "./pexels-mock";\nimport { readFileSync } from "node:fs";\nexport const src = readFileSync("tests/pexels-mock.ts", "utf8");\nexport const lazy = () => import("./pexels-mock.ts");\nexport const other = "tests/pexels-mock-extra.ts";\nexport const m = pexelsMock;\n',
  "tests/helpers/deep.ts": 'export { pexelsMock } from "../pexels-mock";\n',
};
const renamedRepo = (files: Record<string, string>, renames: typeof RENAMES = RENAMES) => {
  const dir = scratchRepo(files, { "lib/image.ts": "media" });
  writeFileSync(path.join(dir, "renames.json"), JSON.stringify(renames));
  return dir;
};

test("a renamed upstream file moves to its fork path, and upstream's imports and path mentions of the old path follow", () => {
  const dir = renamedRepo(PEXELS);
  try {
    const out = run(dir);
    assert.match(out, /\(1 renamed by renames\.json\)/);
    assert.match(out, /self-check \(after the move\): 0 unresolved/);
    assert.ok(!existsSync(path.join(dir, "tests/pexels-mock.ts")));
    assert.match(readFileSync(path.join(dir, "tests/pexels.test-utils.ts"), "utf8"), /from "\.\.\/modules\/media\/image"/);
    assert.equal(
      readFileSync(path.join(dir, "tests/image-library-providers.test.ts"), "utf8"),
      '// The providers are local mocks (tests/pexels.test-utils.ts), never the network.\nimport { pexelsMock } from "./pexels.test-utils";\nimport { readFileSync } from "node:fs";\nexport const src = readFileSync("tests/pexels.test-utils.ts", "utf8");\nexport const lazy = () => import("./pexels.test-utils.ts");\nexport const other = "tests/pexels-mock-extra.ts";\nexport const m = pexelsMock;\n',
    );
    assert.match(readFileSync(path.join(dir, "tests/helpers/deep.ts"), "utf8"), /from "\.\.\/pexels\.test-utils"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a regex of the old path follows the rename; a vendored file with the same relative name stays", () => {
  const dir = renamedRepo({
    ...PEXELS,
    "tests/select.test.ts": 'export const only = /^tests\\/pexels-mock\\.ts$/;\nexport const stem = /tests\\/pexels-mock$/;\n',
    "vendor/pkg/index.ts": 'import { v } from "./tests/pexels-mock";\nexport const x = v;\n',
    "vendor/pkg/tests/pexels-mock.ts": "export const v = 1;\n",
  });
  try {
    run(dir);
    assert.equal(
      readFileSync(path.join(dir, "tests/select.test.ts"), "utf8"),
      'export const only = /^tests\\/pexels\\.test-utils\\.ts$/;\nexport const stem = /tests\\/pexels\\.test-utils$/;\n',
    );
    assert.equal(readFileSync(path.join(dir, "vendor/pkg/index.ts"), "utf8"), 'import { v } from "./tests/pexels-mock";\nexport const x = v;\n');
    assert.ok(existsSync(path.join(dir, "vendor/pkg/tests/pexels-mock.ts")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a rename that would merge two keys of a JSON object stops the move", () => {
  const json = `${JSON.stringify({ "tests/pexels-mock.ts": 1, "tests/pexels.test-utils.ts": 2 }, null, 2)}\n`;
  fails({ ...PEXELS, "tests/paths.json": json, "renames.json": JSON.stringify(RENAMES) }, { "lib/image.ts": "media" }, /tests\/paths\.json: the rename turns two keys into one \(tests\/pexels-mock\.ts\)/, "tests/pexels-mock.ts");
});

test("an upstream edit to a renamed file merges into the fork's renamed file", () => {
  // The sync's three-way merge: the merge base and the upstream tip moved with the same renames, the fork renamed and edited the file.
  const v1 = 'export const pexelsMock = () => 1;\n\nexport const photo = (id: number) => id;\n';
  const dir = renamedRepo({ "lib/image.ts": "export const image = 1;\n", "tests/pexels-mock.ts": v1, "tests/a.test.ts": 'import { photo } from "./pexels-mock";\nexport const p = photo;\n' });
  try {
    git(dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "upstream base");
    const upstreamBase = git(dir, "rev-parse", "HEAD").trim();
    // Upstream's tip: a new line in the helper and a new test importing the old path.
    writeFileSync(path.join(dir, "tests/pexels-mock.ts"), v1.replace("=> id;", "=> id * 2;"));
    writeFileSync(path.join(dir, "tests/b.test.ts"), 'import { pexelsMock } from "./pexels-mock";\nexport const b = pexelsMock;\n');
    git(dir, "add", "tests"); // renames.json stays untracked, as in the scratch folder of moved-tree.mjs
    git(dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "upstream tip");
    const upstreamTip = git(dir, "rev-parse", "HEAD").trim();
    const movedAt = (rev: string, branch: string) => {
      git(dir, "checkout", "-q", "-B", branch, rev);
      run(dir);
      git(dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", `moved ${branch}`);
      return git(dir, "rev-parse", "HEAD").trim();
    };
    const movedBase = movedAt(upstreamBase, "moved-base");
    const movedTip = movedAt(upstreamTip, "moved-tip");
    // The fork: the moved base, its own edit of the renamed file.
    git(dir, "checkout", "-q", "-B", "fork", movedBase);
    writeFileSync(path.join(dir, "tests/pexels.test-utils.ts"), readFileSync(path.join(dir, "tests/pexels.test-utils.ts"), "utf8").replace("=> 1;", "=> 2;"));
    git(dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "fork edit");
    const tree = git(dir, "merge-tree", "--write-tree", `--merge-base=${movedBase}`, "fork", movedTip).trim().split("\n")[0];
    assert.equal(git(dir, "show", `${tree}:tests/pexels.test-utils.ts`), "export const pexelsMock = () => 2;\n\nexport const photo = (id: number) => id * 2;\n");
    assert.match(git(dir, "show", `${tree}:tests/b.test.ts`), /from "\.\/pexels\.test-utils"/);
    assert.throws(() => git(dir, "show", `${tree}:tests/pexels-mock.ts`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a rename onto a path that exists is a collision and moves nothing", () => {
  fails(
    { ...PEXELS, "tests/pexels.test-utils.ts": "export const x = 1;\n", "renames.json": JSON.stringify(RENAMES) },
    { "lib/image.ts": "media" },
    /collision: tests\/pexels-mock\.ts → tests\/pexels\.test-utils\.ts \(already exists\)/,
    "tests/pexels-mock.ts",
  );
});

test("a renames record that renames twice, chains, lands in upstream's layout or names nothing stops the move", () => {
  const record = (...renames: { from: string; to: string; note?: string }[]) => JSON.stringify({ renames: renames.map((r) => ({ note: "why", ...r })) });
  for (const [renames, error] of [
    [record({ from: "tests/pexels-mock.ts", to: "tests/a.test-utils.ts" }, { from: "tests/pexels-mock.ts", to: "tests/b.test-utils.ts" }), /tests\/pexels-mock\.ts is renamed twice/],
    [record({ from: "tests/pexels-mock.ts", to: "tests/helpers/deep.ts" }, { from: "tests/helpers/deep.ts", to: "tests/deep.test-utils.ts" }), /tests\/pexels-mock\.ts → tests\/helpers\/deep\.ts is itself renamed/],
    [record({ from: "tests/pexels-mock.ts", to: "lib/pexels.ts" }), /lands in upstream's layout/],
    [record({ from: "tests/pexels-mock.ts", to: "/tmp/photo.ts" }), /must be repository-relative paths/],
    [record({ from: "tests/pexels-mock.ts", to: "tests/../photo.ts" }), /must be repository-relative paths/],
    [record({ from: "tests/gone-mock.ts", to: "tests/gone.test-utils.ts" }), /renames\.json names tests\/gone-mock\.ts, which is neither tracked nor already renamed/],
    [record({ from: "tests/pexels-mock.ts", to: "tests/pexels.test-utils.ts", note: " " }), /every entry needs from, to and a note/],
  ] as const)
    fails({ ...PEXELS, "renames.json": renames }, { "lib/image.ts": "media" }, error, "tests/pexels-mock.ts");
});

test("renameProblems and renamesOf read the record", () => {
  assert.deepEqual(renameProblems(RENAMES), []);
  assert.deepEqual([...renamesOf(RENAMES)], [["tests/pexels-mock.ts", "tests/pexels.test-utils.ts"]]);
  assert.deepEqual(renameProblems({ renames: [{ from: "a", to: "b", note: "x" }, { from: "c", to: "b", note: "x" }] }), ["renames.json: a + c → b"]);
});
