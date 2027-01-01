// Stored settings of a database (lib/database-settings-schema.ts).
import { z } from "zod";
import { batchFact } from "./batch-facts";
import { one, run } from "./db";
import { HttpError } from "./auth";
import { settingsSchema, type Automation, type DatabaseSettings, type TaskAction } from "./database-settings-schema";
import { requirePage } from "./permissions";
import { isButton } from "./record-button";
import { validZone } from "./date-values";
import { assertFieldsWritable, hiddenFieldsFor } from "./field-access";
import { validateCellPatch } from "./database-operations";
import { mentionColorField } from "./mention-colors";
import { vocabularyColorField } from "./vocabulary";
import { checkVocabularySpaces } from "./vocabulary-spaces";
import type { Field, Identity, Page } from "./types";

const TOKENS = new Set(["@today", "@now", "@actor", "@creator", "@clear"]);

export async function databaseSettings(pageId: string): Promise<DatabaseSettings> {
  const raw = await batchFact(`settings:${pageId}`, () => one<{ settings: string }>("SELECT settings FROM databases WHERE page_id=?", pageId));
  return parsedSettings(raw?.settings);
}
export function parsedSettings(stored: string | undefined): DatabaseSettings {
  try {
    return settingsSchema.parse(JSON.parse(stored || "{}"));
  } catch {
    return {};
  }
}

// Changes some settings; the rest stays. `null` removes a setting.
export async function updateDatabaseSettings(user: Identity, page: Page, fields: Field[], input: unknown) {
  const pageId = page.id;
  const patch = z.record(z.string(), z.unknown()).parse(input);
  const current = (await databaseSettings(pageId)) as Record<string, unknown>;
  const stored = await databaseSettings(pageId);
  const previous = new Map((stored.automations || []).map((a) => [a.id, a]));
  for (const [key, value] of Object.entries(patch)) {
    // The card mapping has its own action (study.settings, lib/study.ts).
    if (!(key in settingsSchema.shape) || key === "git" || key === "study") throw new HttpError(400, "Unbekannte Einstellung.");
    if (value === null) delete current[key];
    else current[key] = value;
  }
  const next = settingsSchema.parse(current);
  const known = new Set(fields.map((f) => f.id));
  const check = (id: string | undefined) => {
    if (id && !known.has(id)) throw new HttpError(400, "Einstellung verweist auf eine unbekannte Eigenschaft.");
  };
  // What this person sets anew names no property hidden from them (it is
  // unknown to them); what others set stays as it is.
  const hidden = await hiddenFieldsFor(user, page, fields);
  const readable = (id: string | undefined) => {
    if (id && hidden.has(id)) throw new HttpError(400, "Einstellung verweist auf eine unbekannte Eigenschaft.");
  };
  if (hidden.size)
    for (const key of Object.keys(patch) as (keyof DatabaseSettings)[])
      if (key !== "automations" && JSON.stringify(next[key]) !== JSON.stringify(stored[key])) settingFields(key, next).forEach(readable);
  check(next.done?.field);
  // The due date (#248): a date property of this database.
  const dueId = next.due && "field" in next.due ? next.due.field : undefined;
  if (dueId && fields.find((f) => f.id === dueId)?.type !== "date")
    throw new HttpError(400, "Einstellung verweist auf eine unbekannte Eigenschaft.");
  check(next.workflow?.field);
  check(next.pointsField);
  // Mentions coloured by (#1066): a select property of this database. A
  // stored choice whose property is gone or changed type is dropped when
  // other settings are saved; choosing one that is not a select fails.
  if (next.mentionColor && !mentionColorField(fields, next)) {
    if ("mentionColor" in patch) throw new HttpError(400, "Erwähnungen lassen sich nur nach einer Auswahl-Eigenschaft färben.");
    delete next.mentionColor;
  }
  // A vocabulary's terms coloured by (#1799): the same rule.
  if (next.vocabulary?.colorField && !vocabularyColorField(fields, next.vocabulary)) {
    if ("vocabulary" in patch) throw new HttpError(400, "Begriffe lassen sich nur nach einer Auswahl-Eigenschaft färben.");
    delete next.vocabulary.colorField;
  }
  // The spaces it applies in (#1879).
  if ("vocabulary" in patch && next.vocabulary) await checkVocabularySpaces(user, page, next.vocabulary, stored.vocabulary);
  // SLA tracking (#1264, lib/sla.ts): the properties it names are selects
  // of this database, the time zone is known; `since` is the server's – the
  // moment it was switched on (records from before get no clock).
  if (next.sla) {
    const select = (fieldId: string | undefined) => {
      if (fieldId && fields.find((f) => f.id === fieldId)?.type !== "select") throw new HttpError(400, "Einstellung verweist auf eine unbekannte Eigenschaft.");
    };
    select(next.sla.status);
    select(next.sla.field);
    if (!validZone(next.sla.hours.timeZone)) throw new HttpError(400, "Ungültige Zeitzone.");
    const was = (await databaseSettings(pageId)).sla;
    next.sla.since = was?.enabled && was.since ? was.since : next.sla.enabled ? new Date().toISOString() : was?.since;
  }
  // A switch is stored only while on (#1090: lockComments).
  if (next.lockComments === false) delete next.lockComments;
  // Rules replaced by a workflow stay as they were (only removing them is
  // possible); nobody marks a rule as replaced but the server.
  next.automations = next.automations?.map((a) => {
    const before = previous.get(a.id);
    if (before?.workflow) return before;
    const { workflow: _ignored, ...rest } = a;
    return rest;
  });
  for (const a of next.automations || []) {
    if (a.workflow) continue;
    const before = previous.get(a.id);
    stampAutomation(user, a, before);
    // A new or changed rule is this person's from now on: it reads and
    // changes only what they may (again checked when it runs,
    // lib/workflows/inline.ts).
    const changed = !before || !sameRule(a, before);
    if (changed) {
      ruleReads(a).forEach(readable);
      const targets = ruleTargets(a);
      targets.forEach(readable);
      await assertFieldsWritable(user, page, fields, targets);
    }
    if (a.trigger.type === "changed" || a.trigger.type === "overdue" || a.trigger.type === "button") check(a.trigger.field);
    const pressed = a.trigger.type === "button" ? a.trigger.field : undefined;
    if (pressed && !isButton(fields.find((f) => f.id === pressed))) throw new HttpError(400, "Der Auslöser „Knopf gedrückt“ braucht eine Knopf-Eigenschaft.");
    for (const c of a.conditions) check(c.field);
    const scheduled = a.trigger.type === "schedule";
    if (a.trigger.type === "schedule") {
      if (!validZone(a.trigger.timeZone)) throw new HttpError(400, "Ungültige Zeitzone.");
      if (a.conditions.length) throw new HttpError(400, "Geplante Regeln haben keine Bedingungen.");
    }
    for (const action of a.actions)
      if (action.type === "task") await checkTaskAction(user, page, fields, action, scheduled);
      else if ((action.type === "create") !== scheduled)
        throw new HttpError(400, "Geplante Regeln erstellen nur Datensätze oder Aufgaben; Datensätze erstellen nur geplante Regeln.");
      else if (action.type === "template") {
        if (!(await one("SELECT 1 FROM row_templates WHERE id=? AND page_id=?", action.template, pageId)))
          throw new HttpError(400, "Datensatzvorlage nicht gefunden.");
      } else if (action.type === "create") {
        if (action.template && !(await one("SELECT 1 FROM row_templates WHERE id=? AND page_id=?", action.template, pageId)))
          throw new HttpError(400, "Datensatzvorlage nicht gefunden.");
        for (const fieldId of Object.keys(action.dates))
          if (fields.find((f) => f.id === fieldId)?.type !== "date")
            throw new HttpError(400, "Einstellung verweist auf eine unbekannte Eigenschaft.");
        Object.keys(action.cells).forEach(check);
        // Someone else's rule, unchanged, was checked with their rights.
        if (changed && Object.keys(action.cells).length)
          try {
            await validateCellPatch(user, page, fields, action.cells);
          } catch {
            throw new HttpError(400, "Eine Regel setzt einen Wert, der nicht zur Eigenschaft passt.");
          }
      } else if (action.type === "set") {
        check(action.field);
        // A button never has a value (#2087).
        if (isButton(fields.find((f) => f.id === action.field))) throw new HttpError(400, "Eine Regel setzt einen Wert, der nicht zur Eigenschaft passt.");
        // A fixed value must be one the property accepts.
        if (changed && !(typeof action.value === "string" && TOKENS.has(action.value)) && action.value !== "" && action.value !== null)
          try {
            await validateCellPatch(user, page, fields, { [action.field]: action.value });
          } catch {
            throw new HttpError(400, "Eine Regel setzt einen Wert, der nicht zur Eigenschaft passt.");
          }
      }
  }
  for (const [status, ids] of Object.entries(next.workflow?.required || {})) {
    void status;
    ids.forEach(check);
  }
  await storeSettings(pageId, next);
  return next;
}
// "Aufgabe erstellen" (#380, lib/automation-task.ts): what the rule names
// exists and fits, and the person saving it – the one it will act for –
// may create records in the task database.
async function checkTaskAction(user: Identity, page: Page, fields: Field[], action: TaskAction, scheduled: boolean) {
  if (!action.text) throw new HttpError(400, "Die Aufgabe braucht einen Text.");
  const unknown = () => new HttpError(400, "Die Aufgabe verweist auf eine unbekannte Eigenschaft.");
  const who = action.assignee;
  if (scheduled && (action.target === "document" || who === "@creator" || who.startsWith("field:") || action.relation))
    throw new HttpError(400, "Geplante Regeln haben keinen auslösenden Eintrag: Ihre Aufgaben kommen in eine Datenbank, ohne Personen oder Verknüpfung des Eintrags.");
  if (who.startsWith("field:")) {
    if (fields.find((f) => f.id === who.slice(6))?.type !== "person") throw unknown();
  } else if (who && !who.startsWith("@")) {
    if (!(await one("SELECT 1 FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND m.user_id=? AND COALESCE(u.disabled,0)=0", page.workspace_id, who)))
      throw new HttpError(400, "Die Person der Aufgabe ist kein Mitglied des Arbeitsbereichs.");
  } else if (who && who !== "@actor" && who !== "@creator") throw unknown();
  if (action.target === "document") return;
  if (!action.database) throw new HttpError(400, "Wähle eine Datenbank für die Aufgabe.");
  const target = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", action.database);
  if (!target || target.kind !== "database" || target.workspace_id !== page.workspace_id) throw new HttpError(400, "Die Datenbank für die Aufgabe gibt es nicht (mehr).");
  try {
    await requirePage(user, target.id, true);
  } catch {
    throw new HttpError(403, "In der Datenbank für die Aufgabe darfst du keine Einträge erstellen.");
  }
  const taskFields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", target.id))?.fields || "[]") as Field[];
  const typed = (fieldId: string, types: string[]) => !fieldId || types.includes(taskFields.find((f) => f.id === fieldId)?.type || "");
  if (!typed(action.personField, ["person"]) || !typed(action.dueField, ["date"])) throw unknown();
  if (action.relation && !taskFields.some((f) => f.id === action.relation && f.type === "relation" && f.relationPage === page.id)) throw unknown();
  for (const [fieldId, value] of Object.entries(action.values)) {
    const field = taskFields.find((f) => f.id === fieldId);
    if (!field || !["select", "multiselect"].includes(field.type)) throw unknown();
    if (value && !(field.options || []).includes(value)) throw new HttpError(400, "Eine Regel setzt einen Wert, der nicht zur Eigenschaft passt.");
  }
}
// The properties a setting names, those a rule asks about, and those it changes.
export function settingFields(key: keyof DatabaseSettings, s: DatabaseSettings): (string | undefined)[] {
  if (key === "done") return [s.done?.field];
  if (key === "due") return [s.due && "field" in s.due ? s.due.field : undefined];
  if (key === "workflow") return [s.workflow?.field, ...Object.values(s.workflow?.required || {}).flat()];
  if (key === "pointsField") return [s.pointsField];
  if (key === "mentionColor") return [s.mentionColor];
  if (key === "vocabulary") return [s.vocabulary?.colorField];
  if (key === "sla") return [s.sla?.status, s.sla?.field];
  return [];
}
const personField = (to: string) => (to.startsWith("field:") ? to.slice(6) : undefined);
const ruleReads = (a: Automation) => [
  "field" in a.trigger ? a.trigger.field : undefined,
  ...a.conditions.map((c) => c.field),
  ...a.actions.map((x) => (x.type === "notify" ? personField(x.to) : x.type === "task" ? personField(x.assignee) : undefined)),
];
const ruleTargets = (a: Automation) => a.actions.flatMap((x) => (x.type === "set" ? [x.field] : x.type === "create" ? [...Object.keys(x.cells), ...Object.keys(x.dates)] : []));
// Every property of its own database a rule names.
export const ruleFields = (a: Automation) => [...ruleReads(a), ...ruleTargets(a)];

const essence = (x: Automation) => JSON.stringify({ ...x, enabled: undefined, createdBy: undefined, since: undefined });
const sameRule = (a: Automation, b: Automation) => essence(a) === essence(b);
// Who a rule acts for and since when: kept while the rule stays the same
// (switching it on or off included), otherwise the person saving it takes
// it over, so nobody can make a rule act with someone else's rights.
export function stampAutomation(user: Identity, a: Automation, before: Automation | undefined) {
  if (before?.createdBy && before.since && sameRule(before, a)) {
    a.createdBy = before.createdBy;
    a.since = before.since;
  } else {
    a.createdBy = user.id;
    a.since = new Date().toISOString();
  }
}
export async function storeSettings(pageId: string, settings: DatabaseSettings) {
  await run("UPDATE databases SET settings=?,version=version+1 WHERE page_id=?", JSON.stringify(settings), pageId);
}
// What clients see: whether Git is connected, never the token or secret
// (those come from /api/git-config for people who may edit).
export function clientSettings(settings: DatabaseSettings) {
  const { git, ...rest } = settings;
  return git ? { ...rest, git: { token: "", secret: "", createdAt: git.createdAt } } : rest;
}
