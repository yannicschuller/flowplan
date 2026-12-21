// "Ecken" (#1374, modules/shared/corners-pref.ts, modules/appearance/user-corners.ts): sharp, medium
// or round, saved per person on the server, validated and delivered with
// the bootstrap; mirrored as data-corners on <html>, which scales the radius
// tokens of app/globals.css.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Window } from "happy-dom";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-corners-pref-"));
const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["window", "document", "navigator", "HTMLElement", "Element"]) {
  if (!(key in g)) g[key] = key === "window" ? win : (win as unknown as Record<string, unknown>)[key];
}
after(async () => {
  await win.happyDOM.close();
});
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const pref = { ...(await import("../modules/shared/corners-pref")), ...(await import("../modules/ui/corners-pref-client")) };
const { commandActions } = await import("../modules/api/openapi");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const rejects = async (fn: () => Promise<unknown>) =>
  await assert.rejects(fn, (e: unknown) => (e as { status?: number }).status === 400 || (e as Error).name === "ZodError");

test("medium by default; unknown values read as the default; no attribute for the default", () => {
  assert.equal(pref.DEFAULT_CORNERS, "medium");
  for (const value of [null, undefined, "", "square", 0, false, "SHARP"]) assert.equal(pref.cornersOf(value), "medium", String(value));
  assert.equal(pref.cornersOf("sharp"), "sharp");
  assert.equal(pref.cornersOf("round"), "round");
  assert.equal(pref.cornersAttribute("medium"), undefined);
  assert.equal(pref.cornersAttribute("bogus"), undefined);
  assert.equal(pref.cornersAttribute("sharp"), "sharp");
  assert.equal(pref.cornersAttribute("round"), "round");
});

test("the browser's copy sets data-corners on <html>", () => {
  const root = document.documentElement;
  assert.equal(pref.cornersPref(), "medium");
  assert.equal(root.dataset.corners, undefined);
  pref.setCornersLocal("sharp");
  assert.equal(root.dataset.corners, "sharp");
  assert.equal(pref.cornersPref(), "sharp");
  pref.setCornersLocal("round");
  assert.equal(root.dataset.corners, "round");
  pref.setCornersLocal(undefined);
  assert.equal(pref.cornersPref(), "medium", "a bootstrap without the field means the default");
  assert.equal(root.dataset.corners, undefined);
});

test("each person saves the choice; it comes with the bootstrap and is validated", async () => {
  const anna = await account("corners-anna"),
    ben = await account("corners-ben");
  const wid = await createWorkspace(anna.id, "Ecken");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  assert.equal((await bootstrap(anna, wid)).corners, "medium", "never chosen: the default");
  assert.deepEqual(await command(anna, { action: "profile.corners", corners: "sharp" }), { corners: "sharp" });
  assert.equal((await bootstrap(anna, wid)).corners, "sharp");
  assert.equal((await bootstrap(ben, wid)).corners, "medium", "only for that person");
  for (const bad of ["square", "", null, true, 0, undefined, { value: "round" }, "Round"])
    await rejects(() => command(anna, { action: "profile.corners", corners: bad }));
  assert.equal((await bootstrap(anna, wid)).corners, "sharp", "a rejected value changes nothing");
  await command(anna, { action: "profile.corners", corners: "medium" });
  assert.equal((await one<{ corners: string | null }>("SELECT corners FROM users WHERE id=?", anna.id))?.corners, null, "the default is stored as NULL");
  await run("UPDATE users SET corners=? WHERE id=?", "bogus", ben.id);
  assert.equal((await bootstrap(ben, wid)).corners, "medium", "a value written elsewhere reads as the default");
});

test("the command is documented in the API", () => {
  const doc = commandActions.find((a) => a.action === "profile.corners");
  assert.ok(doc, "profile.corners in modules/api/openapi.ts");
  assert.equal(doc!.input.safeParse({ action: "profile.corners", corners: "round" }).success, true);
  assert.equal(doc!.input.safeParse({ action: "profile.corners", corners: "oval" }).success, false);
});

test("the stylesheet scales every radius token in each mode and keeps --radius-full", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const block = (mode: string) => {
    const m = new RegExp(`\\[data-corners="${mode}"\\] \\{([^}]*)\\}`).exec(css);
    assert.ok(m, mode);
    return Object.fromEntries([...m![1].matchAll(/--(radius-[a-z]+): (\d+)px;/g)].map((x) => [x[1], Number(x[2])]));
  };
  const sharp = block("sharp"),
    round = block("round");
  // K-Note's control corner (--radius-control) follows the setting too.
  for (const mode of [sharp, round]) assert.deepEqual(Object.keys(mode).sort(), ["radius-control", "radius-lg", "radius-md", "radius-sm", "radius-xs"]);
  for (const value of Object.values(sharp)) assert.ok(value <= 2, "sharp stays at 0–2 px");
  const medium = { "radius-xs": 4, "radius-sm": 6, "radius-md": 8, "radius-lg": 12, "radius-control": 7 };
  for (const [name, value] of Object.entries(medium)) assert.ok(round[name] > value, `round is rounder than medium: ${name}`);
});
