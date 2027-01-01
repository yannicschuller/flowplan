// The official Flowlets (official-flowlets/, packaged by
// lib/marketplace-official.ts): each passes the check of the command line
// tool, asks for no more than it uses and for no network, fits the
// properties of the official databases it is made for, comes as the same
// bytes every time, and installs with the marketplace's signature.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-official-flowlets-"));
delete process.env.FLOWPLAN_MARKETPLACE_URL;
const { owner, wid } = await import("./helpers/workflow-setup");
const { readZip, writeZip } = await import("../lib/archive");
const { readBundle } = await import("../lib/flowlet-bundle");
const { guessProperties } = await import("../lib/flowlet-fields");
const { officialPackages } = await import("../lib/marketplace-official");
const { extraFlowlets, flowletFiles, flowletPreviews } = await import("../lib/marketplace-official-extra/flowlets");
const { starterFiles } = await import("../lib/flowlet-starter");
const { templateCatalog } = await import("../lib/template-catalog");
const pkgs = await import("../lib/marketplace-package");
const { check } = await import("../sdk/flowlet-cli/src/check.mjs");

const manifestOf = (id: string) => JSON.parse(flowletFiles(id).find(([name]) => name === "flowplan-plugin.json")![1].toString("utf8"));

test("each passes `flowlet check`, without hints", () => {
  assert.deepEqual(extraFlowlets.map((x) => x.id), ["decision-matrix", "eisenhower", "retro-board", "habits", "absences", "budget", "custom-calendar"]);
  for (const { id } of extraFlowlets) {
    const dir = mkdtempSync(join(tmpdir(), "official-flowlet-"));
    for (const [name, bytes] of flowletFiles(id)) writeFileSync(join(dir, name), bytes);
    const { errors, warnings } = check(dir);
    assert.deepEqual([errors, warnings], [[], []], id);
  }
});

// The frame around a Flowlet has no padding (#2063): the shipped ones, the
// starting points of a new one and the example bring their own.
test("each keeps a distance to its frame, a new one as well", () => {
  const folder = (dir: string) => readdirSync(dir).map((name): [string, Buffer] => [name, readFileSync(join(dir, name))]);
  const bundles: [string, Iterable<[string, Buffer]>][] = [
    ...extraFlowlets.map(({ id }): [string, [string, Buffer][]] => [id, flowletFiles(id)]),
    ["starter", starterFiles("New")],
    ["template", folder("sdk/flowlet-cli/template")],
    ["example", folder("examples/flowlet-tasks")],
  ];
  for (const [id, files] of bundles) {
    const css = [...files].filter(([name]) => name.endsWith(".css")).map(([, bytes]) => bytes.toString("utf8")).join("\n");
    assert.match(css, /^body \{ padding: 12px; \}$/m, id);
  }
});

test("the fewest grants, no network, and no text drawn as HTML", () => {
  const grants = Object.fromEntries(extraFlowlets.map(({ id }) => [id, manifestOf(id).grants.sort()]));
  assert.deepEqual(grants, {
    "decision-matrix": ["snapshot"],
    eisenhower: ["records.read", "records.subscribe", "records.update"],
    "retro-board": ["snapshot", "user.self"],
    habits: [],
    absences: ["records.read", "records.subscribe"],
    budget: ["records.read", "records.subscribe"],
    "custom-calendar": ["records.create", "records.read", "records.subscribe", "records.update"],
  });
  for (const { id } of extraFlowlets)
    for (const [name, bytes] of flowletFiles(id)) {
      if (!/\.(js|html)$/.test(name)) continue;
      assert.doesNotMatch(bytes.toString("utf8"), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|\bfetch\(|https?:\/\//, `${id}/${name}`);
    }
});

test("the official databases of tasks and budgets are matched without a choice", () => {
  const cases = [
    ["eisenhower", "tasks", ["title", "priority", "due", "status"]],
    ["budget", "budget", ["title", "category", "plan", "actual"]],
  ] as const;
  for (const [id, key, wanted] of cases) {
    const template = (templateCatalog as Record<string, unknown>)[key] as { fields?: { id: string; name: string; type: string }[] };
    assert.ok(template?.fields, key);
    const source = Object.values(manifestOf(id).dataSources)[0] as Parameters<typeof guessProperties>[0];
    const found = guessProperties(source, template.fields);
    for (const property of wanted) assert.ok(found[property], `${id}: ${property}`);
  }
});

test("the same bytes every time; the version of Flowplan changes nothing", async () => {
  const pick = async (version: string) => (await officialPackages(version)).filter((p) => p.kind === "flowlet").map((p) => [p.file, createHash("sha256").update(p.bytes).digest("hex")]);
  const first = await pick("0.16.0");
  assert.equal(first.length, extraFlowlets.length);
  assert.deepEqual(await pick("0.17.3"), first);
});

test("two pictures each, small enough for the marketplace", () => {
  for (const { id } of extraFlowlets) {
    const pictures = flowletPreviews(id);
    assert.deepEqual(pictures.map(([name]) => name), ["preview/1.webp", "preview/2.webp"], id);
    for (const [name, bytes] of pictures) {
      assert.equal(bytes.subarray(8, 12).toString("latin1"), "WEBP", `${id} ${name}`);
      assert.ok(bytes.length <= 1024 * 1024, `${id} ${name}`);
    }
  }
});

test("installs once the marketplace has signed it, not before", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const der = publicKey.export({ type: "spki", format: "der" });
  process.env.FLOWPLAN_MARKETPLACE_KEYS = der.toString("base64");
  for (const p of (await officialPackages("0.16.0")).filter((x) => x.kind === "flowlet")) {
    const slug = p.file.replace(".flowplan-template", "");
    const parsed = await pkgs.readPackage(p.bytes);
    assert.equal(parsed.manifest.minVersion, slug.endsWith("custom-calendar") ? "0.18.0" : "0.16.0");
    await assert.rejects(async () => pkgs.importPackage(owner, parsed, { workspaceId: wid }), (e: { status?: number }) => e.status === 403, p.file);
    const entries = await readZip(p.bytes, { foreign: true });
    const { hash } = await readBundle(entries.get("payload/flowlet.zip")!);
    const manifest = JSON.parse(entries.get("template.json")!.toString("utf8"));
    const signature = sign(null, Buffer.from(["flowplan-flowlet/1", slug, "1", hash, "flowplan"].join("\n")), privateKey).toString("base64");
    manifest.marketplace = { id: "x", slug, version: 1, url: `https://marketplace.flowplan.org/t/${slug}`, flowlet: { hash, key: createHash("sha256").update(der).digest("hex").slice(0, 16), signature } };
    const signed = await writeZip(new Map([...entries, ["template.json", Buffer.from(JSON.stringify(manifest))]]));
    const result = await pkgs.importPackage(owner, await pkgs.readPackage(signed), { workspaceId: wid });
    assert.ok(result, p.file);
  }
});
