// JSON export and import of a workflow (docs/specs/workflows.md §11.4):
//
//   export  { format, version, exportedAt, source: {instance, workspace},
//             graph, references: {<id>: {kind, title, fields?, …}} }
//           – the draft for editors, the active version for readers; never
//           runs, credentials (only name, kind and host as a reference to
//           link again), webhook addresses or inbound tokens.
//   import  a new workflow page (or the draft of an existing, empty one) –
//           always a draft, never active. References are matched by id (the
//           same workspace), by title, or by the mapping the person chose;
//           what is left is cleared and listed as `unresolved`. A preview
//           answers what would be unresolved without writing anything.
//
// The file may come from anywhere: it is parsed with the graph schema (1 MB,
// the format version), every mapped id is checked against what the
// importing person may read, and nothing in it runs before a person
// activates the draft.
import type { CommandRunner } from "@/modules/platform/command-runner";
import { errorMessage } from "@/modules/platform/error-message";
import { z } from "zod";
import { and, eq, notExists, sql } from "drizzle-orm";
import { all, audit, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { inboundAddressesTable } from "@/modules/platform/db-schema/inbound-addresses";
import { membersTable } from "@/modules/platform/db-schema/members";
import { rowTemplatesTable } from "@/modules/platform/db-schema/row-templates";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workflowsTable } from "@/modules/platform/db-schema/workflows";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { workflowCredentialsTable } from "./db-schema/workflow-credentials";
import { workflowVersionsTable } from "./db-schema/workflow-versions";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole } from "@/modules/workspaces/permissions";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import type { Field, Identity, Page } from "@/modules/shared/types";
import { bookingTriggers } from "./booking-triggers";
import { GRAPH_FORMAT, GRAPH_LIMITS, GRAPH_VERSION, parseGraph, type WorkflowGraph, type WorkflowNode } from "./graph";
import { draftOf, replaceDraft, requireWorkflow } from "./store";
import { databaseFields } from "./nodes/data";
import { workflowChatHooks } from "@/modules/notifications/webhooks";

// The properties of a database the person reads.
async function readableFields(user: Identity, page: Page): Promise<Field[]> {
  const fields = await databaseFields(page.id);
  const hidden = await hiddenFieldsFor(user, page, fields);
  return fields.filter((f) => !hidden.has(f.id));
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export const referenceKinds = ["page", "database", "person", "chatHook", "address", "credential", "template", "tag", "flowlet"] as const;
const referenceSchema = z.object({
  kind: z.enum(referenceKinds),
  title: z.string().max(500).default(""),
  pageKind: z.string().max(30).optional(),
  fields: z.array(z.object({ id: z.string().max(100), name: z.string().max(200), type: z.string().max(30) })).max(500).optional(),
  host: z.string().max(300).optional(),
  credentialKind: z.string().max(20).optional(),
});
export type WorkflowReference = z.infer<typeof referenceSchema>;
export const workflowExportSchema = z.object({
  format: z.literal(GRAPH_FORMAT),
  version: z.number().int().min(1),
  exportedAt: z.string().max(40).optional(),
  source: z.object({ instance: z.string().max(500).optional(), workspace: z.object({ id: z.string().max(100), name: z.string().max(500) }).partial().optional() }).partial().optional(),
  title: z.string().max(500).optional(),
  graph: z.unknown(),
  references: z.record(z.string().max(100), referenceSchema).default({}),
});
export type WorkflowExport = z.infer<typeof workflowExportSchema>;

/* ---------- Where ids sit in a graph ---------- */

type Walk = (value: string, at: { node: string; type: string; key: string }) => string;
type Config = WorkflowNode["config"];
const isText = (value: Config[string]): value is string => z.util.getParsedType(value) === "string";

// Every string of the configuration (and the keys of `values`, which are
// property ids), with the node it belongs to.
function mapConfig(config: Config, text: (value: string, key: string) => string, fieldKey: (id: string) => string): Config {
  function entries(fields: Config, key: string): Config {
    return Object.fromEntries(Object.entries(fields).map(([k, value]) => [key === "values" ? fieldKey(k) : k, walk(value, k)]));
  }
  function walk(value: Config[string], key: string): Config[string] {
    if (isText(value)) return text(value, key);
    if (Array.isArray(value)) return value.map((item) => walk(item, key));
    if (z.util.isObject(value)) return entries(value, key);
    return value;
  }
  return entries(config, "");
}
function mapStrings(graph: WorkflowGraph, fn: Walk): WorkflowGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((n) => {
      const text = (value: string, key: string) => fn(value, { node: n.id, type: n.type, key });
      return { ...n, config: mapConfig(n.config, text, (id) => text(id, "values.key")) };
    }),
  };
}
const idsIn = (graph: WorkflowGraph) => {
  const out = new Set<string>();
  mapStrings(graph, (s, at) => {
    // Booking pages and appointment types: ownBookings.
    if (at.type.startsWith("trigger.booking.")) return s;
    for (const m of s.matchAll(UUID)) out.add(m[0].toLowerCase());
    return s;
  });
  return out;
};
// A booking trigger (#1657) follows a page the person manages here, else their
// own; of the types only those of that page.
async function ownBookings(user: Identity, workspaceId: string, graph: WorkflowGraph): Promise<WorkflowGraph> {
  if (!graph.nodes.some((n) => n.type.startsWith("trigger.booking."))) return graph;
  const pages = await bookingTriggers().pages(user, workspaceId);
  return {
    ...graph,
    nodes: graph.nodes.map((n) => {
      if (!n.type.startsWith("trigger.booking.")) return n;
      const wanted = isText(n.config.team) ? n.config.team : "";
      const team = pages.some((p) => p.id === wanted) ? wanted : "";
      const known = wanted === team ? (pages.find((p) => p.id === team)?.types ?? []) : [];
      const types = Array.isArray(n.config.types) ? n.config.types : [];
      return { ...n, config: { ...n.config, team, types: types.filter((id) => known.some((t) => t.id === id)) } };
    }),
  };
}
// Ids of chat webhooks, credentials and inbound addresses (not always UUIDs).
// `flowlet`: a Flowlet of the workspace (#1318).
const KEYED = { webhook: "chatHook", credential: "credential", address: "address", flowlet: "flowlet" } as const;
const keyedIds = (graph: WorkflowGraph) => {
  const out = new Map<string, "chatHook" | "credential" | "address" | "flowlet">();
  for (const n of graph.nodes)
    for (const [key, kind] of Object.entries(KEYED)) {
      const v = n.config[key];
      if (isText(v) && v) out.set(v, kind);
    }
  return out;
};

// Property ids sit in these places: the keys of `values`, `field`, `fields`
// of the record trigger, `left` of "Find", `sort.field`, "field:<id>"
// recipients and placeholders "….record.fields.<id>" / "….fields.<id>".
function mapFieldIds(graph: WorkflowGraph, map: Map<string, string>, drop: Set<string>, seen?: Set<string>): WorkflowGraph {
  if (!map.size && !drop.size && !seen) return graph;
  const sub = (id: string) => (seen?.add(id), map.get(id) ?? (drop.has(id) ? "" : id));
  const placeholder = (s: string) => s.replace(/(\.fields\.)([A-Za-z0-9_-]+)/g, (m, pre: string, id: string) => (seen?.add(id), map.has(id) ? pre + map.get(id) : m));
  return {
    ...graph,
    nodes: graph.nodes.map((n) => {
      const c = structuredClone(n.config);
      if (z.util.isObject(c.values) || Array.isArray(c.values))
        c.values = Object.fromEntries(Object.entries(c.values).map(([k, v]) => [sub(k), v] as const).filter(([k]) => k));
      if (isText(c.field)) c.field = sub(c.field);
      // A Flowlet action's mapping: its property → the database's.
      if (n.type === "action.flowlet.run" && z.util.isObject(c.properties))
        c.properties = Object.fromEntries(Object.entries(c.properties).map(([k, v]) => [k, sub(String(v))] as const).filter(([, v]) => v));
      if (Array.isArray(c.fields) && n.type === "trigger.record.changed")
        c.fields = c.fields.map((field) => isText(field) ? sub(field) : field).filter(Boolean);
      if (z.util.isObject(c.sort) && isText(c.sort.field)) c.sort.field = sub(c.sort.field);
      if (n.type === "action.record.find") {
        const walk = (group: Config[string]) => {
          if (!z.util.isObject(group) || !group.rules || isText(group.rules)) return;
          if (!Array.isArray(group.rules)) {
            const kind = z.util.getParsedType(group.rules);
            const description = kind === "object" ? kind : `${kind} ${String(group.rules)}`;
            throw new TypeError(`${description} is not iterable (cannot read property Symbol(Symbol.iterator))`);
          }
          for (const rule of group.rules) {
            if (rule == null) throw new TypeError(`Cannot read properties of ${rule} (reading 'kind')`);
            if (!z.util.isObject(rule)) continue;
            if (rule.kind === "group") walk(rule);
            else if (isText(rule.left)) rule.left = sub(rule.left);
          }
        };
        walk(c.filter);
      }
      for (const key of ["to", "approvers"]) {
        const recipients = c[key];
        if (Array.isArray(recipients)) c[key] = recipients.map((recipient) => {
          if (!isText(recipient) || !recipient.startsWith("field:")) return recipient;
          const id = sub(recipient.slice(6));
          return id ? `field:${id}` : "";
        }).filter((x) => x !== "");
      }
      return { ...n, config: mapConfig(c, placeholder, (id) => id) };
    }),
  };
}

// The property ids a graph names (in the places mapFieldIds knows).
function usedFieldIds(graph: WorkflowGraph): Set<string> {
  const seen = new Set<string>();
  mapFieldIds(graph, new Map(), new Set(), seen);
  return seen;
}

const flowletName = z.object({ name: z.string().catch("") });
// The Flowlets of a workspace by name (every member sees them in the settings).
async function workspaceFlowlets(workspaceId: string) {
  const rows = await all<{ id: string; manifest: string }>("SELECT id,manifest FROM plugins WHERE workspace_id=? AND kind='bundle' ORDER BY created_at,id", workspaceId);
  return rows.map((r) => ({ id: r.id, name: flowletName.parse(JSON.parse(r.manifest)).name }));
}

/* ---------- Export ---------- */

export async function exportWorkflow(user: Identity, pageId: string): Promise<WorkflowExport> {
  const page = await requireWorkflow(user, pageId);
  const role = await pageRole(user, page);
  const editor = (role === "editor" || role === "owner") && user.apiScope !== "read";
  const [wf] = await orm.select({ active_version_id: workflowsTable.active_version_id }).from(workflowsTable).where(eq(workflowsTable.page_id, page.id)).limit(1);
  const v = workflowVersionsTable;
  const [version] = wf?.active_version_id ? await orm.select({ graph: v.graph }).from(v).where(eq(v.id, wf.active_version_id)).limit(1) : [];
  // Editors export the draft, readers what runs.
  let graph: WorkflowGraph | null = editor ? await draftOf(page) : version ? parseGraph(JSON.parse(version.graph)) : null;
  if (!graph) throw new HttpError(404, "Dieser Workflow wurde noch nicht aktiviert.");
  const references: Record<string, WorkflowReference> = {};
  for (const ref of idsIn(graph)) {
    // raw: a whole-row read of the page (Page), as other modules read it
    const p = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", ref);
    if (p && p.workspace_id === page.workspace_id) {
      // Titles only of what the person may read.
      const readable = !!(await pageRole(user, p));
      if (p.kind === "database")
        references[ref] = { kind: "database", title: readable ? p.title : "", ...(readable && { fields: (await readableFields(user, p)).map((f) => ({ id: f.id, name: f.name, type: f.type })) }) };
      else references[ref] = { kind: "page", title: readable ? p.title : "", pageKind: p.kind };
      continue;
    }
    const [person] = await orm
      .select({ name: usersTable.name })
      .from(membersTable)
      .innerJoin(usersTable, eq(usersTable.id, membersTable.user_id))
      .where(and(eq(membersTable.workspace_id, page.workspace_id), eq(membersTable.user_id, ref)))
      .limit(1);
    if (person) {
      references[ref] = { kind: "person", title: person.name };
      continue;
    }
    const [template] = await orm.select({ name: rowTemplatesTable.name, page_id: rowTemplatesTable.page_id }).from(rowTemplatesTable).where(eq(rowTemplatesTable.id, ref)).limit(1);
    if (template) {
      // raw: a whole-row read of the page (Page), as other modules read it
      const of = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", template.page_id);
      references[ref] = { kind: "template", title: of && of.workspace_id === page.workspace_id && (await pageRole(user, of)) ? template.name : "" };
    }
  }
  const hooks = new Map((await workflowChatHooks(page.workspace_id)).map((h) => [h.id, h]));
  for (const [ref, kind] of keyedIds(graph)) {
    if (kind === "chatHook") references[ref] = { kind, title: hooks.get(ref)?.host || "", host: hooks.get(ref)?.host };
    if (kind === "address") {
      const i = inboundAddressesTable;
      const [a] = await orm
        .select({ label: i.label })
        .from(i)
        .where(and(eq(i.id, ref), eq(i.workspace_id, page.workspace_id)))
        .limit(1);
      references[ref] = { kind, title: a?.label || "" };
    }
    if (kind === "flowlet") references[ref] = { kind, title: (await workspaceFlowlets(page.workspace_id)).find((f) => f.id === ref)?.name || "" };
    if (kind === "credential") {
      // Name, kind and host to link again – never the secret.
      const t = workflowCredentialsTable;
      const [c] = await orm
        .select({ name: t.name, kind: t.kind, host: t.host })
        .from(t)
        .where(and(eq(t.id, ref), eq(t.page_id, page.id)))
        .limit(1);
      references[ref] = { kind, title: c?.name || "", credentialKind: c?.kind, host: c?.host };
    }
  }
  const [ws] = await orm.select({ id: workspacesTable.id, name: workspacesTable.name }).from(workspacesTable).where(eq(workspacesTable.id, page.workspace_id)).limit(1);
  return {
    format: GRAPH_FORMAT,
    version: GRAPH_VERSION,
    exportedAt: new Date().toISOString(),
    source: { instance: appUrl(), workspace: ws ? { id: ws.id, name: ws.name } : undefined },
    title: page.title,
    graph,
    references,
  };
}

/* ---------- Import ---------- */

export type Unresolved = { id: string; kind: WorkflowReference["kind"] | "field"; title: string; of?: string; types?: string[] };

// The references of an export matched in `workspaceId` for `user`: the
// person's choice (`mapping`) first, then the same id, then the title.
export async function resolveReferences(user: Identity, workspaceId: string, data: WorkflowExport, mapping: Record<string, string> = {}) {
  const graph = await ownBookings(user, workspaceId, parseGraph(data.graph));
  const map = new Map<string, string>();
  const unresolved: Unresolved[] = [];
  // raw: a whole-row read of the pages (Page), as other modules read them
  const pages = await all<Page>("SELECT * FROM pages WHERE workspace_id=? AND deleted_at IS NULL AND kind<>'workflow'", workspaceId);
  const readable = async (p: Page | undefined) => !!p && p.workspace_id === workspaceId && !!(await pageRole(user, p));
  const m = membersTable;
  const g = workspaceGuestsTable;
  const members = await orm
    .select({ id: usersTable.id, name: usersTable.name })
    .from(m)
    .innerJoin(usersTable, eq(usersTable.id, m.user_id))
    .where(and(eq(m.workspace_id, workspaceId), notExists(orm.select({ one: sql`1` }).from(g).where(and(eq(g.workspace_id, m.workspace_id), eq(g.user_id, m.user_id))))));
  const hooks = await workflowChatHooks(workspaceId);
  const refs = { ...data.references };
  // Ids in the graph the file says nothing about: matched by id only.
  const keyed = keyedIds(graph);
  for (const id of idsIn(graph)) if (!refs[id] && keyed.get(id) !== "flowlet") refs[id] = { kind: "page", title: "" };
  for (const [id, kind] of keyed) if (!refs[id]) refs[id] = { kind, title: "" };
  for (const [old, ref] of Object.entries(refs)) {
    const chosen = mapping[old];
    const byTitle = (list: Page[]) => (ref.title ? list.find((p) => p.title.trim().toLowerCase() === ref.title.trim().toLowerCase()) : undefined);
    let target: string | undefined;
    if (ref.kind === "page" || ref.kind === "database") {
      const kindOk = (p: Page) => (ref.kind === "database" ? p.kind === "database" : p.kind !== "database");
      const candidates = pages.filter(kindOk);
      const pick = chosen ? candidates.find((p) => p.id === chosen) : candidates.find((p) => p.id === old) || byTitle(candidates);
      if (pick && (await readable(pick))) target = pick.id;
    } else if (ref.kind === "person") {
      const pick = chosen ? members.find((m) => m.id === chosen) : members.find((m) => m.id === old) || (ref.title ? members.find((m) => m.name.toLowerCase() === ref.title.toLowerCase()) : undefined);
      target = pick?.id;
    } else if (ref.kind === "chatHook") {
      const pick = chosen ? hooks.find((h) => h.id === chosen) : hooks.find((h) => h.id === old) || (ref.host ? hooks.find((h) => h.host === ref.host) : undefined);
      target = pick?.id;
    } else if (ref.kind === "flowlet") {
      const list = await workspaceFlowlets(workspaceId);
      const pick = chosen ? list.find((f) => f.id === chosen) : list.find((f) => f.id === old) || (ref.title ? list.find((f) => f.name.toLowerCase() === ref.title.toLowerCase()) : undefined);
      target = pick?.id;
    } else if (ref.kind === "template") {
      const [pick] = await orm.select({ id: rowTemplatesTable.id, page_id: rowTemplatesTable.page_id }).from(rowTemplatesTable).where(eq(rowTemplatesTable.id, chosen || old)).limit(1);
      if (pick && (await readable(pages.find((p) => p.id === pick.page_id)))) target = pick.id;
    }
    // Addresses and credentials belong to one workflow page: always linked again.
    if (target) map.set(old, target);
    else unresolved.push({ id: old, kind: ref.kind, title: ref.title, ...(!!ref.host && { types: [ref.host] }) });
  }
  // Properties of the mapped databases: by id, else by name (and type).
  const fieldMap = new Map<string, string>();
  const dropFields = new Set<string>();
  const used = usedFieldIds(graph);
  for (const [old, ref] of Object.entries(refs)) {
    if (ref.kind !== "database" || !map.has(old)) continue;
    const now = await readableFields(user, pages.find((p) => p.id === map.get(old))!);
    for (const f of (ref.fields || []).filter((x) => used.has(x.id))) {
      const chosen = mapping[`${old}:${f.id}`];
      const match = (chosen && now.find((x) => x.id === chosen)) || now.find((x) => x.id === f.id && x.type === f.type) || now.find((x) => x.name.toLowerCase() === f.name.toLowerCase() && x.type === f.type) || now.find((x) => x.name.toLowerCase() === f.name.toLowerCase());
      if (match) {
        if (match.id !== f.id) fieldMap.set(f.id, match.id);
      } else {
        dropFields.add(f.id);
        unresolved.push({ id: `${old}:${f.id}`, kind: "field", title: f.name, of: old, types: [f.type] });
      }
    }
  }
  return { graph, map, fieldMap, dropFields, unresolved };
}

// The graph with the matched ids; unmatched ones cleared (never an id of
// something the person may not reach).
export function applyReferences(graph: WorkflowGraph, map: Map<string, string>, fieldMap: Map<string, string>, dropFields: Set<string>, unresolved: Unresolved[]): WorkflowGraph {
  const cleared = new Set(unresolved.filter((u) => u.kind !== "field").map((u) => u.id.toLowerCase()));
  const keyed = keyedIds(graph);
  let out = mapStrings(graph, (s, at) => {
    if (keyed.has(s) && at.key in KEYED) return map.get(s) ?? "";
    return s.replace(UUID, (m) => map.get(m.toLowerCase()) ?? map.get(m) ?? (cleared.has(m.toLowerCase()) ? "" : m));
  });
  // Cleared people leave the recipient lists; cleared scopes become the workspace.
  out = {
    ...out,
    nodes: out.nodes.map((n) => {
      const c = { ...n.config };
      for (const key of ["to", "approvers", "people", "tags"]) {
        const recipients = c[key];
        if (Array.isArray(recipients)) c[key] = recipients.filter((x) => x !== "");
      }
      const scope = z.util.isObject(c.scope) ? c.scope : undefined;
      if (scope?.kind === "below" && !scope.pageId) c.scope = { kind: "workspace" };
      if (scope?.kind === "space" && !scope.spaceId) c.scope = { kind: "workspace" };
      return { ...n, config: c };
    }),
  };
  return mapFieldIds(out, fieldMap, dropFields);
}

// workflow.import: the file into the draft of this workflow page (empty,
// or `replace`); `preview` only answers what would stay unresolved.
const importInput = z.object({
  pageId: z.uuid(),
  data: z.unknown(),
  mapping: z.record(z.string().max(200), z.string().max(100)).default({}),
  preview: z.boolean().default(false),
  replace: z.boolean().default(false),
});
export async function importCommand(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const b = importInput.parse(raw);
  const data = parseExport(b.data);
  const page = await requireWorkflow(user, b.pageId, true);
  const resolved = await resolveReferences(user, page.workspace_id, data, b.mapping);
  const graph = applyReferences(resolved.graph, resolved.map, resolved.fieldMap, resolved.dropFields, resolved.unresolved);
  const unresolved = resolved.unresolved;
  if (b.preview) return { ok: true, preview: true, unresolved, mapped: Object.fromEntries(resolved.map), references: data.references, title: data.title || null };
  if (!b.replace && (await draftOf(page)).nodes.length) throw new HttpError(409, "Der Entwurf ist nicht leer.");
  const saved = await replaceDraft(user, { pageId: page.id, graph });
  await audit(user.id, "workflow.imported", page.id, JSON.stringify({ from: data.source?.instance || null, unresolved: unresolved.length }).slice(0, 500));
  return { ok: true, unresolved, issues: saved.issues };
}

const exportFile = z.transform((raw): WorkflowExport => {
  // Measuring a value nested a few thousand levels deep overflows the stack
  // (JSON.stringify recurses; JSON.parse of the body does not): no
  // workflow file is like that.
  let size: number;
  try {
    size = JSON.stringify(raw ?? null).length;
  } catch (error) {
    if (error instanceof RangeError) throw new HttpError(400, "Keine Workflow-Datei.");
    throw error;
  }
  if (size > GRAPH_LIMITS.bytes * 2) throw new HttpError(413, "Die Datei ist zu groß.");
  // A bare graph is accepted as well.
  const data = z.util.isObject(raw) && Array.isArray(raw.nodes)
    ? { format: GRAPH_FORMAT, version: raw.version ?? GRAPH_VERSION, graph: raw, references: {} }
    : raw;
  const version = z.util.isObject(data) ? data.version : undefined;
  if (z.util.getParsedType(version) === "number" && Number(version) > GRAPH_VERSION) throw new HttpError(400, "Dieser Workflow stammt aus einer neueren K-Note-Version.");
  const parsed = workflowExportSchema.safeParse(data);
  if (!parsed.success) throw new HttpError(400, "Keine Workflow-Datei.");
  try {
    parseGraph(parsed.data.graph);
  } catch (error) {
    throw new HttpError(400, error instanceof z.ZodError ? "Ungültiger Workflow." : errorMessage(error) || "Ungültiger Workflow.");
  }
  return parsed.data;
});
export const parseExport = exportFile.parse;
