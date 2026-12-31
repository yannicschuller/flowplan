// What a copy of a database keeps (#1992; lib/page-tree.ts duplicatePages:
// "Duplicate" of a page or a space, starter content): everything that
// describes the database itself, nothing that shares it or connects it.
//
// - Properties the copier does not see (lib/field-access.ts) stay out, with
//   their values and whatever names them, as records hidden from the copier
//   do.
// - Settings: SETTINGS below, one decision for each.
// - Automations: only rules that stay inside the database. The copier sets
//   them up anew, so they act with the copier's rights.
// - AI properties keep their prompt; "update automatically" is off: it would
//   send every copied record to the AI, as the person who switched it on.
//
// Never copied (nothing here touches them): share links, publications,
// webhooks, the form's link (a new one, switched off), inbound mail
// addresses, issue sync, calendar sync and subscriptions, LDAP contacts,
// grants on the page, everyone's personal filters and learning progress.
import { all, id, one, run } from "./db";
import { transformFilterGroup } from "./database-filters";
import { databaseSettings, ruleFields, settingFields, storeSettings } from "./database-settings";
import { withoutHiddenPoints, type Automation, type DatabaseSettings } from "./database-settings-schema";
import { PDF_TEMPLATE_LIMITS } from "./pdf-templates";
import { fittingStudySettings } from "./study-schema";
import { vocabularyColorField } from "./vocabulary";
import type { Field, Filter, View } from "./types";

type Copy = {
  source: string;
  target: string;
  // The copy's owner: who its rules act for.
  owner: string;
  // The properties of the copy, and those left out.
  fields: Field[];
  hidden: ReadonlySet<string>;
  otherWorkspace: boolean;
  spaces: ReadonlyMap<string, string>;
  // Record templates of the source → those of the copy.
  templates: ReadonlyMap<string, string>;
  // Values with the copied records and files instead of the source's.
  cells: (cells: Record<string, unknown>) => Record<string, unknown>;
};

// Every setting of a database is listed: a new one needs a decision here.
const SETTINGS: { [K in keyof Required<DatabaseSettings>]: (value: NonNullable<DatabaseSettings[K]>, copy: Copy) => DatabaseSettings[K] } = {
  done: (v) => v,
  due: (v) => v,
  workflow: (v, { hidden }) => ({ ...v, required: Object.fromEntries(Object.entries(v.required).map(([status, ids]) => [status, ids.filter((f) => !hidden.has(f))])) }),
  automations: (rules, copy) => rules.flatMap((rule) => copiedRule(rule, copy) ?? []),
  // The records' sprint property names them.
  sprints: (v) => v,
  pointsField: (v) => v,
  // The clock runs for records created from now on, not for the copied ones
  // (created within this second).
  sla: (v) => ({ ...v, since: new Date(Date.now() + 1000).toISOString() }),
  mentionColor: (v) => v,
  vocabulary: ({ colorField, spaces, ...v }, { fields, otherWorkspace, spaces: moved }) => ({
    ...v,
    ...(colorField && vocabularyColorField(fields, { colorField }) ? { colorField } : {}),
    // The copy of a space's vocabulary applies in the copied space.
    ...(spaces && !otherWorkspace ? { spaces: spaces.map((s) => moved.get(s) ?? s) } : {}),
  }),
  study: (v, { fields }) => fittingStudySettings(v, fields),
  compactHeader: (v) => v,
  lockComments: (v) => v,
  requesterRetentionDays: (v) => v,
  // A connection with its token.
  git: () => undefined,
};
// Settings that say nothing without the property they name.
const NEEDS_FIELD = ["done", "due", "pointsField", "mentionColor", "sla"] as const;

// Actions that stay inside the database: a notification and a task (a
// record of another database, or somebody's to-do) reach further.
const INSIDE: ReadonlySet<string> = new Set(["set", "create", "template"]);
function copiedRule(rule: Automation, copy: Copy): Automation | null {
  // Replaced by a workflow page, which is not copied with it.
  if (rule.workflow || rule.actions.some((a) => !INSIDE.has(a.type))) return null;
  if (ruleFields(rule).some((f) => f && copy.hidden.has(f))) return null;
  const people = new Set(copy.fields.filter((f) => f.type === "person").map((f) => f.id));
  const relations = new Set(copy.fields.filter((f) => f.type === "relation").map((f) => f.id));
  const record = (field: string, value: string) => (copy.cells({ [field]: [value] })[field] as string[])[0];
  const names = (value: unknown) => !!value && !(typeof value === "string" && value.startsWith("@"));
  const actions: Automation["actions"] = [];
  for (const a of rule.actions) {
    if (a.type === "set") {
      if (copy.otherWorkspace && people.has(a.field) && names(a.value)) return null;
      actions.push({ ...a, value: copy.cells({ [a.field]: a.value })[a.field] });
    } else if (a.type === "create") {
      if (copy.otherWorkspace && Object.keys(a.cells).some((f) => people.has(f) && names(a.cells[f]))) return null;
      actions.push({ ...a, cells: copy.cells(a.cells), template: copy.templates.get(a.template) ?? "" });
    } else if (a.type === "template") {
      const template = copy.templates.get(a.template);
      if (!template) return null;
      actions.push({ ...a, template });
    }
  }
  return {
    ...rule,
    conditions: rule.conditions.map((c) =>
      relations.has(c.field) ? { ...c, value: record(c.field, c.value), ...(c.values ? { values: c.values.map((v) => record(c.field, v)) } : {}) } : c,
    ),
    actions,
    createdBy: copy.owner,
    since: new Date().toISOString(),
  };
}

export async function copyDatabaseSettings(copy: Copy) {
  const source = withoutHiddenPoints(await databaseSettings(copy.source), copy.hidden) as DatabaseSettings;
  const next: Record<string, unknown> = {};
  for (const key of Object.keys(SETTINGS) as (keyof DatabaseSettings)[]) {
    const value = source[key];
    if (value === undefined) continue;
    const named = settingFields(key, source).some((f) => f && copy.hidden.has(f));
    if (named && (key === "workflow" ? copy.hidden.has(source.workflow!.field) : (NEEDS_FIELD as readonly string[]).includes(key))) continue;
    const kept = (SETTINGS[key] as (value: unknown, copy: Copy) => unknown)(value, copy);
    if (kept !== undefined) next[key] = kept;
  }
  if (Object.keys(next).length) await storeSettings(copy.target, next as DatabaseSettings);
}

// The database's own PDF templates (#1206), as many as the workspace takes.
export async function copyPdfTemplates(source: string, target: string, workspaceId: string, owner: string, logo: (value: string) => string) {
  const templates = await all<{ name: string; source: string; logo: string; is_default: number }>("SELECT name,source,logo,is_default FROM pdf_templates WHERE database_id=? ORDER BY is_default DESC,created_at,id", source);
  if (!templates.length) return;
  const used = Number((await one<{ n: number }>("SELECT COUNT(*) AS n FROM pdf_templates WHERE workspace_id=?", workspaceId))?.n ?? 0);
  const now = Date.now();
  for (const [index, t] of templates.slice(0, Math.max(0, PDF_TEMPLATE_LIMITS.perWorkspace - used)).entries())
    await run(
      "INSERT INTO pdf_templates(id,workspace_id,database_id,name,source,logo,is_default,version,created_by,updated_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,1,?,?,?,?)",
      id(),
      workspaceId,
      target,
      t.name,
      t.source,
      logo(t.logo),
      t.is_default,
      owner,
      owner,
      now + index,
      now + index,
    );
}

// The properties of the copy: without the hidden ones, AI properties not
// updating by themselves. The title always stays.
export const copiedFields = (fields: Field[], hidden: ReadonlySet<string>): Field[] =>
  fields.filter((f, index) => !index || !hidden.has(f.id)).map((f) => (f.ai?.auto || f.ai?.autoBy ? { ...f, ai: { prompt: f.ai.prompt } } : f));

// Views without what names a property left out, as after its removal
// (database.update).
export function viewsWithout(views: View[], gone: ReadonlySet<string>): View[] {
  if (!gone.size) return views;
  const stays = (f: Filter) => (gone.has(f.field) ? null : f);
  return views.map((v) => ({
    ...v,
    filters: v.filters.filter(stays),
    sorts: v.sorts.filter((s) => !gone.has(s.field)),
    ...(v.groupLevels ? { groupLevels: v.groupLevels.filter((f) => !gone.has(f)) } : {}),
    ...(v.filterGroup ? { filterGroup: transformFilterGroup(v.filterGroup, stays) } : {}),
    ...(v.calculations ? { calculations: Object.fromEntries(Object.entries(v.calculations).filter(([f]) => !gone.has(f))) } : {}),
    ...(v.gallery?.fieldId && gone.has(v.gallery.fieldId) ? { gallery: { ...v.gallery, cover: "none" as const, fieldId: undefined } } : {}),
  }));
}
