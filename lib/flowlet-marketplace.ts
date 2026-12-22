// Flowlets from the Marketplace (#1318, docs/specs/flowlets.md
// "Marketplace", lib/marketplace-package.ts kind "flowlet"): what a package
// of one's own Flowlet carries, what an import would do, and the install.
//
// Installing trusts the signature only (lib/flowlet-signature.ts), checked
// here against the files as this server reads and hashes them. Beyond it:
// - An update keeps to the package it came from: the same address there
//   from the same publisher, and only a higher version number. The highest
//   number a Flowlet ever had is kept (plugins.marketplace), so an older
//   signed version is refused even after its successor was deleted here.
// - An update only adds a version. A person activates it, and one that asks
//   for more waits for a new approval (lib/flowlets.ts consentState).
// - Installing needs what uploading needs: Flowlets and the building block
//   switched on, an owner or "Flowlets erstellen", for an update whoever
//   manages that Flowlet; the network list and the block stay as they are.
// - A package an administrator blocked is blocked in every workspace of the
//   instance and cannot be installed again, also after removing it.
import { z } from "zod";
import { all, audit, id, lockFor, one, run, transaction } from "./db";
import { HttpError } from "./auth";
import { writeZip } from "./archive";
import { readUpload, writeUpload } from "./storage";
import { requireModuleIn } from "./workspace-modules";
import { marketplaceConfig } from "./marketplace-config";
import { readBundle, type Bundle } from "./flowlet-bundle";
import { isNetworkGrant, networkOrigin, widerGrants } from "./flowlet-manifest";
import { SIGNATURE_PROBLEMS, flowletOrigin, verifyFlowlet, type FlowletOrigin } from "./flowlet-signature";
import {
  MAX_FLOWLET_VERSIONS,
  canCreateFlowlets,
  flowletsOn,
  networkAllowList,
  requireCreator,
  requireFlowletRow,
  requireFlowlets,
  requireManager,
  storageKey,
  versionOf,
} from "./flowlets";
import type { Identity } from "./types";

type Installed = { id: string; active_version: string | null; created_by: string | null; marketplace: string | null };
type SignedManifest = Parameters<typeof verifyFlowlet>[0];

// ---- Publishing ----

// The active version of a Flowlet, for whoever manages it – not one that
// came from the Marketplace itself (it is somebody else's work). The ZIP is
// written anew from the version's files, so nothing else travels along.
export async function flowletForPackage(user: Identity, workspaceId: string, pluginId: unknown) {
  const row = await requireFlowletRow(pluginId);
  if (row.workspace_id !== workspaceId) throw new HttpError(404, "Flowlet nicht gefunden.");
  await requireManager(user, row);
  const version = await versionOf(row.id, row.active_version);
  if (!version) throw new HttpError(404, "Flowlet nicht gefunden.");
  if (version.source === "marketplace") throw new HttpError(409, "Dieses Flowlet kommt selbst aus dem Marketplace.");
  const stored = await readUpload(storageKey(version.hash));
  if (!stored) throw new HttpError(404, "Flowlet nicht gefunden.");
  const bundle = await readBundle(stored);
  return { name: bundle.manifest.name, files: bundle.files.size, zip: await writeZip(bundle.files) };
}

// ---- Blocked packages ----

const BLOCKED_KEY = "flowletBlockedPackages";
async function blockedPackages(): Promise<string[]> {
  const row = await one<{ value: string }>("SELECT value FROM instance_settings WHERE key=?", BLOCKED_KEY);
  return row ? z.array(z.string()).parse(JSON.parse(row.value)) : [];
}
// An administrator blocks or unblocks a Flowlet (lib/flowlets.ts
// blockFlowlet): one from the Marketplace everywhere at once.
export async function blockPackageOf(pluginId: string, blocked: boolean) {
  await transaction(async () => {
    await lockFor(BLOCKED_KEY);
    const origin = flowletOrigin((await one<{ marketplace: string | null }>("SELECT marketplace FROM plugins WHERE id=?", pluginId))?.marketplace);
    if (!origin) return;
    const list = new Set(await blockedPackages());
    if (blocked) list.add(origin.slug);
    else list.delete(origin.slug);
    await run("INSERT INTO instance_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", BLOCKED_KEY, JSON.stringify([...list].sort()));
    for (const other of await all<{ id: string; marketplace: string | null }>("SELECT id,marketplace FROM plugins WHERE kind='bundle' AND marketplace IS NOT NULL"))
      if (flowletOrigin(other.marketplace)?.slug === origin.slug) await run("UPDATE plugins SET blocked=? WHERE id=?", blocked ? 1 : 0, other.id);
  });
}

// ---- Installing ----

export type InstallState = "new" | "update" | "current" | "older" | "other-publisher" | "blocked";
const REFUSALS: Partial<Record<InstallState, string>> = {
  current: "Diese Version ist in diesem Arbeitsbereich schon installiert.",
  older: "In diesem Arbeitsbereich ist schon eine neuere Version dieses Flowlets installiert.",
  "other-publisher": "Das installierte Flowlet stammt von jemand anderem. Es wird nicht ersetzt.",
  blocked: "Dieses Flowlet ist von der Administration gesperrt.",
};
async function installedPackage(workspaceId: string, slug: string) {
  const rows = await all<Installed>("SELECT id,active_version,created_by,marketplace FROM plugins WHERE workspace_id=? AND kind='bundle' AND marketplace IS NOT NULL ORDER BY created_at", workspaceId);
  return rows.find((row) => flowletOrigin(row.marketplace)?.slug === slug) ?? null;
}
async function installState(signed: FlowletOrigin, installed: Installed | null): Promise<InstallState> {
  if ((await blockedPackages()).includes(signed.slug)) return "blocked";
  if (!installed) return "new";
  const before = flowletOrigin(installed.marketplace)!;
  if (before.publisher !== signed.publisher) return "other-publisher";
  return signed.version > before.version ? "update" : signed.version === before.version ? "current" : "older";
}

export async function installFlowlet(user: Identity, workspaceId: string, manifest: SignedManifest, zip: Buffer) {
  await requireFlowlets();
  await requireModuleIn("marketplace", workspaceId);
  await requireCreator(user, workspaceId);
  const bundle = await readBundle(zip);
  const check = verifyFlowlet(manifest, bundle.hash);
  if (!check.ok) throw new HttpError(403, SIGNATURE_PROBLEMS[check.problem]);
  const { signed, stored } = check;
  const refuse = (state: InstallState) => {
    if (REFUSALS[state]) throw new HttpError(state === "blocked" ? 403 : 409, REFUSALS[state]);
  };
  refuse(await installState(signed, await installedPackage(workspaceId, signed.slug)));
  // Only what was signed is kept: the files, not the ZIP around them.
  await writeUpload(storageKey(bundle.hash), await writeZip(bundle.files));
  return await transaction(async () => {
    await lockFor(BLOCKED_KEY);
    await lockFor(`plugins:${workspaceId}`);
    await requireCreator(user, workspaceId);
    const installed = await installedPackage(workspaceId, signed.slug);
    refuse(await installState(signed, installed));
    const now = Date.now();
    const origin = JSON.stringify({ slug: signed.slug, version: signed.version, publisher: signed.publisher } satisfies FlowletOrigin);
    const pluginId = installed?.id ?? id();
    if (installed) {
      await requireManager(user, await requireFlowletRow(installed.id));
      const known = !!(await versionOf(pluginId, bundle.hash));
      if (!known && (await one<{ n: number }>("SELECT count(*) n FROM plugin_versions WHERE plugin_id=?", pluginId))!.n >= MAX_FLOWLET_VERSIONS)
        throw new HttpError(409, "Höchstens 50 Versionen je Flowlet.");
      await run("UPDATE plugins SET marketplace=?,updated_at=? WHERE id=?", origin, now, pluginId);
    } else {
      if (((await one<{ n: number }>("SELECT count(*) n FROM plugins WHERE workspace_id=?", workspaceId))?.n || 0) >= 50)
        throw new HttpError(409, "Höchstens 50 Block-Erweiterungen je Arbeitsbereich.");
      await run(
        "INSERT INTO plugins(id,workspace_id,url,origin,manifest,permissions,settings,enabled,public,created_by,created_at,updated_at,kind,active_version,marketplace) VALUES(?,?,?,?,?,?,?,1,0,?,?,?,'bundle',?,?)",
        pluginId,
        workspaceId,
        `flowlet:${pluginId}`,
        "",
        JSON.stringify(bundle.manifest),
        "[]",
        "{}",
        user.id,
        now,
        now,
        bundle.hash,
        origin,
      );
    }
    // The same files again (uploaded by hand, or published anew unchanged):
    // the version stays and now carries this signature.
    await run(
      "INSERT INTO plugin_versions(plugin_id,hash,manifest,files,size,created_by,created_at,source,signature) VALUES(?,?,?,?,?,?,?,'marketplace',?) ON CONFLICT(plugin_id,hash) DO UPDATE SET source=excluded.source,signature=excluded.signature,draft_by=NULL",
      pluginId,
      bundle.hash,
      JSON.stringify(bundle.manifest),
      JSON.stringify([...bundle.files.entries()].map(([path, bytes]) => ({ path, size: bytes.length }))),
      bundle.size,
      user.id,
      now,
      JSON.stringify(stored),
    );
    await audit(user.id, "flowlet.install", pluginId, `${signed.slug} ${signed.version} ${signed.publisher} ${bundle.hash}`);
    return { flowletId: pluginId, hash: bundle.hash, updated: !!installed, active: !installed || installed.active_version === bundle.hash };
  }, user);
}

// ---- The import dialog ----

// What installing would do, per workspace the person belongs to: a new
// Flowlet or an update, what an update asks for beyond what is approved,
// and whether they may.
export async function flowletPreview(user: Identity, manifest: SignedManifest, bundle: Bundle) {
  const check = verifyFlowlet(manifest, bundle.hash);
  const allow = await networkAllowList();
  const on = await flowletsOn();
  const grants = bundle.manifest.grants;
  const workspaces: Record<string, { state: InstallState; installed: string | null; wider: string[]; may: boolean }> = {};
  const memberships = await all<{ workspace_id: string }>("SELECT workspace_id FROM members WHERE user_id=? AND role IN ('owner','editor') ORDER BY workspace_id LIMIT 200", user.id);
  for (const { workspace_id: wid } of check.ok ? memberships : []) {
    const installed = await installedPackage(wid, check.ok ? check.signed.slug : "");
    let may = on && (await canCreateFlowlets(user, wid));
    if (may)
      may = await (async () => {
        await requireModuleIn("marketplace", wid);
        if (installed) await requireManager(user, await requireFlowletRow(installed.id));
      })().then(
        () => true,
        () => false,
      );
    const before = installed ? await one<{ grants: string }>("SELECT grants FROM plugin_consents WHERE plugin_id=? ORDER BY approved_at DESC LIMIT 1", installed.id) : null;
    const version = installed ? await versionOf(installed.id, installed.active_version) : null;
    workspaces[wid] = {
      state: await installState((check as { signed: FlowletOrigin }).signed, installed),
      installed: version ? z.object({ version: z.string() }).catch({ version: "" }).parse(JSON.parse(version.manifest)).version : null,
      wider: before ? widerGrants(grants, z.array(z.string()).catch([]).parse(JSON.parse(before.grants))) : [],
      may,
    };
  }
  return {
    version: bundle.manifest.version,
    blocks: bundle.manifest.blocks.map((b) => ({ label: b.label, icon: b.icon || "" })),
    files: bundle.files.size,
    size: bundle.size,
    grants: grants.map((grant) => ({ grant, blocked: isNetworkGrant(grant) && !(allow.on && allow.origins.map((o) => o.toLowerCase()).includes(networkOrigin(grant).toLowerCase())) })),
    publisher: check.ok ? check.signed.publisher : null,
    problem: check.ok ? (on ? null : "Flowlets sind auf dieser Instanz ausgeschaltet.") : SIGNATURE_PROBLEMS[check.problem],
    // Its page there, from the signed address – not the one the file names.
    url: check.ok ? await marketplaceConfig().then((c) => (c ? `${c.origin}/t/${check.signed.slug}` : null)) : null,
    workspaces,
  };
}
