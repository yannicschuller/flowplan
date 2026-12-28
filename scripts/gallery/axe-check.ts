// Sums up what axe-core found over the gallery's scenes (npm run gallery --
// --axe <file>) – one row per cause: rule and place in the interface, not
// per scene – and compares it with the known ones (axe-known.json).
//
//   node --import tsx scripts/gallery/axe-check.ts axe-1.json axe-2.json …
//
// The list may only shrink: a cause that is not on it fails; when the files
// hold every scene, so does a listed one that is gone (take it out with
// --shrink). --init writes the list anew – only for a new axe version.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AxeFinding } from "./axe";

export type Cause = { rule: string; impact: string; where: string; help: string; count: number; scenes: string[]; variants: string[]; html: string; details: string[] };
// `reason`: why a cause stays (a false finding, or meant that way) – the others
// are still to be fixed.
export type Known = { rule: string; where: string; impact: string; reason?: string };
export const KNOWN_FILE = join(import.meta.dirname, "axe-known.json");

const IMPACT = ["critical", "serious", "moderate", "minor"];
const keyOf = (c: { rule: string; where: string }) => `${c.rule} ${c.where}`;

export function causesOf(findings: AxeFinding[]): Cause[] {
  const causes = new Map<string, Cause>();
  for (const f of findings) {
    const cause = causes.get(keyOf(f)) ?? { rule: f.rule, impact: f.impact, where: f.where, help: f.help, count: 0, scenes: [], variants: [], html: f.html, details: [] };
    causes.set(keyOf(f), cause);
    cause.count++;
    if (!cause.scenes.includes(f.scene)) cause.scenes.push(f.scene);
    if (!cause.variants.includes(f.variant)) cause.variants.push(f.variant);
    if (cause.details.length < 4 && f.detail && !cause.details.includes(f.detail)) cause.details.push(f.detail);
  }
  return [...causes.values()].sort((a, b) => IMPACT.indexOf(a.impact) - IMPACT.indexOf(b.impact) || b.scenes.length - a.scenes.length || keyOf(a).localeCompare(keyOf(b)));
}

// `complete`: every scene was looked at, so a known cause not found is gone.
export function compareKnown(causes: Cause[], known: Known[], complete: boolean) {
  const listed = new Set(known.map(keyOf));
  const found = new Set(causes.map(keyOf));
  return { added: causes.filter((c) => !listed.has(keyOf(c))), gone: complete ? known.filter((k) => !found.has(keyOf(k))) : [] };
}

export const knownText = (list: Known[]) =>
  `{\n  "//": "What axe-core finds over the gallery's scenes and is not fixed (scripts/gallery/axe-check.ts); a reason says why one stays. It may only shrink.",\n  "causes": [\n${list
    .map((k) => `    ${JSON.stringify({ rule: k.rule, impact: k.impact, where: k.where, reason: k.reason })}`)
    .sort()
    .join(",\n")}\n  ]\n}\n`;

function main(args: string[]) {
  const files = args.filter((a) => !a.startsWith("--"));
  if (!files.length) throw new Error("Which files? (npm run gallery -- --axe <file>)");
  const parts = files.map((f) => JSON.parse(readFileSync(f, "utf8")) as { complete: boolean; failed: string[]; findings: AxeFinding[] });
  const causes = causesOf(parts.flatMap((p) => p.findings));
  const failed = parts.flatMap((p) => p.failed);
  // With a failed scene or a missing shard nobody knows whether a cause is gone.
  const complete = !args.includes("--partial") && parts.every((p) => p.complete) && !failed.length;
  const known: Known[] = existsSync(KNOWN_FILE) ? JSON.parse(readFileSync(KNOWN_FILE, "utf8")).causes : [];
  const { added, gone } = compareKnown(causes, known, complete);
  const row = (c: Cause) => `| ${c.rule} | ${c.impact} | \`${c.where}\` | ${c.scenes.length}: ${c.scenes.slice(0, 3).join(", ")} | ${c.variants.join(", ")} | ${c.details[0]?.replaceAll("|", "\\|") ?? ""} |`;
  const head = "| Rule | Impact | Where | Scenes | Variants | Detail |\n| --- | --- | --- | --- | --- | --- |";
  console.log(`### axe-core over the gallery\n\n${causes.length} causes, ${added.length} new, ${gone.length} gone${complete ? "" : " (not every scene was looked at)"}.`);
  if (added.length) console.log(`\nNew:\n\n${head}\n${added.map(row).join("\n")}`);
  if (gone.length) console.log(`\nGone – take them out of scripts/gallery/axe-known.json (--shrink):\n\n${gone.map((k) => `- ${k.rule} \`${k.where}\``).join("\n")}`);
  if (failed.length) console.log(`\nScenes that failed:\n\n${failed.map((f) => `- ${f}`).join("\n")}`);
  if (args.includes("--json")) writeFileSync("axe-causes.json", JSON.stringify(causes, null, 1));
  if (args.includes("--init")) writeFileSync(KNOWN_FILE, knownText(causes.map((c) => ({ ...c, reason: known.find((k) => keyOf(k) === keyOf(c))?.reason }))));
  else if (args.includes("--shrink")) writeFileSync(KNOWN_FILE, knownText(known.filter((k) => !gone.includes(k))));
  else if (added.length || gone.length) process.exitCode = 1;
}

if (process.argv[1]?.endsWith("axe-check.ts")) main(process.argv.slice(2));
