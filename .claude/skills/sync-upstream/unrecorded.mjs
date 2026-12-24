// What the last sync left different from upstream without a record: every
// declaration and CSS rule that upstream or the fork changed since the fork
// before the sync, whose text is not upstream's and which neither
// rewrites.json nor redirects.json names. The next port list cannot point at
// these. Generated files and tests are left out (upstream-tests.mjs has the tests).
//
//   node .claude/skills/sync-upstream/unrecorded.mjs [<fork before the sync>]
//
// Default: the first parent of the last merge with an Upstream-Reviewed trailer.
// Compares the working tree with the branch upstream-moved (the moved tip).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { parseFiles } from "./port-list.mjs";
import { cssRewritesOf, cssRulesOf } from "./css-rules.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });
const lines = (text) => text.split("\n").filter(Boolean);
const record = (name) => JSON.parse(fs.readFileSync(new URL(name, import.meta.url), "utf8"));
const { rewrites } = record("./rewrites.json");
const { redirects } = record("./redirects.json");
const GENERATED = /^(sdk\/|src\/routeTree|modules\/[^/]+\/db-schema\/)|\.gen\.ts$/;
// Next.js reads these exports of a route; the fork's routes have none.
const ROUTE_CONFIG = new Set(["runtime", "dynamic", "maxDuration", "revalidate"]);

// The files of a revision in one git process: path → text ("" where missing).
function textsAt(rev, files) {
  const out = execFileSync("git", ["cat-file", "--batch"], { input: files.map((file) => `${rev}:${file}\n`).join(""), maxBuffer: 1 << 30 });
  const texts = new Map();
  let at = 0;
  for (const file of files) {
    const end = out.indexOf(10, at);
    const head = out.toString("utf8", at, end);
    at = end + 1;
    if (head.endsWith(" missing")) {
      texts.set(file, "");
      continue;
    }
    const size = Number(head.split(" ").at(-1));
    texts.set(file, out.toString("utf8", at, at + size));
    at += size + 1;
  }
  return texts;
}

const merge = git("log", "-1", "--format=%H", "--grep=^Upstream-Reviewed:").trim();
const before = process.argv[2] ?? `${merge}^1`;
const TIP = "upstream-moved";
const touched = new Set(lines(git("diff", "--name-only", before)));
const inTip = new Set(lines(git("ls-tree", "-r", "--name-only", TIP)));
const files = lines(git("diff", "--name-only", TIP)).filter((file) => touched.has(file) && inTip.has(file) && fs.existsSync(file) && !file.startsWith("tests/") && !GENERATED.test(file));

const recorded = new Map();
for (const { from, names } of [...rewrites, ...redirects])
  if (from) recorded.set(from, new Set([...(recorded.get(from) ?? []), ...(names ?? [])]));

const plain = (text) => text.replace(/\/\/[^\n]*/g, " ").replace(/\s+/g, " ").trim();
const textOf = (text, { ranges }) => plain(ranges.map(([from, to]) => text.split("\n").slice(from - 1, to).join("\n")).join("\n"));
const found = [];

// `itemsOf`: file → its items ({ key, ranges, names? }) for a map of texts.
function compare(list, itemsOf, isRecorded) {
  const now = new Map(list.map((file) => [file, fs.readFileSync(file, "utf8")]));
  const [theirs, ours, theirsBefore, oursBefore] = [textsAt(TIP, list), now, textsAt(`${TIP}~1`, list), textsAt(before, list)].map((texts) => ({ texts, items: itemsOf(texts) }));
  const keyed = ({ texts, items }, file) => new Map(items.get(file).map((item) => [item.key, textOf(texts.get(file), item)]));
  for (const file of list) {
    const [tip, fork, oldTip, oldFork] = [theirs, ours, theirsBefore, oursBefore].map((side) => keyed(side, file));
    for (const item of theirs.items.get(file)) {
      const { key } = item;
      if (fork.get(key) === tip.get(key)) continue;
      if (tip.get(key) === oldTip.get(key) && fork.get(key) === oldFork.get(key)) continue;
      for (const name of item.names ?? [key]) if (!isRecorded(file, name, item)) found.push(`${file} ¦ ${fork.has(key) ? "differs" : "absent"} ¦ ${name}`);
    }
  }
}

compare(
  files.filter((file) => /\.(ts|tsx|mjs)$/.test(file)),
  (texts) => parseFiles([...texts].map(([file, text]) => ({ id: file, file, text }))),
  (file, name) => recorded.get(file)?.has(name) || recorded.get(file)?.has("*") || (ROUTE_CONFIG.has(name) && file.startsWith("app/")),
);
compare(
  files.filter((file) => file.endsWith(".css")),
  (texts) => new Map([...texts].map(([file, text]) => [file, cssRulesOf(text)])),
  (file, _name, rule) => cssRewritesOf(rewrites, file, rule).length > 0,
);

for (const line of found) console.log(line);
console.log(`unrecorded: ${found.length} in ${new Set(found.map((line) => line.split(" ¦ ")[0])).size} files`);
