// Flowlets (#1318): block extensions whose code Flowplan hosts. A Flowlet
// is a row of `plugins` with kind 'bundle' (lib/plugins.ts lists, switches
// and deletes it like any block extension); each uploaded ZIP is an
// immutable version in plugin_versions, named by its SHA-256
// (lib/flowlet-bundle.ts), and one of them is active.
//
// Security model (docs/specs/flowlets.md):
// - The files are served under /ext/<flowlet>/<version>/… (app/ext) with a
//   policy of their own: `sandbox allow-scripts` (an opaque origin – no
//   cookies, storage or DOM of the app, even when opened directly), scripts,
//   styles, pictures and fonts only from that version's path and the SDK's,
//   requests only to approved network origins the administrators allow, no
//   forms, framed only by the app. The frame itself is
//   <iframe sandbox="allow-scripts"> (components/flowlet-block.ts), never
//   allow-same-origin. FLOWPLAN_EXTENSION_ORIGIN serves them from an origin
//   of their own as well.
// - Whoever inserts a Flowlet approves the grants its version asks for
//   (plugin_consents, per version). A later version that asks for nothing
//   more is approved by the earlier approval; one that asks for more waits
//   for a new one and does not load until then.
// - Records are read and written with the reader's own rights: their
//   readable records and properties (visibleRows, visibleFields), writes
//   through the row.update and row.create commands with all of their
//   checks. A Flowlet never deletes; it reaches only the databases bound in
//   the block and only the properties mapped there.
// - Uploading needs the workspace's owners or the group permission
//   "Flowlets erstellen" (flowlets.create).
import { z } from "zod";
import { bodyLength } from "./body-length";
import { rmSync } from "node:fs";
import { all, audit, id, lockFor, one, run, transaction } from "./db";
import { HttpError } from "./auth";
import { isGuest, requireMember, requirePage } from "./permissions";
import { requireModuleIn } from "./workspace-modules";
import { moduleOff, requireModule } from "./instance-modules";
import { instanceSettings } from "./instance-settings";
import { visibleRows } from "./row-access";
import { visibleFields } from "./field-access";
import { requireUnlocked } from "./journal-extras";
import { requirePlaintext } from "./e2ee-server";
import { filterGroupSchema, matchesFilterGroup } from "./database-filters";
import { queryDatabaseRows } from "./database-query";
import { personalFiltersSchema, withPersonalFilters } from "./personal-filters";
import { cellText } from "./cell-text";
import { personIds } from "./person-values";
import { patchBase } from "./row-patch";
import { readUpload, unpublishUpload, uploadPath, writeUpload } from "./storage";
import { appOrigin } from "./public-pages";
import { appAliasOrigins } from "./branding-hosts";
import { BUNDLE_LIMITS, bundleType, readBundle } from "./flowlet-bundle";
import { flowletPolicy } from "./flowlet-rules";
import { flowletOrigin } from "./flowlet-signature";
import { FLOWLET_SDK_CSS, FLOWLET_SDK_JS } from "./flowlet-sdk";
import { columnTint, type OptionColor } from "./option-colors";
import { isTagField } from "./page-properties";
import { tagColors } from "./my-task-properties";
import {
  COMPATIBLE_FIELDS,
  DEFAULT_PAGE_ROWS,
  FLOWLET_SDK_VERSION,
  MAX_QUERY_OFFSET,
  OPTIONAL_GRANTS,
  WRITABLE_FIELDS,
  approvedGrants,
  bindingSchema,
  blockSources,
  blockSurfaces,
  flowletManifestSchema,
  intersectNetwork,
  recordQuerySchema,
  recordValuesSchema,
  widerGrants,
  type Binding,
  type FlowletManifest,
  type PropertyType,
  type RecordQuery,
} from "./flowlet-manifest";
import type { Field, FilterGroup, Identity, Page, Row as StoredRow, View } from "./types";

const uuid = z.uuid();
const sha = z.string().regex(/^[0-9a-f]{64}$/);
// Extensions of a workspace that count to its 50: not the Flowlets that are
// only somebody's draft so far (lib/flowlet-drafts.ts limits those).
export const PLUGIN_COUNT = "SELECT count(*) n FROM plugins WHERE workspace_id=? AND (kind<>'bundle' OR active_version IS NOT NULL)";
export const FLOWLET_RIGHT = "flowlets.create";
export const MAX_FLOWLET_VERSIONS = 50;
export type Row = { id: string; workspace_id: string; kind: string; active_version: string | null; enabled: number; blocked: number; created_by: string | null };
export type FlowletRow = Row;
export type VersionRow = { plugin_id: string; hash: string; manifest: string; files: string; size: number; created_by: string | null; created_at: number; draft_by: string | null; note: string; source: string; signature?: string | null };

// ---- Switches ----

// FLOWLETS=off switches Flowlets off for the instance regardless of the
// administrators' setting; FLOWLETS_NETWORK=off keeps every Flowlet off the
// network (the hosted instance).
export const flowletsEnvOff = (env: Record<string, string | undefined> = process.env) => /^(0|false|off|no)$/i.test((env.FLOWLETS ?? "").trim());
export const flowletNetworkEnvOff = (env: Record<string, string | undefined> = process.env) => /^(0|false|off|no)$/i.test((env.FLOWLETS_NETWORK ?? "").trim());
export async function flowletsOn() {
  return !flowletsEnvOff() && (await instanceSettings()).flowlets && !(await moduleOff("marketplace"));
}
export async function requireFlowlets() {
  await requireModule("marketplace");
  if (!(await flowletsOn())) throw new HttpError(403, "Flowlets sind auf dieser Instanz ausgeschaltet.");
}
// The origins the administrators allow Flowlets to reach (empty: none).
export async function networkAllowList() {
  if (flowletNetworkEnvOff()) return { on: false, origins: [] as string[] };
  return { on: true, origins: (await instanceSettings()).flowletNetworkOrigins };
}
// FLOWPLAN_EXTENSION_ORIGIN: an origin of its own for the bundles (HTTPS,
// no path), or null for the app's own.
export function extensionOrigin(env: Record<string, string | undefined> = process.env): string | null {
  const raw = (env.FLOWPLAN_EXTENSION_ORIGIN || "").trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || (url.pathname !== "/" && url.pathname !== "")) return null;
    return url.origin === appOrigin(env) ? null : url.origin;
  } catch {
    return null;
  }
}
export const bundleBase = (pluginId: string, hash: string) => `${extensionOrigin() ?? ""}/ext/${pluginId}/${hash}/`;
export const sdkBase = () => `${extensionOrigin() ?? ""}/ext/sdk/${FLOWLET_SDK_VERSION}/`;

// ---- Who may create ----

export const groupRightsSchema = z.array(z.enum([FLOWLET_RIGHT])).max(10);
export async function canCreateFlowlets(user: Identity, workspaceId: string) {
  if (user.demo || user.apiScope === "read") return false;
  let role;
  try {
    role = await requireMember(user, workspaceId, "editor");
  } catch {
    return false;
  }
  if (role === "owner") return true;
  const groups = await all<{ rights: string }>(
    "SELECT g.rights FROM groups g JOIN group_members m ON m.group_id=g.id WHERE g.workspace_id=? AND m.user_id=?",
    workspaceId,
    user.id,
  );
  return groups.some((g) => groupRightsSchema.catch([]).parse(JSON.parse(g.rights || "[]")).includes(FLOWLET_RIGHT));
}
export async function requireCreator(user: Identity, workspaceId: string) {
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
  if (!(await canCreateFlowlets(user, workspaceId)))
    throw new HttpError(403, "Flowlets erstellen dürfen die Eigentümer und Gruppen mit dem Recht „Flowlets erstellen“.");
}
// Group permissions (Settings → Gruppen & Rechte): owners only.
export async function setGroupRights(user: Identity, input: Record<string, unknown>) {
  const b = z.object({ groupId: uuid, rights: groupRightsSchema }).parse(input);
  const group = await one<{ workspace_id: string }>("SELECT workspace_id FROM groups WHERE id=?", b.groupId);
  if (!group) throw new HttpError(404, "Gruppe nicht gefunden.");
  await requireMember(user, group.workspace_id, "owner");
  await run("UPDATE groups SET rights=? WHERE id=?", JSON.stringify([...new Set(b.rights)]), b.groupId);
  await audit(user.id, "group.rights", b.groupId, b.rights.join(","));
  return { rights: b.rights };
}

// ---- Versions ----

export const manifestOf = (version: VersionRow) => flowletManifestSchema.parse(JSON.parse(version.manifest));
export async function requireFlowletRow(pluginId: unknown) {
  const row = await one<Row>("SELECT id,workspace_id,kind,active_version,enabled,blocked,created_by FROM plugins WHERE id=?", uuid.parse(pluginId));
  if (!row || row.kind !== "bundle") throw new HttpError(404, "Flowlet nicht gefunden.");
  return row;
}
// Where a frame runs (#1496): a page (documents, `pageId`) or the person's
// start page (`workspaceId`, components/home/widgets.tsx). A page needs the
// reader to read it (`edit`: to edit it); the start page belongs to the
// person, so it needs membership of the workspace (`edit`: as an editor –
// never viewers, guests, read tokens). The start page has no page: a
// Flowlet there never learns a page's title, whatever it was granted.
export const hostSchema = z.union([z.object({ pageId: uuid, workspaceId: z.undefined().optional() }), z.object({ workspaceId: uuid, pageId: z.undefined().optional() })]);
export async function requireHost(user: Identity, input: { pageId?: unknown; workspaceId?: unknown }, workspaceId: string, edit = false): Promise<Page | null> {
  if (input.pageId) {
    const page = await requirePage(user, uuid.parse(input.pageId), edit);
    if (page.workspace_id !== workspaceId) throw new HttpError(404, "Flowlet nicht gefunden.");
    return page;
  }
  const home = uuid.parse(input.workspaceId);
  if (user.demo && edit) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
  await requireMember(user, home, edit ? "editor" : "viewer");
  if (home !== workspaceId) throw new HttpError(404, "Flowlet nicht gefunden.");
  return null;
}
// A published version – never somebody's draft (lib/flowlet-drafts.ts), so
// nothing below can activate, approve, list, serve or delete one.
export async function versionOf(pluginId: string, hash: string | null) {
  if (!hash) return null;
  return (await one<VersionRow>("SELECT * FROM plugin_versions WHERE plugin_id=? AND hash=? AND draft_by IS NULL", pluginId, hash)) ?? null;
}
// The version a block runs: the active one, or the one it is pinned to
// (`data-plugin-version`) while that exists and somebody approved it – an
// approval of its own, never one carried over: a version nobody activated
// yet cannot be loaded by pinning it, unless it asks for nothing at all.
// Null: the pin does not hold.
export async function runningVersion(row: Row, pinned?: unknown) {
  if (!pinned || pinned === row.active_version) return await versionOf(row.id, row.active_version);
  const hash = sha.safeParse(pinned);
  const version = hash.success ? await versionOf(row.id, hash.data) : null;
  if (!version || !row.active_version) return null;
  return !manifestOf(version).grants.length || (await storedConsent(row.id, version.hash)) ? version : null;
}
export const storageKey = (hash: string) => `flowlet-${hash}`;

// A ZIP from the settings (later also from the CLI, the editor and the
// AI): a new Flowlet, or a new version of `flowletId`. The first version is
// active at once; later ones once someone activates them.
export async function uploadFlowlet(user: Identity, input: { workspaceId: unknown; flowletId?: unknown; zip: Buffer }) {
  const workspaceId = uuid.parse(input.workspaceId);
  const flowletId = input.flowletId ? uuid.parse(input.flowletId) : null;
  await requireFlowlets();
  await requireModuleIn("marketplace", workspaceId);
  await requireCreator(user, workspaceId);
  const bundle = await readBundle(input.zip);
  // The bytes once per content, before the transaction (lib/storage.ts).
  await writeUpload(storageKey(bundle.hash), input.zip);
  const result = await transaction(async () => {
    await lockFor(`plugins:${workspaceId}`);
    await requireCreator(user, workspaceId);
    const now = Date.now();
    let pluginId = flowletId;
    if (pluginId) {
      const row = await requireFlowletRow(pluginId);
      if (row.workspace_id !== workspaceId || (!row.active_version && row.created_by !== user.id)) throw new HttpError(404, "Flowlet nicht gefunden.");
      if ((await one<{ n: number }>("SELECT count(*) n FROM plugin_versions WHERE plugin_id=? AND draft_by IS NULL", pluginId))!.n >= MAX_FLOWLET_VERSIONS)
        throw new HttpError(409, "Höchstens 50 Versionen je Flowlet.");
    } else {
      if (((await one<{ n: number }>(PLUGIN_COUNT, workspaceId))?.n || 0) >= 50)
        throw new HttpError(409, "Höchstens 50 Block-Erweiterungen je Arbeitsbereich.");
      pluginId = id();
      await run(
        "INSERT INTO plugins(id,workspace_id,url,origin,manifest,permissions,settings,enabled,public,created_by,created_at,updated_at,kind,active_version) VALUES(?,?,?,?,?,?,?,1,0,?,?,?,'bundle',?)",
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
      );
    }
    const files = [...bundle.files.entries()].map(([path, bytes]) => ({ path, size: bytes.length }));
    const exists = await versionOf(pluginId, bundle.hash);
    if (!exists)
      await run(
        "INSERT INTO plugin_versions(plugin_id,hash,manifest,files,size,created_by,created_at) VALUES(?,?,?,?,?,?,?)",
        pluginId,
        bundle.hash,
        JSON.stringify(bundle.manifest),
        JSON.stringify(files),
        bundle.size,
        user.id,
        now,
      );
    // The first version of a Flowlet begun in the editor.
    await run("UPDATE plugins SET active_version=?,manifest=? WHERE id=? AND active_version IS NULL", bundle.hash, JSON.stringify(bundle.manifest), pluginId);
    await audit(user.id, "flowlet.upload", pluginId, `${bundle.manifest.name} ${bundle.manifest.version} ${bundle.hash}`);
    return { id: pluginId, hash: bundle.hash, created: !flowletId, existed: !!exists };
  }, user);
  cacheBundle(bundle.hash, bundle);
  return result;
}

// Owners, or the person who created the Flowlet while they may still create.
export async function requireManager(user: Identity, row: Row) {
  const role = await requireMember(user, row.workspace_id, "editor");
  if (role === "owner") return;
  if (row.created_by === user.id && (await canCreateFlowlets(user, row.workspace_id))) return;
  throw new HttpError(403, "Keine Berechtigung für diesen Arbeitsbereich.");
}
export async function activateFlowletVersion(user: Identity, input: Record<string, unknown>) {
  const row = await requireFlowletRow(input.pluginId);
  await requireManager(user, row);
  const hash = sha.parse(input.hash);
  const version = await versionOf(row.id, hash);
  if (!version) throw new HttpError(404, "Version nicht gefunden.");
  await run("UPDATE plugins SET active_version=?,manifest=?,updated_at=? WHERE id=?", hash, version.manifest, Date.now(), row.id);
  await audit(user.id, "flowlet.activate", row.id, hash);
  return { ok: true };
}
export async function deleteFlowletVersion(user: Identity, input: Record<string, unknown>) {
  const row = await requireFlowletRow(input.pluginId);
  await requireManager(user, row);
  const hash = sha.parse(input.hash);
  if (row.active_version === hash) throw new HttpError(409, "Die aktive Version lässt sich nicht löschen.");
  if (!(await versionOf(row.id, hash))) throw new HttpError(404, "Version nicht gefunden.");
  await run("DELETE FROM plugin_versions WHERE plugin_id=? AND hash=?", row.id, hash);
  await run("DELETE FROM plugin_consents WHERE plugin_id=? AND hash=?", row.id, hash);
  await forgetBundle(hash);
  return { ok: true };
}
// The stored ZIP of a version nobody uses any more.
export async function forgetBundle(hash: string) {
  if (await one("SELECT 1 FROM plugin_versions WHERE hash=?", hash)) return;
  bundleCache.delete(hash);
  try {
    rmSync(uploadPath(storageKey(hash)), { force: true });
  } catch {}
  await unpublishUpload(storageKey(hash)).catch(() => {});
}
export async function flowletHashes(pluginId: string) {
  return (await all<{ hash: string }>("SELECT hash FROM plugin_versions WHERE plugin_id=?", pluginId)).map((r) => r.hash);
}

// ---- Approvals ----

export type ConsentState = {
  requested: string[];
  // Approved grants of the active version, or null while it waits.
  approved: string[] | null;
  // What a new approval would add (to show "asks for more").
  wider: string[];
  network: string[];
};
async function storedConsent(pluginId: string, hash: string) {
  const row = await one<{ grants: string }>("SELECT grants FROM plugin_consents WHERE plugin_id=? AND hash=?", pluginId, hash);
  return row ? (z.array(z.string()).catch([]).parse(JSON.parse(row.grants)) as string[]) : null;
}
// The approval of a version: its own, else the latest earlier one when the
// version asks for nothing more (carried over and stored), else none. A
// version without grants needs none.
export async function consentState(pluginId: string, hash: string, manifest: FlowletManifest): Promise<ConsentState> {
  const requested = manifest.grants;
  const allow = await networkAllowList();
  let approved = await storedConsent(pluginId, hash);
  let wider: string[] = [];
  if (!approved) {
    if (!requested.length) approved = [];
    else {
      const previous = await one<{ grants: string }>("SELECT grants FROM plugin_consents WHERE plugin_id=? ORDER BY approved_at DESC LIMIT 1", pluginId);
      const before = previous ? (z.array(z.string()).catch([]).parse(JSON.parse(previous.grants)) as string[]) : null;
      wider = widerGrants(requested, before ?? []);
      if (before && !wider.length) {
        approved = approvedGrants(requested, before.filter((g) => OPTIONAL_GRANTS.includes(g)));
        await run(
          "INSERT INTO plugin_consents(plugin_id,hash,grants,approved_by,approved_at) VALUES(?,?,?,?,?) ON CONFLICT(plugin_id,hash) DO NOTHING",
          pluginId,
          hash,
          JSON.stringify(approved),
          null,
          Date.now(),
        );
      }
    }
  }
  const granted = approved ? approved.filter((g) => requested.includes(g)) : null;
  return { requested, approved: granted, wider: granted ? [] : wider.length ? wider : requested, network: intersectNetwork(granted ?? [], allow.origins, allow.on) };
}
// The approved grants of a Flowlet's active version, or of the one a block
// is `pinned` to (null while it waits)
// and its block types, for the workspace it belongs to.
export async function flowletGrants(pluginId: string, workspaceId: string, pinned?: string) {
  const row = await requireFlowletRow(pluginId);
  const version = row.workspace_id === workspaceId && row.enabled && !row.blocked ? await runningVersion(row, pinned) : null;
  if (!version) throw new HttpError(404, "Flowlet nicht gefunden.");
  const manifest = manifestOf(version);
  return { grants: (await consentState(row.id, version.hash, manifest)).approved, blocks: manifest.blocks.map((b) => b.type) };
}
// "Erlauben" in the block: someone who may edit the page – or, for a start
// page widget, an editor of the workspace – approves the active version's
// grants (the optional ones only when chosen).
export async function approveFlowlet(user: Identity, input: Record<string, unknown>) {
  const b = z.object({ pluginId: uuid, hash: sha, optional: z.array(z.string()).max(10).default([]) }).and(hostSchema).parse(input);
  await requireFlowlets();
  const row = await requireFlowletRow(b.pluginId);
  // On a page: who may edit it; on the start page (#1496): an editor of the workspace.
  await requireHost(user, b, row.workspace_id, true);
  // It counts for the whole workspace: not by a guest a page is shared with.
  if (await isGuest(user, row.workspace_id)) throw new HttpError(403, "Berechtigungen eines Flowlets geben nur Mitglieder des Arbeitsbereichs frei.");
  if (row.active_version !== b.hash) throw new HttpError(409, "Diese Version ist nicht mehr aktiv. Bitte neu laden.");
  const version = (await versionOf(row.id, b.hash))!;
  const grants = approvedGrants(manifestOf(version).grants, b.optional);
  await run(
    "INSERT INTO plugin_consents(plugin_id,hash,grants,approved_by,approved_at) VALUES(?,?,?,?,?) ON CONFLICT(plugin_id,hash) DO UPDATE SET grants=excluded.grants,approved_by=excluded.approved_by,approved_at=excluded.approved_at",
    row.id,
    b.hash,
    JSON.stringify(grants),
    user.id,
    Date.now(),
  );
  await audit(user.id, "flowlet.approve", row.id, `${b.hash} ${grants.join(",")}`);
  return { approved: grants };
}

// What lib/plugins.ts adds to a bundle's view: the active version, its
// frame addresses and its approval.
export async function flowletView(pluginId: string, hash: string | null) {
  const version = await versionOf(pluginId, hash);
  if (!version) return null;
  const manifest = manifestOf(version);
  const consent = await consentState(pluginId, version.hash, manifest);
  const base = bundleBase(pluginId, version.hash);
  return {
    manifest,
    hash: version.hash,
    blocks: manifest.blocks.map((b) => ({
      type: b.type,
      label: b.label,
      icon: b.icon || "",
      description: b.description || "",
      entry: base + (b.entry || manifest.entry),
      dataSources: blockSources(manifest, b.type),
      // Where it can be placed (docs/specs/flowlets.md, "Surfaces").
      surfaces: [...blockSurfaces(manifest, b.type)],
    })),
    dataSources: manifest.dataSources,
    consent,
    // Who published this version in the Marketplace (null: uploaded here).
    publisher: version.source === "marketplace" ? (flowletOrigin(version.signature)?.publisher ?? null) : null,
    sdk: sdkBase(),
  };
}
export async function flowletVersions(user: Identity, pluginId: string) {
  const row = await requireFlowletRow(pluginId);
  await requireMember(user, row.workspace_id);
  if (!row.active_version) throw new HttpError(404, "Flowlet nicht gefunden.");
  const versions = await all<VersionRow & { author: string | null }>(
    "SELECT v.*,u.name author FROM plugin_versions v LEFT JOIN users u ON u.id=v.created_by WHERE v.plugin_id=? AND v.draft_by IS NULL ORDER BY v.created_at DESC",
    row.id,
  );
  // Guests do not learn the workspace's members.
  const guest = await isGuest(user, row.workspace_id);
  return {
    active: row.active_version,
    canManage: await requireManager(user, row).then(
      () => true,
      () => false,
    ),
    versions: await Promise.all(
      versions.map(async (v) => {
        const manifest = manifestOf(v);
        return {
          hash: v.hash,
          version: manifest.version,
          name: manifest.name,
          grants: manifest.grants,
          approved: await storedConsent(row.id, v.hash),
          size: v.size,
          files: (JSON.parse(v.files) as unknown[]).length,
          createdAt: v.created_at,
          // What changed, who published it and where it came from ('upload',
          // 'editor', 'ai', 'cli', 'marketplace').
          note: v.note,
          author: guest ? "" : v.author || "",
          source: v.source,
          // A block may be pinned to it.
          pinnable: !!(await runningVersion(row, v.hash)),
          // From the Marketplace: who published it and its number there.
          marketplace: v.source === "marketplace" ? flowletOrigin(v.signature) : null,
        };
      }),
    ),
  };
}

// ---- Records ----

type Mapped = { key: string; type: PropertyType; field: Field };
// The bound database, its visible properties and the mapping, checked
// against the active version's manifest and the reader's rights.
export async function boundSource(user: Identity, row: Row, manifest: FlowletManifest, source: string, binding: Binding) {
  const declared = manifest.dataSources[source];
  if (!declared) throw new HttpError(400, "Unbekannte Datenquelle.");
  const database = await requirePage(user, binding.database);
  if (database.kind !== "database" || database.workspace_id !== row.workspace_id) throw new HttpError(404, "Datenbank nicht gefunden.");
  await requireUnlocked(user, database);
  await requirePlaintext(database);
  const stored = JSON.parse(String((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", database.id))?.fields || "[]")) as Field[];
  const fields = await visibleFields(user, database, stored);
  const mapped: Mapped[] = [];
  for (const [key, fieldId] of Object.entries(binding.properties)) {
    const property = declared.properties[key];
    if (!property) throw new HttpError(400, "Unbekannte Eigenschaft in der Verknüpfung.");
    // A property the reader cannot see is left out, as if not mapped.
    const field = fields.find((f) => f.id === fieldId);
    if (!field) continue;
    if (!COMPATIBLE_FIELDS[property.type].includes(field.type)) throw new HttpError(400, `Die Eigenschaft „${field.name}“ passt nicht zum Typ ${property.type}.`);
    mapped.push({ key, type: property.type, field });
  }
  const views = JSON.parse(String((await one<{ views: string }>("SELECT views FROM databases WHERE page_id=?", database.id))?.views || "[]")) as View[];
  const view = binding.view ? views.find((v) => v.id === binding.view) : undefined;
  if (binding.view && !view) throw new HttpError(404, "Ansicht nicht gefunden.");
  return { database, stored, mapped, view };
}
function outValue(type: PropertyType, value: unknown, names: Map<string, string>): unknown {
  if (value === undefined || value === null || value === "") return type === "checkbox" ? false : type === "multiSelect" || type === "person" ? [] : null;
  switch (type) {
    case "number":
      return typeof value === "number" ? value : null;
    case "checkbox":
      return value === true;
    case "multiSelect":
      return Array.isArray(value) ? value.map(String) : [String(value)];
    case "person":
      return personIds(value).map((pid) => ({ id: pid, name: names.get(pid) || "" }));
    case "select":
    case "date":
      return typeof value === "string" ? value : cellText(value);
    default:
      return cellText(value);
  }
}
// A query of a data source in the Flowlet's own terms (property keys).
function toFilterGroup(query: RecordQuery, mapped: Mapped[]): FilterGroup | null {
  if (!query.filter?.rules.length) return null;
  return filterGroupSchema.parse({
    kind: "group",
    join: query.filter.join,
    rules: query.filter.rules.map((rule) => {
      const property = mapped.find((m) => m.key === rule.property);
      if (!property) throw new HttpError(400, "Gefiltert werden kann nur nach verknüpften Eigenschaften.");
      return {
        kind: "condition",
        field: property.field.id,
        op: rule.op,
        value: rule.value === undefined || rule.value === null ? "" : String(rule.value),
        ...(rule.values ? { values: rule.values } : {}),
      };
    }),
  });
}
const collator = new Intl.Collator("de", { sensitivity: "base", numeric: true });
function compareValues(a: unknown, b: unknown) {
  if (typeof a === "number" && typeof b === "number") return a - b;
  const x = cellText(a),
    y = cellText(b);
  if (!x !== !y) return x ? -1 : 1;
  return collator.compare(x, y);
}

// What the database view "Flowlet" adds to a query of its own data source:
// the text in its search box (in one property) and the reader's personal
// filters – applied here, never handed to the frame.
const viewStateSchema = z.object({ search: z.string().max(200).optional(), searchIn: z.string().max(500).optional(), filters: personalFiltersSchema.optional() });
export type RecordsInput = { pluginId: unknown; pageId?: unknown; workspaceId?: unknown; source: unknown; binding: unknown; op: unknown; query?: unknown; recordId?: unknown; values?: unknown; view?: unknown; version?: unknown };
// The active version of an enabled, unblocked Flowlet with its approval,
// for what runs outside its frame (lib/flowlet-actions.ts); `pinned`: the
// version the block of an event runs instead (runningVersion).
export async function activeFlowlet(pluginId: string, pinned?: string) {
  await requireFlowlets();
  const row = await requireFlowletRow(pluginId);
  const version = row.enabled && !row.blocked ? await runningVersion(row, pinned) : null;
  if (!version) throw new HttpError(404, "Flowlet nicht gefunden.");
  const manifest = manifestOf(version);
  return { row, version, manifest, consent: await consentState(row.id, version.hash, manifest) };
}
// For actions: the version they belong to, a dry run (all checks of this
// function, nothing written) and the caller's way to run a command (a
// workflow step's transaction).
export type RecordsOptions = { hash?: string; dry?: boolean; command?: (body: Record<string, unknown>) => Promise<unknown> };
// One request of a frame (components/flowlet-block.ts) or an action
// (lib/flowlet-actions.ts): "query", "update" or "create" – never anything else.
export async function flowletRecords(user: Identity, input: RecordsInput, options: RecordsOptions = {}) {
  if (!["query", "update", "create"].includes(String(input?.op))) throw new HttpError(400, "Flowlets lesen, ändern und erstellen Einträge – löschen können sie nicht.");
  const b = z
    .object({
      pluginId: uuid,
      pageId: uuid.optional(),
      workspaceId: uuid.optional(),
      // The version the block is pinned to (its own approval counts).
      version: sha.optional(),
      source: z.string().max(40),
      binding: bindingSchema,
      op: z.enum(["query", "update", "create"]),
      query: recordQuerySchema.optional(),
      recordId: uuid.optional(),
      values: recordValuesSchema.optional(),
      view: viewStateSchema.optional(),
    })
    .and(hostSchema)
    .parse(input);
  await requireFlowlets();
  const row = await requireFlowletRow(b.pluginId);
  if (!row.enabled || row.blocked) throw new HttpError(404, "Flowlet nicht gefunden.");
  await requireHost(user, b, row.workspace_id);
  const version = await runningVersion(row, b.version);
  if (!version) throw new HttpError(404, "Flowlet nicht gefunden.");
  if (options.hash && options.hash !== version.hash) throw new HttpError(409, "Diese Version ist nicht mehr aktiv. Bitte neu laden.");
  const manifest = manifestOf(version);
  const consent = await consentState(row.id, version.hash, manifest);
  const grant = b.op === "query" ? "records.read" : b.op === "update" ? "records.update" : "records.create";
  if (!consent.approved) throw new HttpError(403, "Dieses Flowlet wartet auf die Freigabe seiner Berechtigungen.");
  if (!consent.approved.includes(grant)) throw new HttpError(403, `Dieses Flowlet hat die Berechtigung ${grant} nicht.`);
  const bound = await boundSource(user, row, manifest, b.source, b.binding);
  // In a record (the surface "record", #2092) only that one, as far as the reader sees it.
  if (b.op === "query") return await queryRecords(user, bound, b.query ?? {}, b.recordId ? { only: b.recordId } : { state: b.view });
  const values = b.values ?? {};
  const cells: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    const property = bound.mapped.find((m) => m.key === key);
    if (!property) throw new HttpError(400, "Geschrieben werden kann nur in verknüpfte Eigenschaften.");
    if (!WRITABLE_FIELDS.has(property.field.type) || property.field.ai) throw new HttpError(400, "Eigenschaft kann nicht bearbeitet werden.");
    cells[property.field.id] = inValue(property, value);
  }
  if (!Object.keys(cells).length) throw new HttpError(400, "Mindestens eine Eigenschaft wählen.");
  const write = options.command ?? (async (body: Record<string, unknown>) => await (await import("./api")).command(user, body));
  let recordId: string;
  if (b.op === "update") {
    if (!b.recordId) throw new HttpError(400, "Eintrag fehlt.");
    const current = await one<{ version: number; cells: string }>("SELECT version,cells FROM rows WHERE id=? AND page_id=?", b.recordId, bound.database.id);
    if (!current) throw new HttpError(404, "Eintrag fehlt.");
    // Not a record the reader cannot see (its existence included).
    if (!(await visibleRows(user, bound.database, [{ id: b.recordId, ...(await one<{ access: string; created_by: string | null }>("SELECT access,created_by FROM rows WHERE id=?", b.recordId))! }])).length)
      throw new HttpError(404, "Eintrag fehlt.");
    if (options.dry) return { record: null, recordId: b.recordId, cells };
    await write({ action: "row.update", pageId: bound.database.id, rowId: b.recordId, version: current.version, base: patchBase(JSON.parse(current.cells), cells), cells });
    recordId = b.recordId;
  } else {
    if (options.dry) return { record: null, recordId: null, cells };
    recordId = ((await write({ action: "row.create", pageId: bound.database.id, cells })) as { id: string }).id;
  }
  await audit(user.id, `flowlet.records.${b.op}`, row.id, `${bound.database.id} ${recordId}`);
  const [record] = (await queryRecords(user, bound, {}, { only: recordId })).records;
  return { record: record ?? null, ...(options.hash ? { recordId, cells } : {}) };
}
// The approved grants of an active Flowlet that may run (lib/flowlet-live.ts).
export async function approvedGrantsOf(pluginId: string) {
  await requireFlowlets();
  const row = await requireFlowletRow(pluginId);
  if (!row.enabled || row.blocked) throw new HttpError(404, "Flowlet nicht gefunden.");
  const version = await versionOf(row.id, row.active_version);
  if (!version) throw new HttpError(404, "Flowlet nicht gefunden.");
  return { workspaceId: row.workspace_id, grants: (await consentState(row.id, version.hash, manifestOf(version))).approved ?? [] };
}
function inValue(property: Mapped, value: unknown): unknown {
  const bad = () => new HttpError(400, `${property.field.name}: Wert passt nicht zum Typ ${property.type}.`);
  if (value === null) return property.type === "checkbox" ? false : property.type === "multiSelect" || property.type === "person" ? [] : "";
  switch (property.type) {
    case "number":
      if (typeof value !== "number") throw bad();
      return value;
    case "checkbox":
      if (typeof value !== "boolean") throw bad();
      return value;
    case "multiSelect":
    case "person":
      if (Array.isArray(value)) return value.map(String);
      if (typeof value === "string") return property.type === "person" ? value : [value];
      throw bad();
    default:
      if (typeof value !== "string") throw bad();
      return value;
  }
}
export async function queryRecords(user: Identity, bound: Awaited<ReturnType<typeof boundSource>>, query: RecordQuery, options: { only?: string; state?: z.infer<typeof viewStateSchema> } = {}) {
  const { only, state } = options;
  // Bound to a view: its filter, sorts, saved order and "me", as the view
  // shows it to this reader (lib/database-query.ts: readable records only,
  // hidden properties count as empty).
  let visible: Pick<StoredRow, "id" | "cells">[];
  const search = state?.search?.trim();
  if (!only && (bound.view || search || state?.filters)) {
    const view = withPersonalFilters(bound.view ?? { filters: [], sorts: [] }, state?.filters as FilterGroup | undefined);
    const fields = await visibleFields(user, bound.database, bound.stored);
    const members = search || view.sorts?.length ? await all<{ id: string; name: string }>("SELECT u.id,u.name FROM users u JOIN members m ON m.user_id=u.id WHERE m.workspace_id=?", bound.database.workspace_id) : [];
    visible = (await queryDatabaseRows(user, bound.database, fields, view, { query: search, searchIn: state?.searchIn, labels: { members, me: user.id }, stored: true })).rows;
  } else {
    const rows = await all<{ id: string; access: string; created_by: string | null; cells: string }>(
      `SELECT id,access,created_by,cells FROM rows WHERE page_id=? ${only ? "AND id=?" : ""} ORDER BY position`,
      ...(only ? [bound.database.id, only] : [bound.database.id]),
    );
    visible = await visibleRows(user, bound.database, rows.map((r) => ({ ...r, cells: JSON.parse(r.cells) as StoredRow["cells"] })));
  }
  const queryGroup = toFilterGroup(query, bound.mapped);
  if (queryGroup) visible = visible.filter((r) => matchesFilterGroup(r.cells as Record<string, unknown>, queryGroup, bound.stored));
  for (const sort of [...(query.sort ?? [])].reverse()) {
    const property = bound.mapped.find((m) => m.key === sort.property);
    if (!property) throw new HttpError(400, "Sortiert werden kann nur nach verknüpften Eigenschaften.");
    const sign = sort.direction === "desc" ? -1 : 1;
    visible = [...visible].sort((a, b) => sign * compareValues((a.cells as Record<string, unknown>)[property.field.id], (b.cells as Record<string, unknown>)[property.field.id]));
  }
  const offset = Math.min(Number(query.cursor || 0), MAX_QUERY_OFFSET);
  const limit = query.limit ?? DEFAULT_PAGE_ROWS;
  const page = visible.slice(offset, offset + limit);
  const people = bound.mapped.some((m) => m.type === "person")
    ? new Map(
        (await all<{ id: string; name: string }>("SELECT u.id,u.name FROM users u JOIN members m ON m.user_id=u.id WHERE m.workspace_id=?", bound.database.workspace_id)).map(
          (u) => [u.id, u.name],
        ),
      )
    : new Map<string, string>();
  const next = offset + limit;
  // The colours the values of these records have in the database (#2076):
  // only of values the answer names, so it tells nothing about others.
  const colors: Record<string, Record<string, OptionColor>> = {};
  for (const m of bound.mapped) {
    if (m.type !== "select" && m.type !== "multiSelect") continue;
    const tagColor = isTagField(m.field) ? await tagColors(bound.database.workspace_id)(bound.database.space_id) : undefined;
    const names = new Set(page.flatMap((r) => outValue(m.type, (r.cells as Record<string, unknown>)[m.field.id], people) ?? []) as string[]);
    colors[m.key] = Object.fromEntries([...names].map((name) => [name, columnTint(m.field, name, tagColor) ?? "gray"]));
  }
  return {
    records: page.map((r) => ({
      id: r.id,
      values: Object.fromEntries(bound.mapped.map((m) => [m.key, outValue(m.type, (r.cells as Record<string, unknown>)[m.field.id], people)])),
    })),
    total: visible.length,
    cursor: next < visible.length && next <= MAX_QUERY_OFFSET ? String(next) : null,
    colors,
  };
}

// The context a frame may ask for: the page's title with page.read, the
// reader's id and name with user.self – nothing else, ever. On the start
// page (#1496) there is no page: only the reader, with user.self.
export async function flowletContext(user: Identity, input: Record<string, unknown>) {
  const b = z.object({ pluginId: uuid, version: sha.optional() }).and(hostSchema).parse(input);
  const row = await requireFlowletRow(b.pluginId);
  const page = await requireHost(user, b, row.workspace_id);
  const version = await runningVersion(row, b.version);
  if (!version) throw new HttpError(404, "Flowlet nicht gefunden.");
  const approved = (await consentState(row.id, version.hash, manifestOf(version))).approved ?? [];
  return {
    ...(page && approved.includes("page.read") ? { page: { id: page.id, title: (page.title || "").slice(0, 500) } } : {}),
    ...(approved.includes("user.self") ? { user: { id: user.id, name: user.name } } : {}),
  };
}

// What the block's settings offer: the databases of the workspace the
// person may read, and for one of them its views and visible properties.
export async function bindingOptions(user: Identity, input: { pageId?: unknown; workspaceId?: unknown; database?: unknown }) {
  const b = hostSchema.parse({ pageId: input.pageId || undefined, workspaceId: input.workspaceId || undefined });
  const workspaceId = b.pageId ? (await requirePage(user, b.pageId)).workspace_id : b.workspaceId!;
  if (!b.pageId) await requireMember(user, workspaceId);
  if (input.database) {
    const database = await requirePage(user, uuid.parse(input.database));
    if (database.kind !== "database" || database.workspace_id !== workspaceId) throw new HttpError(404, "Datenbank nicht gefunden.");
    await requireUnlocked(user, database);
    const raw = await one<{ fields: string; views: string }>("SELECT fields,views FROM databases WHERE page_id=?", database.id);
    const fields = await visibleFields(user, database, JSON.parse(raw?.fields || "[]") as Field[]);
    return {
      fields: fields.map((f) => ({ id: f.id, name: f.name, type: f.type })),
      views: (JSON.parse(raw?.views || "[]") as { id: string; name: string }[]).map((v) => ({ id: v.id, name: v.name })),
    };
  }
  const candidates = await all<Page>("SELECT * FROM pages WHERE workspace_id=? AND kind='database' AND deleted_at IS NULL ORDER BY title LIMIT 500", workspaceId);
  const databases: { id: string; title: string }[] = [];
  for (const page of candidates)
    try {
      await requirePage(user, page.id);
      databases.push({ id: page.id, title: page.title || "" });
    } catch {}
  return { databases };
}

// ---- Serving the files ----

// Unpacked versions in memory, the least recently used dropped beyond 64 MB.
const CACHE_BYTES = 64 * 1024 * 1024;
const bundleCache = new Map<string, { files: Map<string, Buffer>; size: number; at: number }>();
// A draft's stored name is random (lib/flowlet-drafts.ts), a version's the
// SHA-256 of its files, checked again here.
export async function bundleFiles(hash: string, draft = false) {
  const cached = bundleCache.get(hash);
  if (cached) {
    cached.at = Date.now();
    return cached.files;
  }
  const zip = await readUpload(storageKey(hash));
  if (!zip) return null;
  const bundle = await readBundle(zip);
  if (!draft && bundle.hash !== hash) return null;
  cacheBundle(hash, bundle);
  return bundle.files;
}
export function cacheBundle(hash: string, bundle: { files: Map<string, Buffer>; size: number }) {
  bundleCache.set(hash, { files: bundle.files, size: bundle.size, at: Date.now() });
  let total = [...bundleCache.values()].reduce((sum, b) => sum + b.size, 0);
  for (const [key, entry] of [...bundleCache.entries()].sort((a, b) => a[1].at - b[1].at)) {
    if (total <= CACHE_BYTES) break;
    bundleCache.delete(key);
    total -= entry.size;
  }
}
// The origin the browser asked (behind a reverse proxy: its forwarded host).
export function requestOrigin(req: Request) {
  const url = new URL(req.url);
  const proto = (req.headers.get("x-forwarded-proto") || url.protocol.replace(/:$/, "")).split(",")[0].trim();
  const host = (req.headers.get("x-forwarded-host") || req.headers.get("host") || url.host).split(",")[0].trim();
  return /^https?$/.test(proto) && /^[a-z0-9.-]+(:\d+)?$|^\[[0-9a-f:]+\](:\d+)?$/i.test(host) ? `${proto}://${host}` : url.origin;
}
export { flowletPolicy };
export const notFound = () =>
  new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; sandbox" } });
export function served(body: Buffer | string, type: string, policy: string, cache: string, head: boolean) {
  const bytes = typeof body === "string" ? Buffer.from(body, "utf8") : body;
  return new Response(head ? null : new Uint8Array(bytes), {
    headers: {
      "Content-Type": type,
      ...bodyLength(bytes.length),
      "Content-Security-Policy": policy,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      // Scripts and fonts of an opaque origin are fetched in CORS mode; the
      // files are code without credentials, the same for everyone.
      "Access-Control-Allow-Origin": "*",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "Cache-Control": cache,
    },
  });
}
// GET /ext/<flowlet>/<version>/<path…> and /ext/sdk/<n>/<file>.
export async function flowletFileResponse(req: Request, path: string[]): Promise<Response> {
  const head = req.method === "HEAD";
  const origin = requestOrigin(req);
  const ext = extensionOrigin();
  // Served from the extension origin, the app frames it; on the app's own
  // origin, the app itself ('self').
  const ancestors = ext && origin === ext ? [...new Set([appOrigin(), ...appAliasOrigins()])] : [];
  if (path[0] === "sdk" && path[1] === FLOWLET_SDK_VERSION && path.length === 3) {
    const policy = "default-src 'none'; sandbox allow-scripts";
    if (path[2] === "flowlet.js") return served(FLOWLET_SDK_JS, "text/javascript; charset=utf-8", policy, "public, max-age=3600", head);
    if (path[2] === "flowlet.css") return served(FLOWLET_SDK_CSS, "text/css; charset=utf-8", policy, "public, max-age=3600", head);
    return notFound();
  }
  // Somebody's draft: only with the signed token its author fetched.
  if (path[0] === "draft") return await (await import("./flowlet-drafts")).draftFileResponse(req, path.slice(1), origin, ancestors);
  if (path.length < 3 || !uuid.safeParse(path[0]).success || !sha.safeParse(path[1]).success) return notFound();
  // Only into a frame, never as a page of its own in a tab: a Flowlet
  // cannot pose as a page of this instance (a sign-in form, say) at its
  // address. Browsers say where a request goes (Sec-Fetch-Dest); clients
  // that do not are not browsers.
  if (/^(document|embed|object)$/i.test(req.headers.get("sec-fetch-dest") || "")) return notFound();
  const file = path.slice(2).join("/");
  if (!bundleType(file)) return notFound();
  if (!(await flowletsOn())) return notFound();
  const row = await one<Row>("SELECT id,workspace_id,kind,active_version,enabled,blocked,created_by FROM plugins WHERE id=?", path[0]);
  // Only an enabled Flowlet's active version, or an approved one a block may
  // be pinned to: switched off or blocked, nothing loads.
  if (!row || row.kind !== "bundle" || !row.enabled || row.blocked) return notFound();
  const version = await runningVersion(row, path[1]);
  if (!version) return notFound();
  const files = await bundleFiles(version.hash);
  const bytes = files?.get(file);
  if (!bytes || bytes.length > BUNDLE_LIMITS.fileBytes) return notFound();
  const { network } = await consentState(row.id, version.hash, manifestOf(version));
  return served(bytes, bundleType(file)!, flowletPolicy(origin, row.id, version.hash, network, ancestors), "private, max-age=60", head);
}

// ---- Administration ----

// Every Flowlet of the instance, for the administrators' kill switch.
export async function adminFlowlets() {
  const rows = await all<{ id: string; workspace_id: string; manifest: string; blocked: number; enabled: number; marketplace: string | null; workspace: string }>(
    "SELECT p.id,p.workspace_id,p.manifest,p.blocked,p.enabled,p.marketplace,w.name workspace FROM plugins p JOIN workspaces w ON w.id=p.workspace_id WHERE p.kind='bundle' AND p.active_version IS NOT NULL ORDER BY p.created_at",
  );
  return rows.map((r) => {
    const manifest = flowletManifestSchema.safeParse(JSON.parse(r.manifest));
    return { id: r.id, name: manifest.success ? manifest.data.name : "?", version: manifest.success ? manifest.data.version : "", workspace: r.workspace, enabled: !!r.enabled, blocked: !!r.blocked, publisher: flowletOrigin(r.marketplace)?.publisher ?? null };
  });
}
export async function blockFlowlet(user: Identity, input: Record<string, unknown>) {
  const b = z.object({ pluginId: uuid, blocked: z.boolean() }).parse(input);
  const row = await requireFlowletRow(b.pluginId);
  await run("UPDATE plugins SET blocked=? WHERE id=?", b.blocked ? 1 : 0, row.id);
  // One from the Marketplace: every copy on the instance, and later installs.
  await (await import("./flowlet-marketplace")).blockPackageOf(row.id, b.blocked);
  await audit(user.id, b.blocked ? "admin.flowlet.block" : "admin.flowlet.unblock", row.id, "");
  return { ok: true };
}
