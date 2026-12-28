import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { KNOWN_FILE, causesOf, compareKnown, knownText } from "../scripts/gallery/axe-check";
import type { AxeFinding } from "../scripts/gallery/axe";
import { SCENES } from "../scripts/gallery/scenes";
import { STATES, WAYS } from "../scripts/gallery/states";

const finding = (rule: string, where: string, scene: string, impact = "serious"): AxeFinding => ({ rule, where, scene, impact, variant: "phone-dark", help: "", html: "", detail: "" });

test("axe findings: one row per cause, the worst first", () => {
  const causes = causesOf([finding("region", "div.toast", "home", "moderate"), finding("button-name", "button.x", "home"), finding("button-name", "button.x", "inbox"), finding("button-name", "button.x", "inbox")]);
  assert.deepEqual(causes.map((c) => [c.rule, c.count, c.scenes]), [["button-name", 3, ["home", "inbox"]], ["region", 1, ["home"]]]);
});

test("axe findings: a new cause counts, a gone one only when every scene was looked at", () => {
  const causes = causesOf([finding("button-name", "button.x", "home")]);
  const known = [{ rule: "region", where: "div.toast", impact: "moderate" }];
  assert.deepEqual(compareKnown(causes, known, false).gone, []);
  const { added, gone } = compareKnown(causes, known, true);
  assert.deepEqual([added.map((c) => c.where), gone.map((k) => k.where)], [["button.x"], ["div.toast"]]);
});

test("the list of known axe findings has every cause once", () => {
  const { causes } = JSON.parse(readFileSync(KNOWN_FILE, "utf8")) as { causes: { rule: string; where: string }[] };
  const keys = causes.map((c) => `${c.rule} ${c.where}`);
  assert.deepEqual(keys.filter((k, i) => keys.indexOf(k) !== i), []);
});

test("a cause that stays keeps its reason when the list is written again", () => {
  const list = [
    { rule: "region", where: "div.toast", impact: "moderate", reason: "Meant that way." },
    { rule: "button-name", where: "button.x", impact: "critical" },
  ];
  const written = JSON.parse(knownText(list)).causes as { rule: string; reason?: string }[];
  assert.deepEqual(written.map((c) => [c.rule, c.reason]), [["button-name", undefined], ["region", "Meant that way."]]);
});

// The nightly site, the visual baselines and the pull requests' screenshots
// all take their scenes from SCENES.
test("states and ways are no part of the ordinary gallery", () => {
  const extra = [...STATES.scenes, ...WAYS.scenes];
  assert.deepEqual(extra.map((s) => s.id).filter((id, i, all) => all.indexOf(id) !== i), []);
  for (const s of extra) assert.match(s.id, /^[a-z0-9-]+$/);
  assert.ok(extra.every((s) => s.group === "States" || s.group === "Ways"));
  assert.ok(SCENES.every((s) => s.group !== "States" && s.group !== "Ways"));
});
