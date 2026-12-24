// Every official marketplace package (modules/marketplace/marketplace-official.ts, the
// files in flowplan-marketplace's seed/official) imports with the server's
// importer – the marketplace import (readPackage + importPackage) and, for
// documents and databases, the plain template import that a download
// renamed to `.flowplan-template.zip` reaches (#1097: the recipe collection
// "failed to import" from the template list).
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-official-import-"));
delete process.env.FLOWPLAN_MARKETPLACE_URL;
const { owner, wid, space, act } = await import("./helpers/workflow-setup");
const { one } = await import("../modules/platform/db");
const pkgs = await import("../modules/marketplace/marketplace-package");
const { officialPackages } = await import("../modules/marketplace/marketplace-official");
const { readBundle } = await import("../modules/flowlets/flowlet-bundle");
const { signedMessage } = await import("../modules/flowlets/flowlet-signature");
const { readZip, writeZip } = await import("../modules/import-export/archive");
const { importTemplate } = await import("../modules/templates/template-exchange");

const { version } = z.looseObject({ version: z.string() }).parse(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")));
const packages = await officialPackages(version);
const pageKinds = packages.filter((p) => p.kind === "document" || p.kind === "database");

// The marketplace signs a Flowlet when it publishes it; without that the
// server refuses it. Here with a key made for this run.
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const der = publicKey.export({ type: "spki", format: "der" });
process.env.FLOWPLAN_MARKETPLACE_KEYS = der.toString("base64");
async function published(p: (typeof packages)[number]) {
  if (p.kind !== "flowlet") return p.bytes;
  const files = await readZip(p.bytes, { foreign: true });
  const manifest = JSON.parse(files.get("template.json")!.toString("utf8"));
  const { hash } = await readBundle(files.get("payload/flowlet.zip")!);
  const slug = p.file.replace(".flowplan-template", "");
  const signature = sign(null, signedMessage({ slug, version: 1, hash, publisher: "flowplan" }), privateKey).toString("base64");
  manifest.author = { name: "Flowplan", handle: "flowplan" };
  manifest.marketplace = { id: slug, slug, version: 1, url: `https://marketplace.flowplan.org/t/${slug}`, flowlet: { hash, key: createHash("sha256").update(der).digest("hex").slice(0, 16), signature } };
  files.set("template.json", Buffer.from(JSON.stringify(manifest)));
  return await writeZip(files);
}

test("every official package imports through the marketplace import", async () => {
  assert.ok(packages.length >= 100, `${packages.length} packages`);
  assert.ok(packages.some((p) => p.file === "database-recipe-collection.flowplan-template"));
  for (const p of packages) {
    if (p.kind === "flowlet") await assert.rejects(pkgs.importPackage(owner, await pkgs.readPackage(p.bytes), { workspaceId: wid, spaceId: space }), { status: 403 }, `${p.file}: unsigned`);
    const parsed = await pkgs.readPackage(await published(p));
    const result = await pkgs.importPackage(owner, parsed, { workspaceId: wid, spaceId: space });
    assert.equal(result.kind, p.kind, p.file);
    if (p.kind === "document" || p.kind === "database") {
      assert.ok(result.templateId, p.file);
      const page = z.string().parse((await act({ action: "page.create", workspaceId: wid, spaceId: space, templateId: result.templateId })).id);
      if (p.kind === "database") assert.ok(await one("SELECT 1 FROM databases WHERE page_id=?", page), `${p.file}: a database`);
    } else if (p.kind === "whiteboard") assert.ok(result.templateId, p.file);
    else if (p.kind === "workflow") assert.ok(result.pageId, p.file);
    else if (p.kind === "flowlet") assert.ok(result.flowletId, p.file);
  }
});

test("a package that reaches the plain template import (renamed .flowplan-template.zip) is imported as a package", async () => {
  for (const p of pageKinds) {
    const imported = await importTemplate(owner, wid, p.bytes, "workspace", space);
    const row = await one<{ kind: string; name: string; space_id: string | null }>("SELECT kind,name,space_id FROM templates WHERE id=?", imported.id);
    assert.equal(row?.kind, p.kind, p.file);
    assert.equal(row?.space_id, space, p.file);
    const page = z.string().parse((await act({ action: "page.create", workspaceId: wid, spaceId: space, templateId: imported.id })).id);
    assert.ok(page, p.file);
  }
  const recipe = pageKinds.find((p) => p.file === "database-recipe-collection.flowplan-template")!;
  const mine = await importTemplate(owner, wid, recipe.bytes, "private", null);
  assert.equal((await one<{ visibility: string }>("SELECT visibility FROM templates WHERE id=?", mine.id))?.visibility, "private");
  // Other kinds are no page templates: a clear answer instead of "not a valid template".
  const board = packages.find((p) => p.kind === "whiteboard")!;
  await assert.rejects(importTemplate(owner, wid, board.bytes, "workspace", null), { message: pkgs.NOT_A_PAGE_TEMPLATE });
  // The marketplace switched off: refused like its own import.
  process.env.FLOWPLAN_MARKETPLACE_URL = "off";
  try {
    await assert.rejects(importTemplate(owner, wid, recipe.bytes, "workspace", null), { message: "Der Marketplace ist auf dieser Instanz ausgeschaltet." });
  } finally {
    delete process.env.FLOWPLAN_MARKETPLACE_URL;
  }
});
