// Creates a page's content from a template of the catalog
// (lib/template-catalog.ts): document HTML, or a database with fields,
// views and example entries.
import { id, one, run } from "./db";
import { createPage } from "./seed";
import { insertRelationPair } from "./relation-sync";
import { storedDocument } from "./document-server";
import { resolveCatalogDates, templateCatalog, type CatalogTemplate, type TemplateKey } from "./template-catalog";
import { catalogFor } from "./template-catalogs";
import { contentLocale } from "./content-locale";
import { starterSurvey } from "./survey-server";
import { forEachAsync } from "./each-async";
import { catalogRows } from "./template-rows";
import { formConfigSchema } from "./form-settings";
import { createWorkflowRecord } from "./workflows/store";
import { workflowLimits } from "./workflows/limits";
import { saveDashboard } from "./dashboard";
import { moduleOffIn } from "./workspace-modules";
import type { Page } from "./types";

export const starterTemplates = templateCatalog;
export type StarterTemplateKey = TemplateKey;

// `rowIds`: the ids of the example records, when the device chose them
// (a page made offline, #370 – lib/client-ids.ts claimRowIds).
export async function applyStarterTemplate(pageId: string, userId: string, key: StarterTemplateKey, rowIds?: string[]) {
  const template = catalogFor(contentLocale())[key];
  await run("UPDATE pages SET icon=? WHERE id=?", template.icon, pageId);
  if (template.fullWidth) await run("UPDATE pages SET full_width=1 WHERE id=?", pageId);
  if (template.kind === "document") {
    const pages = template.pages ? await applyTemplatePages(pageId, userId, template) : new Map<string, string>();
    // Links to the template's own pages ("/#page=@scenes") lead to the new ones.
    // A page left out (a workflow or dashboard where those are off) stays as
    // its name.
    const html = (template.html || "")
      .replace(/<a href="\/#page=@([\w-]+)">([^<]*)<\/a>/g, (link, key: string, text: string) =>
        pages.has(key) || ![...(template.workflows || []), ...(template.dashboards || [])].some((w) => w.key === key) ? link : text,
      )
      .replace(/\/#page=@([\w-]+)/g, (link, key: string) => (pages.has(key) ? `/#page=${pages.get(key)}` : link));
    const stored = storedDocument(html);
    await run("UPDATE documents SET html=?,state=? WHERE page_id=?", stored.html, stored.state, pageId);
    return;
  }
  await run(
    "UPDATE databases SET fields=?,views=? WHERE page_id=?",
    JSON.stringify(template.fields || []),
    JSON.stringify(template.views || []),
    pageId,
  );
  if (template.settings) await run("UPDATE databases SET settings=? WHERE page_id=?", JSON.stringify(template.settings), pageId);
  if (template.survey) await starterSurvey(pageId, contentLocale());
  await forEachAsync(catalogRows(key, template, contentLocale()), async (row, i) =>
    await run(
      "INSERT INTO rows(id,page_id,cells,position,created_by,updated_by,content) VALUES(?,?,?,?,?,?,?)",
      rowIds?.[i] ?? id(),
      pageId,
      JSON.stringify(resolveCatalogDates(row.cells)),
      i,
      userId,
      userId,
      row.content || "",
    ),
  );
}

// The databases of a template of several pages (#1064, #1065), below its
// start page `parentId` and in its space, in the template's order:
// relations to "@<key>" point at the new pages, the two-way pairs are
// linked, and the example records' relation cells name the new records –
// each link on both sides. Answers the new pages by key.
async function applyTemplatePages(parentId: string, userId: string, template: CatalogTemplate) {
  const parent = (await one<{ workspace_id: string; space_id: string }>("SELECT workspace_id,space_id FROM pages WHERE id=?", parentId))!;
  const specs = template.pages || [];
  const pages = new Map<string, string>();
  for (const spec of specs)
    pages.set(spec.key, await createPage(parent.workspace_id, parent.space_id, userId, spec.name, "database", parentId, spec.databaseKind ?? "empty"));
  const target = (ref: string | undefined) => (ref?.startsWith("@") ? pages.get(ref.slice(1)) : ref);
  // Every example record's id by its ref, and its cells (dates resolved).
  const rowIds = new Map<string, string>();
  const rows = specs.map((spec) =>
    (spec.rows || []).map((row) => {
      const rid = id();
      if (row.ref) rowIds.set(row.ref, rid);
      return { id: rid, content: row.content || "", cells: resolveCatalogDates(row.cells) };
    }),
  );
  const at = (path: string) => {
    const [key, field] = path.split(".");
    return { key, field, index: specs.findIndex((s) => s.key === key) };
  };
  for (const [i, spec] of specs.entries()) {
    const relations = new Set(spec.fields.filter((f) => f.type === "relation").map((f) => f.id));
    for (const row of rows[i])
      for (const field of relations)
        if (Array.isArray(row.cells[field])) row.cells[field] = (row.cells[field] as string[]).map((ref) => rowIds.get(ref)).filter(Boolean);
  }
  // The back side of each two-way link, from its front side.
  for (const [front, back] of template.links || []) {
    const a = at(front),
      b = at(back);
    for (const row of rows[a.index]) {
      const linked = (row.cells[a.field] as string[] | undefined) || [];
      for (const other of rows[b.index])
        if (linked.includes(other.id)) {
          const list = ((other.cells[b.field] as string[] | undefined) || []).filter((x) => x !== row.id);
          other.cells[b.field] = [...list, row.id];
        }
    }
  }
  for (const spec of specs) {
    const pid = pages.get(spec.key)!;
    const fields = spec.fields.map((f) => (f.type === "relation" ? { ...f, relationPage: target(f.relationPage) } : f));
    await run("UPDATE pages SET icon=? WHERE id=?", spec.icon, pid);
    await run("UPDATE databases SET fields=?,views=? WHERE page_id=?", JSON.stringify(fields), JSON.stringify(spec.views), pid);
    if (spec.settings) await run("UPDATE databases SET settings=? WHERE page_id=?", JSON.stringify(spec.settings), pid);
    // The form for members only (#1092): publishing it is the person's choice.
    if (spec.form)
      await run(
        "INSERT INTO forms(page_id,token,enabled,internal,anonymous,config) VALUES(?,?,1,1,0,?) ON CONFLICT(page_id) DO UPDATE SET config=excluded.config",
        pid,
        id(),
        JSON.stringify(formConfigSchema.parse(spec.form)),
      );
  }
  for (const [front, back] of template.links || []) {
    const a = at(front),
      b = at(back);
    await insertRelationPair({ id: id(), left_page: pages.get(a.key)!, left_field: a.field, right_page: pages.get(b.key)!, right_field: b.field });
  }
  for (const [i, spec] of specs.entries())
    await forEachAsync(rows[i], async (row, position) =>
      await run(
        "INSERT INTO rows(id,page_id,cells,position,created_by,updated_by,content) VALUES(?,?,?,?,?,?,?)",
        row.id,
        pages.get(spec.key)!,
        JSON.stringify(row.cells),
        position,
        userId,
        userId,
        row.content,
      ),
    );
  // Workflow pages (#1092), as drafts: nothing runs until someone activates
  // one. Left out where workflows are switched off.
  if (template.workflows?.length && (await workflowLimits()).enabled)
    for (const spec of template.workflows) {
      const pid = await createPage(parent.workspace_id, parent.space_id, userId, spec.name, "workflow", parentId);
      const graph = {
        ...spec.graph,
        nodes: spec.graph.nodes.map((n) => (typeof n.config.database === "string" && n.config.database.startsWith("@") ? { ...n, config: { ...n.config, database: target(n.config.database) } } : n)),
      };
      await createWorkflowRecord(pid, parent.workspace_id, userId, graph);
      pages.set(spec.key, pid);
    }
  // Dashboard pages (#1443) over the template's databases, where dashboards
  // are on: tiles saved as an editor saves them (checked, title and text in
  // the page's document for search).
  if (template.dashboards?.length && !(await moduleOffIn("dashboards", parent.workspace_id)))
    for (const spec of template.dashboards) {
      const pid = await createPage(parent.workspace_id, parent.space_id, userId, spec.name, "dashboard", parentId);
      const page = (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!;
      await saveDashboard(null, page, spec.tiles.map((t) => ("source" in t && typeof t.source === "string" ? { ...t, source: target(t.source) } : t)));
      pages.set(spec.key, pid);
    }
  return pages;
}
