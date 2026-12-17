// Three-way merge of a conflicted JSON file (rewrites.json, modules.json,
// redirects.json, upstream-tests.json) from the index stages :1: :2: :3:.
// Objects merge key by key, arrays entry by entry (an entry removed on one
// side goes, an entry added on either side stays). A value both sides changed
// keeps ours and is listed: resolve those by hand.
//
//   node .claude/skills/sync-upstream/json-merge3.mjs <file>
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const file = process.argv[2];
if (!file) {
  console.error("usage: node .claude/skills/sync-upstream/json-merge3.mjs <conflicted json file>");
  process.exit(2);
}
const stage = (n) => JSON.parse(execFileSync("git", ["show", `:${n}:${file}`], { maxBuffer: 1 << 30, encoding: "utf8" }));
const [base, ours, theirs] = [1, 2, 3].map(stage);
const key = (value) => JSON.stringify(value);
const bothChanged = [];

function counts(list) {
  const result = new Map();
  for (const entry of list) result.set(key(entry), (result.get(key(entry)) ?? 0) + 1);
  return result;
}

function mergeLists(baseList, ourList, theirList) {
  const baseCounts = counts(baseList);
  const theirCounts = counts(theirList);
  const ourCounts = counts(ourList);
  const removedByThem = new Map();
  for (const [k, n] of baseCounts) {
    const gone = n - (theirCounts.get(k) ?? 0);
    if (gone > 0) removedByThem.set(k, gone);
  }
  const merged = [];
  for (const entry of ourList) {
    const left = removedByThem.get(key(entry)) ?? 0;
    if (left > 0) removedByThem.set(key(entry), left - 1);
    else merged.push(entry);
  }
  const addedByThem = new Map();
  for (const [k, n] of theirCounts) {
    const inBase = baseCounts.get(k) ?? 0;
    const addedByUs = Math.max(0, (ourCounts.get(k) ?? 0) - inBase);
    const extra = n - inBase - addedByUs;
    if (extra > 0) addedByThem.set(k, extra);
  }
  for (const entry of theirList) {
    const left = addedByThem.get(key(entry)) ?? 0;
    if (left > 0) {
      merged.push(entry);
      addedByThem.set(key(entry), left - 1);
    }
  }
  return merged;
}

function merge(baseValue, ourValue, theirValue, path) {
  if (key(ourValue) === key(theirValue)) return ourValue;
  if (key(baseValue) === key(ourValue)) return theirValue;
  if (key(baseValue) === key(theirValue)) return ourValue;
  if (Array.isArray(ourValue) && Array.isArray(theirValue)) return mergeLists(Array.isArray(baseValue) ? baseValue : [], ourValue, theirValue);
  if (ourValue && theirValue && typeof ourValue === "object" && typeof theirValue === "object") {
    const result = {};
    for (const k of new Set([...Object.keys(ourValue), ...Object.keys(theirValue)])) {
      const value = merge(baseValue?.[k], ourValue[k], theirValue[k], `${path}.${k}`);
      if (value !== undefined) result[k] = value;
    }
    return result;
  }
  if (ourValue === undefined) return key(theirValue) === key(baseValue) ? undefined : theirValue;
  if (theirValue === undefined) return key(ourValue) === key(baseValue) ? undefined : ourValue;
  bothChanged.push(path);
  return ourValue;
}

writeFileSync(file, `${JSON.stringify(merge(base, ours, theirs, ""), null, 2)}\n`);
console.log(`${file}: ${bothChanged.length} value(s) changed on both sides, ours kept`);
for (const path of bothChanged) console.log(`  ${path}`);
