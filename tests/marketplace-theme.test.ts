// The marketplace's package kind "theme" (docs/specs/themes.md
// "Marketplace hand-over", modules/marketplace/marketplace-package.ts): a theme is built
// from who may edit it, carries payload/theme.json without uploaded faces
// and the preview pictures, is read back with the strict check, installed
// as one's own or the workspace's theme (not applied), and the hand-over
// messages carry it like every other kind. The pictures are drawn from the
// tokens (modules/appearance/ui-theme-preview.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-marketplace-theme-"));
delete process.env.FLOWPLAN_MARKETPLACE_URL;
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command } = await import("../modules/api/api");
const { readZip, writeZip } = await import("../modules/import-export/archive");
const pkgs = await import("../modules/marketplace/marketplace-package");
const hand = await import("../modules/shared/marketplace-handover");
const check = await import("../modules/marketplace/marketplace-check");
const T = await import("../modules/appearance/ui-theme");
const P = await import("../modules/appearance/ui-theme-preview");
import { z } from "zod";
import { hasStatus } from "./helpers/rejection";
import type { Identity } from "../modules/shared/types";

async function account(name: string, isAdmin = false): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin, disabled: 0, created_at: "" };
}
const status = (code: number) => (e: Parameters<typeof hasStatus>[0]) => hasStatus(e, code);
const saved = z.object({ id: z.string() });
const creates = z.object({ name: z.string().optional(), switches: z.array(z.string()).optional() });
const meta = { titles: { en: "Calm blue", de: "Ruhiges Blau" }, summary: { de: "Ein ruhiges Theme.", en: "A calm theme." }, category: "other", tags: ["theme"], language: "multi" };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
const clone = <V>(v: V): V => JSON.parse(JSON.stringify(v));

const owner = await account("mt-owner"),
  editor = await account("mt-editor");
const wid = await createWorkspace(owner.id, "Themes");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");

test("publish: who may edit it; a built-in theme never; uploaded faces stay here", async () => {
  const own = saved.parse(await command(editor, { action: "theme.save", workspaceId: wid, scope: "user", theme: clone(T.CLEAR_THEME) }));
  await assert.rejects(() => pkgs.packageDraft(editor, { kind: "theme", workspaceId: wid, id: "clear" }), status(403));
  await assert.rejects(() => pkgs.packageDraft(owner, { kind: "theme", workspaceId: wid, id: own.id }), status(404), "someone else's own theme is not even visible");
  const team = saved.parse(await command(owner, { action: "theme.save", workspaceId: wid, scope: "workspace", theme: clone(T.ATELIER_THEME) }));
  await assert.rejects(() => pkgs.packageDraft(editor, { kind: "theme", workspaceId: wid, id: team.id }), status(403), "a workspace's theme: owners");
  const draft = await pkgs.packageDraft(editor, { kind: "theme", workspaceId: wid, id: own.id });
  assert.equal(draft.kind, "theme");
  assert.equal(draft.title, "Clear");
  assert.equal(draft.minVersion, "0.16.0");

  const built = await pkgs.buildPackage(editor, { kind: "theme", workspaceId: wid, id: own.id }, meta, [PNG, PNG, PNG, PNG]);
  const entries = await readZip(built.bytes, { foreign: true });
  const manifest = JSON.parse(entries.get("template.json")!.toString());
  assert.equal(manifest.kind, "theme");
  assert.equal(manifest.payload, "payload/theme.json");
  assert.equal(manifest.minVersion, "0.16.0");
  assert.deepEqual([...entries.keys()].sort(), ["payload/theme.json", "preview/1.png", "preview/2.png", "preview/3.png", "preview/4.png", "template.json"]);
  const payload = JSON.parse(entries.get("payload/theme.json")!.toString());
  assert.equal(payload.format, "flowplan.theme");
  assert.deepEqual(T.validateTheme(payload), T.validateTheme(clone(T.CLEAR_THEME)));

  // A workspace theme with an uploaded face: the face stays here.
  const fontId = "0f0e0d0c-0b0a-4908-8706-050403020100";
  await run("INSERT INTO workspace_fonts(id,workspace_id,name,mime,format,variable,data,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)", fontId, wid, "House", "font/woff2", "woff2", 0, Buffer.from("wOF2xxxx"), owner.id, Date.now());
  const withFont = clone(T.ATELIER_THEME);
  withFont.tokens.fonts = { ui: `custom:${fontId}` };
  const withFace = saved.parse(await command(owner, { action: "theme.save", workspaceId: wid, scope: "workspace", theme: withFont }));
  const fontDraft = await pkgs.packageDraft(owner, { kind: "theme", workspaceId: wid, id: withFace.id });
  assert.deepEqual(fontDraft.notes, [{ code: "theme-fonts", count: 1 }]);
  const fontPkg = await pkgs.readPackage((await pkgs.buildPackage(owner, { kind: "theme", workspaceId: wid, id: withFace.id }, meta)).bytes);
  assert.equal(fontPkg.payload.kind === "theme" && fontPkg.payload.theme.tokens.fonts, undefined);
  // A personal theme may not name an uploaded face at all.
  await assert.rejects(() => command(editor, { action: "theme.save", workspaceId: wid, scope: "user", theme: withFont }), status(400));
});

test("read and install: the strict check; one's own or the workspace's; never applied", async () => {
  const own = saved.parse(await command(editor, { action: "theme.save", workspaceId: wid, scope: "user", theme: clone(T.LAGOON_THEME) }));
  const built = await pkgs.buildPackage(editor, { kind: "theme", workspaceId: wid, id: own.id }, meta);
  const parsed = await pkgs.readPackage(built.bytes);
  const preview = pkgs.packagePreview(parsed);
  assert.equal(preview.kind, "theme");
  assert.equal(creates.parse(preview.creates).name, "Lagoon");
  // Without formattingToolbar: on demand is K-Note's own default.
  assert.deepEqual(creates.parse(preview.creates).switches, ["formattingToolbar", "propertyRow", "viewTools", "topbar"]);

  const before = (await one<{ n: number }>("SELECT COUNT(*) n FROM ui_themes"))!.n;
  await assert.rejects(() => pkgs.importPackage(editor, parsed, { workspaceId: wid }), status(403), "a workspace theme: owners");
  const mine = await pkgs.importPackage(editor, parsed, { workspaceId: wid, private: true });
  assert.equal(mine.kind, "theme");
  const row = await one<{ scope: string; user_id: string }>("SELECT scope,user_id FROM ui_themes WHERE id=?", mine.themeId!);
  assert.deepEqual({ ...row }, { scope: "user", user_id: editor.id });
  const team = await pkgs.importPackage(owner, parsed, { workspaceId: wid });
  assert.equal((await one<{ scope: string }>("SELECT scope FROM ui_themes WHERE id=?", team.themeId!))?.scope, "workspace");
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM ui_themes"))!.n), Number(before) + 2);
  assert.equal((await one<{ ui_theme: string | null }>("SELECT ui_theme FROM users WHERE id=?", editor.id))?.ui_theme, null, "installed, not applied");

  // The import check's dry run keeps nothing.
  const result = await check.checkPackage(editor, built.bytes, { workspaceId: wid });
  assert.equal(result.ok, true);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM ui_themes"))!.n), Number(before) + 2);

  // Packages whose theme would not pass are refused.
  const swap = async (data: string | (Omit<typeof T.LAGOON_THEME, "version"> & { css?: string })) => {
    const entries = await readZip(built.bytes, { foreign: true });
    entries.set("payload/theme.json", Buffer.from(data instanceof Object ? JSON.stringify(data) : data));
    return await writeZip(entries);
  };
  const unreadable = clone(T.LAGOON_THEME);
  unreadable.tokens.colors.dark.text = "#2a2a2a";
  await assert.rejects(async () => pkgs.readPackage(await swap(unreadable)), /nicht gut lesbar/);
  await assert.rejects(async () => pkgs.readPackage(await swap({ ...clone(T.LAGOON_THEME), css: "body{display:none}" })), /Theme ist ungültig/);
  const injected = clone(T.LAGOON_THEME);
  injected.tokens.colors.light.bg = "#fff;background:url(https://x)";
  await assert.rejects(async () => pkgs.readPackage(await swap(injected)), /Theme ist ungültig/);
  await assert.rejects(async () => pkgs.readPackage(await swap(JSON.stringify({ ...clone(T.LAGOON_THEME), description: { en: "x".repeat(17_000) } }))), /16 KB/);
});

test("the hand-over messages carry a theme like every kind", () => {
  const bytes = new Uint8Array([1, 2, 3]).buffer;
  const message = hand.parseTemplateMessage({ type: hand.TEMPLATE_MESSAGE, id: "t1", version: 2, bytes, sha256: "a".repeat(64), kind: "theme", title: "Clear" });
  assert.equal(message?.kind, "theme");
  assert.deepEqual(hand.packageMessage("Clear.flowplan-template", bytes), { type: hand.SUBMIT_PACKAGE, name: "Clear.flowplan-template", bytes });
});

test("the preview pictures: four scenes, both modes, plain shapes and escaped text", () => {
  const labels: Parameters<typeof P.themePreviewSvg>[2] = {
    light: "Hell", dark: "Dunkel", primary: "Speichern", secondary: "Abbrechen", field: "Suchen", chips: ["a", "b", "c"], menu: ["x", "y", "z"],
    dialogTitle: "<script>alert(1)</script>", dialogText: "t", cancel: "c", confirm: "o", table: ["n", "d", "s"], rows: [["1", "2", "3"]], card: "k",
    home: "h", greeting: "g", recent: "r", tasks: "t", pages: ["p1", "p2", "p3"], docTitle: "d", heading: "h", paragraph: "p", callout: "c", quote: "q", code: "x", dbTitle: "db", views: ["v1", "v2", "v3"],
  };
  assert.deepEqual([...P.PREVIEW_SCENES], ["components", "home", "document", "database"]);
  for (const scene of P.PREVIEW_SCENES) {
    const svg = P.themePreviewSvg(T.CLEAR_THEME, scene, labels);
    assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="1600" height="1000"/);
    assert.ok(svg.includes("#ffffff") && svg.includes("#202020"), `${scene}: light and dark`);
    assert.doesNotMatch(svg, /<script|<foreignObject|href=|url\(/i, scene);
  }
  assert.ok(P.themePreviewSvg(T.CLEAR_THEME, "components", labels).includes("&lt;script&gt;"));
});
