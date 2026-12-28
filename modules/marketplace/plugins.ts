// Block extensions ("Block-Erweiterungen"): workspace owners register a
// plugin by the address of its manifest (flowplan-plugin.json, see
// modules/shared/plugin-protocol.ts). Its blocks render in sandboxed frames
// (modules/flowlets/ui/plugin-block.ts); the only door back into Flowplan is the
// postMessage protocol, and the only data it can ask the server for is a
// database query with the reader's own rights, for databases an owner
// granted. Addresses must be HTTPS and on the instance's allow-list
// (PLUGIN_ALLOWED_ORIGINS) unless an admin allows any origin.
import { z } from "zod";
import { and, asc, count, eq, isNotNull, ne, or } from "drizzle-orm";
import { audit, id, lockFor, one, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { pluginsTable } from "@/modules/platform/db-schema/plugins";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { HttpError } from "@/modules/platform/http-error";
import { requireMember, requirePage } from "@/modules/workspaces/permissions";
import { requireModuleIn } from "@/modules/feature-modules/workspace-modules";
import { moduleOff, requireModule } from "@/modules/feature-modules/instance-modules";
import { safeFetch } from "@/modules/platform/safe-fetch";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { envPluginOrigins } from "./plugin-origins";
import { visibleRows } from "@/modules/record-access/row-access";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { publicTree } from "@/modules/publishing/publication";
import { recordScope } from "@/modules/publishing/record-share";
import {
  MANIFEST_FILE,
  MAX_QUERY_ROWS,
  databasePermission,
  grantedDatabases,
  pluginManifestSchema,
  validatePluginSettings,
  type PluginManifest,
} from "@/modules/shared/plugin-protocol";
import type { CommandRunner } from "@/modules/platform/command-runner";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { flowletHashes, flowletView, flowletsOn, forgetBundle, requireFlowletRow, runningVersion } from "@/modules/flowlets/flowlets";
import { editableFlowlets, myDrafts } from "@/modules/flowlets/flowlet-drafts";
import { flowletOrigin } from "@/modules/flowlets/flowlet-signature";

const uuid = z.uuid();
type PluginRow = {
  id: string;
  workspace_id: string;
  url: string;
  origin: string;
  manifest: string;
  permissions: string;
  settings: string;
  enabled: number;
  public: number;
  created_by: string | null;
  created_at: number;
  updated_at: number;
  // Flowlets (#1318, modules/flowlets/flowlets.ts): 'bundle', hosted by Flowplan.
  kind?: string;
  active_version?: string | null;
  blocked?: number;
  marketplace?: string | null;
};
const isBundle = (row: PluginRow) => row.kind === "bundle";
export type PluginFetcher = (url: string) => Promise<{ url: string; status: number; body: string }>;
const defaultFetcher: PluginFetcher = (url) =>
  safeFetch(url, { maxBytes: 64 * 1024, timeout: 8000, accept: "application/json" });
let fetcher: PluginFetcher = defaultFetcher;
// Tests replace the network.
export function setPluginFetcher(next: PluginFetcher | null) {
  fetcher = next || defaultFetcher;
}

// The manifest address: given directly (…/flowplan-plugin.json or any
// .json) or as the plugin's base address.
export function manifestUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new HttpError(400, "Ungültige Adresse.");
  }
  if (url.protocol !== "https:" || url.username || url.password)
    throw new HttpError(400, "Block-Erweiterungen werden nur über HTTPS geladen.");
  url.hash = "";
  if (!url.pathname.endsWith(".json")) url.pathname = url.pathname.replace(/\/?$/, "/") + MANIFEST_FILE;
  return url;
}
export async function originAllowed(origin: string) {
  if (!String(origin).startsWith("https://")) return false;
  return envPluginOrigins().includes(origin) || (await instanceSettings()).pluginsAnyOrigin;
}
export function parseManifest(json: Parameters<typeof pluginManifestSchema.safeParse>[0]): PluginManifest {
  const parsed = pluginManifestSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new HttpError(400, `Das Manifest ist ungültig: ${[...(issue?.path || [])].join(".") || "manifest"}`);
  }
  return parsed.data;
}
export async function fetchManifest(raw: string) {
  const url = manifestUrl(raw);
  if (!(await originAllowed(url.origin)))
    throw new HttpError(403, "Diese Adresse ist für Block-Erweiterungen nicht freigegeben.");
  const response = await fetcher(url.href);
  let final: URL | null = null;
  try {
    final = new URL(response.url || url.href);
  } catch {}
  if (!final || final.origin !== url.origin)
    throw new HttpError(400, "Das Manifest leitet auf eine andere Adresse um.");
  if (response.status !== 200) throw new HttpError(400, "Das Manifest konnte nicht geladen werden.");
  let json: unknown;
  try {
    json = JSON.parse(response.body);
  } catch {
    throw new HttpError(400, "Das Manifest ist kein gültiges JSON.");
  }
  return { url: url.href, origin: url.origin, manifest: parseManifest(json) };
}

const manifestOf = (row: PluginRow) => pluginManifestSchema.parse(JSON.parse(row.manifest));
// Block extensions and Flowlets alike, for the settings and the editor: a
// Flowlet with its active version's blocks, addresses and approval.
export async function anyPluginView(row: PluginRow, withSettings = true) {
  if (!isBundle(row)) return { ...pluginView(row, withSettings), kind: "url" as const };
  const flowlet = await flowletView(row.id, row.active_version ?? null);
  if (!flowlet) return null;
  const { manifest } = flowlet;
  return {
    id: row.id,
    kind: "bundle" as const,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description || "",
    url: "",
    origin: "",
    blocks: flowlet.blocks,
    permissions: flowlet.consent.approved ?? [],
    requested: manifest.grants,
    size: manifest.size,
    settingsSchema: manifest.settings,
    settings: withSettings ? validatePluginSettings(manifest, settingsOf(row)) : {},
    enabled: !!row.enabled,
    public: false,
    blocked: !!row.blocked,
    hash: flowlet.hash,
    dataSources: flowlet.dataSources,
    consent: flowlet.consent,
    publisher: flowlet.publisher,
    marketplace: flowletOrigin(row.marketplace),
    sdk: flowlet.sdk,
  };
}
const views = async (rows: PluginRow[]) => (await Promise.all(rows.map((row) => anyPluginView(row)))).filter((v) => !!v);
const permissionsOf = (row: PluginRow) => z.array(z.string()).catch([]).parse(JSON.parse(row.permissions));
const settingsOf = (row: PluginRow) => z.record(z.string(), z.unknown()).catch({}).parse(JSON.parse(row.settings));
// What the browser needs: absolute frame addresses, granted permissions.
function pluginView(row: PluginRow, withSettings = true) {
  const manifest = manifestOf(row);
  const entry = (path: string) => new URL(path, row.url).href;
  return {
    id: row.id,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description || "",
    url: row.url,
    origin: row.origin,
    blocks: manifest.blocks.map((b) => ({
      type: b.type,
      label: b.label,
      icon: b.icon || "",
      description: b.description || "",
      entry: entry(b.entry || manifest.entry),
    })),
    permissions: permissionsOf(row),
    requested: manifest.permissions,
    size: manifest.size,
    settingsSchema: manifest.settings,
    settings: withSettings ? settingsOf(row) : {},
    enabled: !!row.enabled,
    public: !!row.public,
  };
}
// The plugin a workspace registered from an address.
async function pluginAt(workspaceId: string, url: string) {
  const [row]: (PluginRow | undefined)[] = await orm.select().from(pluginsTable).where(and(eq(pluginsTable.workspace_id, workspaceId), eq(pluginsTable.url, url)));
  return row;
}
// A workspace's plugins in the order they were registered (`enabledOnly`: the switched-on ones).
async function workspacePlugins(workspaceId: string, enabledOnly: boolean): Promise<PluginRow[]> {
  return await orm
    .select()
    .from(pluginsTable)
    .where(and(eq(pluginsTable.workspace_id, workspaceId), enabledOnly ? eq(pluginsTable.enabled, 1) : undefined))
    .orderBy(asc(pluginsTable.created_at));
}
async function requirePlugin(pluginId: Parameters<typeof uuid.parse>[0]) {
  const [row]: (PluginRow | undefined)[] = await orm.select().from(pluginsTable).where(eq(pluginsTable.id, uuid.parse(pluginId)));
  if (!row) throw new HttpError(404, "Block-Erweiterung nicht gefunden.");
  return row;
}
// A database an owner grants: in the same workspace and readable by them.
async function checkGrantable(user: Identity, workspaceId: string, databaseId: string) {
  // Raw: read as a Page.
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", databaseId);
  if (!page || page.workspace_id !== workspaceId || page.kind !== "database")
    throw new HttpError(400, "Die Datenbank gehört nicht zu diesem Arbeitsbereich.");
  await requirePage(user, databaseId);
}
// The permissions an owner may grant from a manifest: everything it asks
// for, databases only when named or (with "read:database") chosen.
async function grantPermissions(user: Identity, workspaceId: string, manifest: PluginManifest, chosen: string[] | undefined) {
  const named = grantedDatabases(manifest.permissions);
  const any = manifest.permissions.includes("read:database");
  const databases = chosen ?? named;
  for (const db of databases) {
    if (!named.includes(db) && !any)
      throw new HttpError(400, "Diese Erweiterung hat keinen Zugriff auf Datenbanken angefragt.");
    await checkGrantable(user, workspaceId, db);
  }
  const plain = manifest.permissions.filter((p) => !p.startsWith("read:database"));
  return [...plain, ...[...new Set(databases)].map(databasePermission)];
}

const registration = z.object({ workspaceId: uuid, url: z.string().trim().min(8).max(2000), databases: z.array(uuid).max(20).optional() });

export async function registerPlugin(user: Identity, input: Parameters<typeof registration.parse>[0]) {
  const b = registration.parse(input);
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
  await requireMember(user, b.workspaceId, "owner");
  // "Marketplace & Erweiterungen" switched off for the instance or this
  // workspace (#836): no new block extension.
  await requireModuleIn("marketplace", b.workspaceId);
  const fetched = await fetchManifest(b.url);
  // Checked and written in one go: registrations of one workspace take
  // turns, so parallel ones cannot all pass the count (PostgreSQL).
  return await transaction(async () => {
    await lockFor(`plugins:${b.workspaceId}`);
    // Rights may have changed while the manifest loaded.
    await requireMember(user, b.workspaceId, "owner");
    const permissions = await grantPermissions(user, b.workspaceId, fetched.manifest, b.databases?.map((d) => d.toLowerCase()));
    const existing = await pluginAt(b.workspaceId, fetched.url);
    const now = Date.now();
    const settings = validatePluginSettings(fetched.manifest, existing ? settingsOf(existing) : {});
    if (existing)
      await orm
        .update(pluginsTable)
        .set({
          manifest: JSON.stringify(fetched.manifest),
          permissions: JSON.stringify(permissions),
          settings: JSON.stringify(settings),
          origin: fetched.origin,
          updated_at: now,
        })
        .where(eq(pluginsTable.id, existing.id));
    else {
      // As PLUGIN_COUNT of modules/flowlets/flowlets.ts: a Flowlet that is only a draft does not count.
      const [registered] = await orm
        .select({ n: count() })
        .from(pluginsTable)
        .where(and(eq(pluginsTable.workspace_id, b.workspaceId), or(ne(pluginsTable.kind, "bundle"), isNotNull(pluginsTable.active_version))));
      if ((registered?.n || 0) >= 50)
        throw new HttpError(409, "Höchstens 50 Block-Erweiterungen je Arbeitsbereich.");
      await orm.insert(pluginsTable).values({
        id: id(),
        workspace_id: b.workspaceId,
        url: fetched.url,
        origin: fetched.origin,
        manifest: JSON.stringify(fetched.manifest),
        permissions: JSON.stringify(permissions),
        settings: JSON.stringify(settings),
        enabled: 1,
        public: 0,
        created_by: user.id,
        created_at: now,
        updated_at: now,
      });
    }
    const row = (await pluginAt(b.workspaceId, fetched.url))!;
    await audit(user.id, "plugin.register", row.id, `${fetched.manifest.name} ${fetched.manifest.version} ${fetched.url}`);
    return pluginView(row);
  }, user);
}

// Every member sees the enabled plugins (to render their blocks); owners
// also the switched-off ones.
export async function listPlugins(user: Identity, workspaceId: string) {
  const role = await requireMember(user, uuid.parse(workspaceId));
  const rows = await workspacePlugins(workspaceId, role !== "owner");
  const { canCreateFlowlets } = await import("@/modules/flowlets/flowlets");
  return {
    plugins: await views(rows),
    canManage: role === "owner" && !user.apiScope,
    flowlets: { on: await flowletsOn(), canCreate: await canCreateFlowlets(user, workspaceId), drafts: await myDrafts(user, workspaceId) },
  };
}
export async function pluginsForPage(user: Identity, pageId: string) {
  const page = await requirePage(user, uuid.parse(pageId));
  // "Marketplace & Erweiterungen" off for the instance (#836): no extension
  // renders; they are kept and come back once it is on.
  if (await moduleOff("marketplace")) return { plugins: [] };
  // Flowlets switched off for the instance or blocked by an administrator
  // (#1318): not rendered either.
  const bundles = await flowletsOn();
  const rows = (await workspacePlugins(page.workspace_id, true)).filter((row) => !isBundle(row) || (bundles && !row.blocked));
  return { plugins: await viewsWithEdit(user, page.workspace_id, rows) };
}
// The views with "Edit" at a Flowlet's block or widget (modules/flowlets/flowlet-drafts.ts).
async function viewsWithEdit(user: Identity, workspaceId: string, rows: PluginRow[]) {
  const editable = await editableFlowlets(user, workspaceId);
  return (await views(rows)).map((view) => (view.kind === "bundle" ? { ...view, canEdit: editable(rows.find((r) => r.id === view.id)?.created_by ?? null) } : view));
}
// The version a block is pinned to (`data-plugin-version`), as the page's
// list has the active one; null when it is gone, not approved or no longer
// has the block (modules/flowlets/flowlets.ts runningVersion).
export async function pinnedFlowlet(user: Identity, input: { pluginId?: unknown; pageId?: unknown; version?: unknown }) {
  const page = await requirePage(user, uuid.parse(input.pageId));
  const row = await requirePlugin(input.pluginId);
  if (!isBundle(row) || row.workspace_id !== page.workspace_id || !row.enabled || row.blocked || !(await flowletsOn())) throw new HttpError(404, "Flowlet nicht gefunden.");
  const flowlet = await requireFlowletRow(row.id);
  const version = await runningVersion(flowlet, input.version);
  return { plugin: version ? await anyPluginView({ ...row, active_version: version.hash }) : null };
}

// The Flowlets a start page widget may show (#1496): the same as a page of
// the workspace offers (pluginsForPage) – enabled, not blocked, Flowlets and
// "Marketplace & Erweiterungen" on – for every member, and only Flowlets
// (block extensions of protocol v1 stay in documents).
export async function pluginsForHome(user: Identity, workspaceId: string) {
  await requireMember(user, uuid.parse(workspaceId));
  if ((await moduleOff("marketplace")) || !(await flowletsOn())) return { plugins: [] };
  return {
    plugins: await viewsWithEdit(user, workspaceId, (await workspacePlugins(workspaceId, true)).filter((row) => isBundle(row) && !row.blocked)),
  };
}

export async function updatePlugin(user: Identity, input: Parameters<CommandRunner>[1]) {
  const row = await requirePlugin(input.pluginId);
  await requireMember(user, row.workspace_id, "owner");
  const b = z
    .object({
      enabled: z.boolean().optional(),
      public: z.boolean().optional(),
      settings: z.record(z.string(), z.unknown()).optional(),
      databases: z.array(uuid).max(20).optional(),
    })
    .parse(input);
  // A Flowlet (#1318): not on published pages yet, no v1 database grants;
  // its settings follow its active version's manifest.
  if (isBundle(row) && (b.public || b.databases !== undefined)) throw new HttpError(400, "Für Flowlets nicht verfügbar.");
  const manifest: Pick<PluginManifest, "settings"> = isBundle(row) ? { settings: (await anyPluginView(row))?.settingsSchema ?? {} } : manifestOf(row);
  const set = (values: Partial<typeof pluginsTable.$inferInsert>) => orm.update(pluginsTable).set(values).where(eq(pluginsTable.id, row.id));
  if (b.enabled !== undefined) await set({ enabled: b.enabled ? 1 : 0 });
  if (b.public !== undefined) await set({ public: b.public ? 1 : 0 });
  if (b.settings !== undefined) await set({ settings: JSON.stringify(validatePluginSettings(manifest, b.settings)) });
  if (b.databases !== undefined)
    await set({ permissions: JSON.stringify(await grantPermissions(user, row.workspace_id, manifestOf(row), b.databases.map((d) => d.toLowerCase()))) });
  await set({ updated_at: Date.now() });
  await audit(user.id, "plugin.update", row.id, JSON.stringify({ enabled: b.enabled, public: b.public }));
  return await anyPluginView(await requirePlugin(row.id));
}
export async function deletePlugin(user: Identity, input: Parameters<CommandRunner>[1]) {
  const row = await requirePlugin(input.pluginId);
  await requireMember(user, row.workspace_id, "owner");
  const hashes = isBundle(row) ? await flowletHashes(row.id) : [];
  await orm.delete(pluginsTable).where(eq(pluginsTable.id, row.id));
  // A Flowlet's stored bundles go with it, unless another Flowlet has the same.
  for (const hash of hashes) await forgetBundle(hash);
  await audit(user.id, "plugin.delete", row.id, isBundle(row) ? `flowlet ${row.id}` : manifestOf(row).name);
  return { ok: true };
}

// A plugin as a published page shows it: only when its owner allowed
// published pages, for the publication's own workspace.
export async function publicPlugin(token: string, pluginId: string) {
  // A shared record (modules/publishing/record-share.ts) shows its workspace's blocks too.
  const record = await recordScope(token);
  const workspaceId = record ? record.page.workspace_id : (await publicTree(token)).root.workspace_id;
  const row = await requirePlugin(pluginId);
  // Flowlets are not shown on published pages yet (#1318).
  if (row.workspace_id !== workspaceId || !row.enabled || !row.public || isBundle(row))
    throw new HttpError(404, "Block-Erweiterung nicht gefunden.");
  const view = pluginView(row);
  // Published frames never query databases.
  return { ...view, permissions: view.permissions.filter((p) => !p.startsWith("read:database")) };
}

// The "query" request of a frame: records of a granted database, with the
// reader's own rights – hidden records and properties stay hidden.
export async function queryPluginDatabase(user: Identity, input: Parameters<CommandRunner>[1]) {
  const b = z
    .object({ pluginId: uuid, pageId: uuid, databaseId: uuid, limit: z.coerce.number().int().min(1).max(MAX_QUERY_ROWS).optional() })
    .parse(input);
  await requireModule("marketplace");
  const row = await requirePlugin(b.pluginId);
  // Flowlets read records through their bindings (modules/flowlets/flowlets.ts).
  if (!row.enabled || isBundle(row)) throw new HttpError(404, "Block-Erweiterung nicht gefunden.");
  const page = await requirePage(user, b.pageId);
  if (page.workspace_id !== row.workspace_id) throw new HttpError(404, "Block-Erweiterung nicht gefunden.");
  if (!permissionsOf(row).includes(databasePermission(b.databaseId)))
    throw new HttpError(403, "Diese Erweiterung darf die Datenbank nicht lesen.");
  const source = await requirePage(user, b.databaseId);
  if (source.kind !== "database" || source.workspace_id !== row.workspace_id)
    throw new HttpError(404, "Datenbank nicht gefunden.");
  // Below a journal behind a PIN: closed until the reader enters it.
  await requireUnlocked(user, source);
  const [database] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, source.id));
  const stored: Field[] = JSON.parse(String(database?.fields || "[]"));
  const fields = await visibleFields(user, source, stored);
  const shown = new Set(fields.map((f) => f.id));
  const records = (await visibleRows(
    user,
    source,
    (await orm
      .select({ id: rowsTable.id, access: rowsTable.access, created_by: rowsTable.created_by, cells: rowsTable.cells })
      .from(rowsTable)
      .where(eq(rowsTable.page_id, source.id))
      .orderBy(asc(rowsTable.position))).map((r) => {
        const cells: Row["cells"] = JSON.parse(r.cells);
        return { ...r, cells };
      }),
  )).slice(0, b.limit || 50);
  return {
    database: { id: source.id, title: source.title },
    fields: fields.map((f) => ({ id: f.id, name: f.name, type: f.type, ...(!!f.options && { options: f.options }) })),
    rows: records.map((r) => ({
      id: r.id,
      cells: Object.fromEntries(Object.entries(r.cells).filter(([key]) => shown.has(key))),
    })),
  };
}
