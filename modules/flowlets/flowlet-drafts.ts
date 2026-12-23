// The in-app editor of Flowlets (#1318, docs/specs/flowlets.md "Versions,
// editor, AI"): a person's own working copy of a Flowlet, its preview and
// publishing it as a version.
//
// - A draft is a row of plugin_versions with draft_by = its author. Its
//   `hash` is a random name, not the SHA-256 of its files: a draft equal to
//   a version or to somebody else's draft stays a row of its own, and its
//   name tells nothing about its content. Every save gets a new one.
// - Only the author reads, previews, changes, deletes or publishes it, and
//   only while they may manage the Flowlet (modules/flowlets/flowlets.ts requireManager)
//   and create Flowlets. Everything in modules/flowlets/flowlets.ts looks at published
//   versions only (versionOf). Not with API tokens, not in the demo, not
//   for a Flowlet the administrators blocked.
// - A Flowlet begun here has no active version until its first draft is
//   published: nobody else sees it.
// - The frame has no cookies, so a draft's files are served under
//   /ext/draft/<token>/<flowlet>/<draft>/…: the token is a signature over
//   author, Flowlet, draft and the time it ends (five minutes). The address
//   leaves no trace elsewhere: no Referer, no cache, never in a tab, and
//   nothing here writes it to a log. A draft never reaches the network.
// - The files are checked like an upload (modules/flowlets/flowlet-bundle.ts checkedBundle),
//   whoever wrote them: the person or the AI (modules/ai/flowlet-builder.ts).
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { all, audit, id, lockFor, one, run, transaction } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { writeZip } from "@/modules/platform/zip-write";
import { requireModuleIn } from "@/modules/feature-modules/workspace-modules";
import { signValue, validSignature } from "@/modules/platform/secret-box";
import { writeUpload } from "@/modules/platform/storage";
import { MANIFEST_FILE, validatePluginSettings } from "@/modules/shared/plugin-protocol";
import { BUNDLE_LIMITS, bundleType, checkedBundle, type Bundle } from "./flowlet-bundle";
import { starterFiles } from "./flowlet-starter";
import { blockSources, isNetworkGrant, recordQuerySchema } from "@/modules/shared/flowlet-manifest";
import { bindingSchema } from "@/modules/shared/flowlet-bindings";
import {
  MAX_FLOWLET_VERSIONS,
  PLUGIN_COUNT,
  boundSource,
  bundleFiles,
  cacheBundle,
  canCreateFlowlets,
  extensionOrigin,
  flowletPolicy,
  flowletFileResponse,
  flowletsOn,
  forgetBundle,
  framing,
  manifestOf,
  notFound,
  queryRecords,
  requireFlowletRow,
  requireFlowlets,
  requireManager,
  sdkBase,
  served,
  storageKey,
  versionOf,
  type FlowletRow,
  type VersionRow,
} from "./flowlets";
import type { Identity } from "@/modules/shared/types";

const uuid = z.uuid();
const sha = z.string().regex(/^[0-9a-f]{64}$/);
export const DRAFT_TOKEN_MS = 5 * 60_000;
// Flowlets a person has begun and not published yet, per workspace.
export const MAX_UNPUBLISHED = 5;
const NOTE_MAX = 500;
// Text files the editor opens; larger ones are listed only.
const TEXT_FILE = /\.(html?|m?js|css|json|map|txt|md|svg)$/i;
const TEXT_BYTES = 512 * 1024;

// ---- Who ----

function requirePerson(user: Identity) {
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
}
async function requireCreateRight(user: Identity, workspaceId: string) {
  if (!(await canCreateFlowlets(user, workspaceId)))
    throw new HttpError(403, "Flowlets erstellen dürfen die Eigentümer und Gruppen mit dem Recht „Flowlets erstellen“.");
}
export async function requireFlowletEditor(user: Identity, pluginId: Parameters<typeof requireFlowletRow>[0]) {
  requirePerson(user);
  await requireFlowlets();
  const row = await requireFlowletRow(pluginId);
  // Not published yet: it exists for its author alone.
  if (!row.active_version && row.created_by !== user.id) throw new HttpError(404, "Flowlet nicht gefunden.");
  await requireManager(user, row);
  await requireCreateRight(user, row.workspace_id);
  await requireModuleIn("marketplace", row.workspace_id);
  if (row.blocked) throw new HttpError(403, "Dieses Flowlet ist von der Administration gesperrt.");
  return row;
}
// Which of a page's Flowlets this person may open in the editor (the
// "Edit" at a block).
export async function editableFlowlets(user: Identity, workspaceId: string) {
  if (user.demo || user.apiScope || !(await canCreateFlowlets(user, workspaceId))) return () => false;
  const owner = (await one<{ role: string }>("SELECT role FROM members WHERE workspace_id=? AND user_id=?", workspaceId, user.id))?.role === "owner";
  return (createdBy: string | null) => owner || createdBy === user.id;
}

// ---- Files ----

const draftsOf = (pluginId: string, userId: string) => all<VersionRow>("SELECT * FROM plugin_versions WHERE plugin_id=? AND draft_by=? ORDER BY created_at DESC", pluginId, userId);
const currentDraft = async (pluginId: string, userId: string) => (await draftsOf(pluginId, userId))[0] ?? null;
// The draft the person has in front of them; saved elsewhere meanwhile
// (another tab, the AI): 409 instead of overwriting or publishing it blindly.
async function requireDraft(user: Identity, row: FlowletRow, hash: string) {
  const draft = await currentDraft(row.id, user.id);
  if (!draft) throw new HttpError(404, "Entwurf nicht gefunden.");
  if (draft.hash !== hash) throw new HttpError(409, "Der Entwurf wurde inzwischen an anderer Stelle geändert.");
  return draft;
}
// Before the work of saving: storeDraft checks it again under the lock.
export async function expectDraft(user: Identity, row: FlowletRow, expect: string | null) {
  if (((await currentDraft(row.id, user.id))?.hash ?? null) !== expect) throw new HttpError(409, "Der Entwurf wurde inzwischen an anderer Stelle geändert.");
}
// The files of the person's draft or of a published version.
async function filesOf(user: Identity, row: FlowletRow, hash: string) {
  const draft = await currentDraft(row.id, user.id);
  const mine = draft?.hash === hash;
  if (!mine && !(await versionOf(row.id, hash))) throw new HttpError(404, "Version nicht gefunden.");
  const files = await bundleFiles(hash, mine);
  if (!files) throw new HttpError(404, "Version nicht gefunden.");
  return files;
}
const fileName = z.string().min(1).max(900);
export const draftFilesSchema = z
  .array(
    z.union([
      z.object({ path: fileName, text: z.string().max(BUNDLE_LIMITS.fileBytes) }).strict(),
      z.object({ path: fileName, base64: z.string().max(Math.ceil(BUNDLE_LIMITS.fileBytes / 3) * 4 + 4).regex(/^[A-Za-z0-9+/]*={0,2}$/) }).strict(),
      // Unchanged since `base` (pictures, fonts), under the same or a new name.
      z.object({ path: fileName, from: fileName }).strict(),
    ]),
  )
  .min(1)
  .max(BUNDLE_LIMITS.files);
export async function draftFileMap(user: Identity, row: FlowletRow, entries: z.infer<typeof draftFilesSchema>, base: string | null) {
  const before = base && entries.some((e) => "from" in e) ? await filesOf(user, row, base) : null;
  const files = new Map<string, Buffer>();
  for (const entry of entries) {
    if (files.has(entry.path)) throw new HttpError(400, `Die Datei gibt es doppelt: ${entry.path.slice(0, 120)}`);
    const bytes = "text" in entry ? Buffer.from(entry.text, "utf8") : "base64" in entry ? Buffer.from(entry.base64, "base64") : before?.get(entry.from);
    if (!bytes) throw new HttpError(400, `Die Datei fehlt: ${entry.path.slice(0, 120)}`);
    files.set(entry.path, bytes);
  }
  return files;
}
async function zipOf(files: Map<string, Buffer>) {
  const zip = await writeZip(files);
  if (zip.length > BUNDLE_LIMITS.zipBytes) throw new HttpError(413, "Das Flowlet-Paket darf höchstens 5 MB groß sein.");
  return zip;
}
const fileList = (files: Map<string, Buffer>) => JSON.stringify([...files].map(([path, bytes]) => ({ path, size: bytes.length })));
export function textOf(path: string, bytes: Buffer): string | null {
  if (!TEXT_FILE.test(path) || bytes.length > TEXT_BYTES) return null;
  const text = bytes.toString("utf8");
  return Buffer.from(text, "utf8").equals(bytes) ? text : null;
}

// ---- Opening ----

// What the editor shows: the person's draft, else the active version – or
// the version named (to go on from an older one). Reading changes nothing.
export async function flowletEditorState(user: Identity, input: { pluginId: unknown; version?: unknown }) {
  const row = await requireFlowletEditor(user, input.pluginId);
  const draft = await currentDraft(row.id, user.id);
  const base = input.version ? sha.parse(input.version) : (draft?.hash ?? row.active_version);
  if (!base) throw new HttpError(404, "Entwurf nicht gefunden.");
  const files = await filesOf(user, row, base);
  const published = await all<VersionRow>("SELECT * FROM plugin_versions WHERE plugin_id=? AND draft_by IS NULL", row.id);
  const active = published.find((v) => v.hash === row.active_version);
  return {
    pluginId: row.id,
    workspaceId: row.workspace_id,
    draft: draft ? { hash: draft.hash, source: draft.source, savedAt: draft.created_at } : null,
    base,
    // `sum` tells changed files from equal ones.
    files: [...files].map(([path, bytes]) => ({ path, size: bytes.length, text: textOf(path, bytes), sum: createHash("sha256").update(bytes).digest("hex").slice(0, 16) })).sort((a, b) => a.path.localeCompare(b.path)),
    active: active ? { hash: active.hash, version: manifestOf(active).version, grants: manifestOf(active).grants } : null,
    // Version numbers taken already.
    published: published.map((v) => manifestOf(v).version),
  };
}

// ---- Saving ----

// Stores the files as the person's draft of the Flowlet, in place of the one
// they had. `expect`: that one's name (null: none), see requireDraft.
export async function storeDraft(user: Identity, row: FlowletRow, files: Map<string, Buffer>, expect: string | null, source: "editor" | "ai") {
  const bundle = checkedBundle(files);
  const zip = await zipOf(bundle.files);
  const hash = createHash("sha256").update(randomBytes(32)).digest("hex");
  await writeUpload(storageKey(hash), zip);
  try {
    const old = await transaction(async () => {
      await lockFor(`plugins:${row.workspace_id}`);
      await requireFlowletEditor(user, row.id);
      const before = await draftsOf(row.id, user.id);
      if ((before[0]?.hash ?? null) !== expect) throw new HttpError(409, "Der Entwurf wurde inzwischen an anderer Stelle geändert.");
      await run("DELETE FROM plugin_versions WHERE plugin_id=? AND draft_by=?", row.id, user.id);
      await insertDraft(row.id, hash, bundle, user.id, before[0]?.source === "ai" ? "ai" : source);
      return before.map((v) => v.hash);
    }, user);
    for (const previous of old) await forgetBundle(previous);
  } catch (error) {
    await forgetBundle(hash);
    throw error;
  }
  cacheBundle(hash, bundle);
  return hash;
}
async function insertDraft(pluginId: string, hash: string, bundle: Bundle, userId: string, source: string) {
  await run(
    "INSERT INTO plugin_versions(plugin_id,hash,manifest,files,size,created_by,created_at,draft_by,source) VALUES(?,?,?,?,?,?,?,?,?)",
    pluginId,
    hash,
    JSON.stringify(bundle.manifest),
    fileList(bundle.files),
    bundle.size,
    userId,
    Date.now(),
    userId,
    source,
  );
}
const draftInput = z.object({ pluginId: uuid, files: draftFilesSchema, base: sha.nullable().default(null), expect: sha.nullable() });
export async function saveDraft(user: Identity, input: Parameters<typeof draftInput.parse>[0]) {
  const b = draftInput.parse(input);
  const row = await requireFlowletEditor(user, b.pluginId);
  await expectDraft(user, row, b.expect);
  const hash = await storeDraft(user, row, await draftFileMap(user, row, b.files, b.base), b.expect, "editor");
  await audit(user.id, "flowlet.draft", row.id, hash);
  return await flowletEditorState(user, { pluginId: row.id });
}
const newDraftInput = z.object({ workspaceId: uuid, name: z.string().trim().min(1).max(60) });
// A new Flowlet with the starter's files, for its author alone until it is
// published.
export async function createDraftFlowlet(user: Identity, input: Parameters<typeof newDraftInput.parse>[0]) {
  const b = newDraftInput.parse(input);
  requirePerson(user);
  await requireFlowlets();
  await requireModuleIn("marketplace", b.workspaceId);
  await requireCreateRight(user, b.workspaceId);
  const bundle = checkedBundle(starterFiles(b.name));
  const hash = createHash("sha256").update(randomBytes(32)).digest("hex");
  await writeUpload(storageKey(hash), await zipOf(bundle.files));
  const pluginId = id();
  try {
    await transaction(async () => {
      await lockFor(`plugins:${b.workspaceId}`);
      await requireCreateRight(user, b.workspaceId);
      const begun = await one<{ n: number }>("SELECT count(*) n FROM plugins WHERE workspace_id=? AND kind='bundle' AND active_version IS NULL AND created_by=?", b.workspaceId, user.id);
      if ((begun?.n || 0) >= MAX_UNPUBLISHED) throw new HttpError(409, "Du hast schon 5 Flowlets, die noch nicht veröffentlicht sind. Veröffentliche oder verwirf zuerst eines davon.");
      const now = Date.now();
      await run(
        "INSERT INTO plugins(id,workspace_id,url,origin,manifest,permissions,settings,enabled,public,created_by,created_at,updated_at,kind,active_version) VALUES(?,?,?,?,?,?,?,1,0,?,?,?,'bundle',NULL)",
        pluginId,
        b.workspaceId,
        `flowlet:${pluginId}`,
        "",
        // Its name and content belong to the draft until it is published.
        "{}",
        "[]",
        "{}",
        user.id,
        now,
        now,
      );
      await insertDraft(pluginId, hash, bundle, user.id, "editor");
    }, user);
  } catch (error) {
    await forgetBundle(hash);
    throw error;
  }
  await audit(user.id, "flowlet.draft", pluginId, hash);
  return await flowletEditorState(user, { pluginId });
}
// The person's Flowlets that are not published yet and their open drafts,
// for the settings.
export async function myDrafts(user: Identity, workspaceId: string) {
  if (user.demo || user.apiScope || !(await flowletsOn()) || !(await canCreateFlowlets(user, workspaceId))) return [];
  const rows = await all<VersionRow & { active_version: string | null }>(
    "SELECT v.*,p.active_version FROM plugin_versions v JOIN plugins p ON p.id=v.plugin_id WHERE p.workspace_id=? AND p.blocked=0 AND v.draft_by=? ORDER BY v.created_at DESC",
    workspaceId,
    user.id,
  );
  return rows.map((v) => ({ pluginId: v.plugin_id, name: manifestOf(v).name, savedAt: v.created_at, published: !!v.active_version }));
}

// ---- Discarding ----

const draftOf = z.object({ pluginId: uuid });
// Also without the right to create meanwhile: it is the person's own.
export async function deleteDraft(user: Identity, input: Parameters<typeof draftOf.parse>[0]) {
  requirePerson(user);
  const b = draftOf.parse(input);
  const row = await requireFlowletRow(b.pluginId);
  const drafts = await draftsOf(row.id, user.id);
  if (!drafts.length) throw new HttpError(404, "Entwurf nicht gefunden.");
  await dropDrafts(drafts);
  await audit(user.id, "flowlet.draft.delete", row.id, "");
  return { ok: true, gone: !row.active_version };
}
async function dropDrafts(drafts: VersionRow[]) {
  await transaction(async () => {
    for (const draft of drafts) {
      await run("DELETE FROM plugin_versions WHERE plugin_id=? AND hash=? AND draft_by IS NOT NULL", draft.plugin_id, draft.hash);
      // Never published: nothing is left of the Flowlet.
      await run("DELETE FROM plugins WHERE id=? AND kind='bundle' AND active_version IS NULL AND NOT EXISTS(SELECT 1 FROM plugin_versions v WHERE v.plugin_id=plugins.id)", draft.plugin_id);
    }
  });
  for (const draft of drafts) await forgetBundle(draft.hash);
}
// With the account (modules/auth/account-deletion.ts).
export async function deleteDraftsOf(userId: string) {
  await dropDrafts(await all<VersionRow>("SELECT * FROM plugin_versions WHERE draft_by=?", userId));
}

// ---- Publishing ----

const publishInput = z.object({
  pluginId: uuid,
  hash: sha,
  note: z.string().trim().max(NOTE_MAX).default(""),
  version: z.string().trim().max(50).optional(),
  activate: z.boolean().default(true),
});
// The draft the person looked at (`hash`) becomes a version of the
// workspace, named by the SHA-256 of its files, with a note. Its
// permissions wait for their approval in the blocks as for any version.
export async function publishDraft(user: Identity, input: Parameters<typeof publishInput.parse>[0]) {
  const b = publishInput.parse(input);
  const row = await requireFlowletEditor(user, b.pluginId);
  const draft = await requireDraft(user, row, b.hash);
  const files = new Map((await bundleFiles(draft.hash, true)) ?? []);
  if (!files.size) throw new HttpError(404, "Entwurf nicht gefunden.");
  if (b.version && b.version !== manifestOf(draft).version) {
    const manifest = z.looseObject({}).parse(JSON.parse(files.get(MANIFEST_FILE)!.toString("utf8")));
    files.set(MANIFEST_FILE, Buffer.from(JSON.stringify({ ...manifest, version: b.version }, null, 2) + "\n", "utf8"));
  }
  const bundle = checkedBundle(files);
  await writeUpload(storageKey(bundle.hash), await zipOf(bundle.files));
  let done = false;
  try {
    await transaction(async () => {
      await lockFor(`plugins:${row.workspace_id}`);
      const now = await requireFlowletEditor(user, row.id);
      await requireDraft(user, now, b.hash);
      const published = await all<VersionRow>("SELECT * FROM plugin_versions WHERE plugin_id=? AND draft_by IS NULL", row.id);
      if (published.some((v) => v.hash === bundle.hash)) throw new HttpError(409, "Diese Version gibt es schon.");
      if (published.some((v) => manifestOf(v).version === bundle.manifest.version)) throw new HttpError(409, "Diese Versionsnummer gibt es schon. Wähle eine neue.");
      if (published.length >= MAX_FLOWLET_VERSIONS) throw new HttpError(409, "Höchstens 50 Versionen je Flowlet.");
      if (!now.active_version && ((await one<{ n: number }>(PLUGIN_COUNT, row.workspace_id))?.n || 0) >= 50)
        throw new HttpError(409, "Höchstens 50 Block-Erweiterungen je Arbeitsbereich.");
      await run(
        "INSERT INTO plugin_versions(plugin_id,hash,manifest,files,size,created_by,created_at,note,source) VALUES(?,?,?,?,?,?,?,?,?)",
        row.id,
        bundle.hash,
        JSON.stringify(bundle.manifest),
        fileList(bundle.files),
        bundle.size,
        user.id,
        Date.now(),
        b.note,
        draft.source,
      );
      await run("DELETE FROM plugin_versions WHERE plugin_id=? AND draft_by=?", row.id, user.id);
      // The first version is active at once, as with an upload.
      if (b.activate || !now.active_version)
        await run("UPDATE plugins SET active_version=?,manifest=?,updated_at=? WHERE id=?", bundle.hash, JSON.stringify(bundle.manifest), Date.now(), row.id);
      await audit(user.id, "flowlet.publish", row.id, `${bundle.manifest.name} ${bundle.manifest.version} ${bundle.hash}`);
    }, user);
    done = true;
  } finally {
    await forgetBundle(done ? draft.hash : bundle.hash);
  }
  return { id: row.id, hash: bundle.hash, version: bundle.manifest.version };
}

// ---- Preview ----

const tokenData = (author: string, pluginId: string, hash: string, ends: number) => JSON.stringify([author, pluginId, hash, ends]);
const signToken = (author: string, pluginId: string, hash: string, ends: number) => `${ends.toString(36)}.${signValue("flowlet-draft", tokenData(author, pluginId, hash, ends))}`;
function validToken(token: string, author: string, pluginId: string, hash: string, now = Date.now()) {
  const match = /^([0-9a-z]{1,12})\.([\w-]{20,64})$/.exec(token);
  const ends = match ? parseInt(match[1], 36) : 0;
  return !!match && ends > now && ends <= now + DRAFT_TOKEN_MS && validSignature("flowlet-draft", tokenData(author, pluginId, hash, ends), match[2]);
}
const previewInput = z.object({ pluginId: uuid, hash: sha });
// The draft as the editor's preview loads it (modules/flowlets/ui/flowlet-block.ts):
// signed addresses, every permission it asks for except the network – the
// records are samples until the author binds a database, and what the
// server does for it is draftRecords alone.
export async function previewDraft(user: Identity, input: Parameters<typeof previewInput.parse>[0]) {
  const b = previewInput.parse(input);
  const row = await requireFlowletEditor(user, b.pluginId);
  const manifest = manifestOf(await requireDraft(user, row, b.hash));
  const none: string[] = [];
  const ends = Date.now() + DRAFT_TOKEN_MS;
  const base = `${extensionOrigin() ?? ""}/ext/draft/${signToken(user.id, row.id, b.hash, ends)}/${row.id}/${b.hash}/`;
  return {
    id: row.id,
    kind: "bundle" as const,
    name: manifest.name,
    version: manifest.version,
    permissions: [],
    size: manifest.size,
    settings: validatePluginSettings(manifest, {}),
    hash: b.hash,
    blocks: manifest.blocks.map((block) => ({
      type: block.type,
      label: block.label,
      icon: block.icon || "",
      description: block.description || "",
      entry: base + (block.entry || manifest.entry),
      dataSources: blockSources(manifest, block.type),
    })),
    dataSources: manifest.dataSources,
    consent: { requested: manifest.grants, approved: manifest.grants.filter((g) => !isNetworkGrant(g)), wider: none, network: none },
    sdk: sdkBase(),
  };
}
const draftRecordsInput = z.object({ pluginId: uuid, hash: sha, source: z.string().max(40), binding: bindingSchema, query: recordQuerySchema.default({}) });
// Records of a database the author bound in the preview: read only, with
// their own rights. Changing or creating is not possible with a draft.
export async function draftRecords(user: Identity, input: Parameters<typeof draftRecordsInput.parse>[0]) {
  const b = draftRecordsInput.parse(input);
  const row = await requireFlowletEditor(user, b.pluginId);
  const manifest = manifestOf(await requireDraft(user, row, b.hash));
  if (!manifest.grants.includes("records.read")) throw new HttpError(403, "Dieses Flowlet hat die Berechtigung records.read nicht.");
  return await queryRecords(user, await boundSource(user, row, manifest, b.source, b.binding), b.query);
}
// Every file under /ext/ (app/ext/[...path]/route.ts): somebody's draft, only
// with the signed token its author fetched, else a published version or the SDK.
export async function extensionFileResponse(req: Request, path: string[]): Promise<Response> {
  if (path[0] !== "draft") return await flowletFileResponse(req, path);
  const { origin, ancestors } = framing(req);
  return await draftFileResponse(req, path.slice(1), origin, ancestors);
}
// GET /ext/draft/<token>/<flowlet>/<draft>/<path…>. Every refusal looks the same.
async function draftFileResponse(req: Request, path: string[], origin: string, ancestors: string[]): Promise<Response> {
  const [token, pluginId, hash] = path;
  if (path.length < 4 || !uuid.safeParse(pluginId).success || !sha.safeParse(hash).success) return notFound();
  if (/^(document|embed|object)$/i.test(req.headers.get("sec-fetch-dest") || "")) return notFound();
  const file = path.slice(3).join("/");
  const type = bundleType(file);
  if (!type) return notFound();
  const draft = await one<VersionRow>("SELECT * FROM plugin_versions WHERE plugin_id=? AND hash=? AND draft_by IS NOT NULL", pluginId, hash);
  if (!draft?.draft_by || !validToken(token, draft.draft_by, pluginId, hash)) return notFound();
  // Rights lost meanwhile, a blocked Flowlet, the module switched off: the
  // token does not outlive them.
  const author = await one<{ id: string; disabled: number }>("SELECT id,disabled FROM users WHERE id=?", draft.draft_by);
  if (!author || author.disabled) return notFound();
  try {
    await requireFlowletEditor({ id: author.id, name: "", email: "", groups: [], isAdmin: false, disabled: 0, created_at: "" }, pluginId);
  } catch (error) {
    if (error instanceof HttpError) return notFound();
    throw error;
  }
  const bytes = (await bundleFiles(hash, true))?.get(file);
  if (!bytes) return notFound();
  const own = `${origin}/ext/draft/${token}/${pluginId}/${hash}/`;
  return served(bytes, type, flowletPolicy(origin, pluginId, hash, [], ancestors, own), "no-store", req.method === "HEAD");
}
