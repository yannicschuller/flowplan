// Triggers (docs/specs/workflows.md §6.1): whether an event matches a
// trigger's configuration, and the trigger's output – built with the rights
// of the person the run runs as (hidden properties left out).
import { z } from "zod";
import { eq } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { HttpError } from "@/modules/platform/http-error";
import { cellText } from "@/modules/shared/cell-text";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import type { Identity, Page, Row } from "@/modules/shared/types";
import type { Locale } from "@/modules/i18n/i18n";
import { completedValue } from "./journal-completed";
import { bookingTriggers, FOLLOWED, timesOfOutput } from "../booking-triggers";
import type { EmitInput } from "../events";
import type { WorkflowNode } from "../graph";
import type { WorkflowScope } from "../catalog";
import { databaseFields, isWorkflowText, pageValue, personValue, recordValue } from "./data";
import { SAMPLE_TEXT } from "./types";

export type WorkflowEvent = {
  id: string;
  workspace_id: string;
  kind: string;
  scope_id: string;
  page_id: string | null;
  row_id: string | null;
  payload: string;
  actor_id: string | null;
  origin_run_id: string | null;
  depth: number;
};
type Payload = NonNullable<EmitInput["payload"]>;
const span = z.object({ start: z.number(), end: z.number() });
const bookingTimes = span.extend({ before: span.optional() });
const bookingKind = (type: string) => FOLLOWED.find((kind) => type === `trigger.booking.${kind}`);

function cells(value: Payload[string]): Row["cells"] {
  if (z.util.isObject(value)) return value;
  if (Array.isArray(value) || (isWorkflowText(value) && value)) return { length: value.length, ...Object.fromEntries(Object.entries(value)) };
  return {};
}

function changedFields(payload: Payload, before: Row["cells"], after: Row["cells"], hidden?: ReadonlySet<string>): unknown[] {
  const changed = payload.changed || [];
  if (!Array.isArray(changed)) throw new TypeError("Invalid changed fields");
  return changed.filter((key: Payload[string]) => {
    if (isWorkflowText(key) && hidden?.has(key)) return false;
    const field = String(key);
    return cellText(before[field]) !== cellText(after[field]);
  });
}

// Whether a page lies in a trigger's scope.
export async function inScope(scope: WorkflowScope | undefined, pageId: string | null): Promise<boolean> {
  return await matchesScope(scope, pageId);
}

async function matchesScope(stored: WorkflowNode["config"]["scope"], pageId: string | null): Promise<boolean> {
  if (!stored) return true;
  const scope = z.util.isObject(stored) ? stored : {};
  if (scope.kind === "workspace") return true;
  if (!pageId) return false;
  const p = pagesTable;
  const [page] = await orm.select({ id: p.id, parent_id: p.parent_id, space_id: p.space_id }).from(p).where(eq(p.id, pageId)).limit(1);
  if (!page) return false;
  if (scope.kind === "space") return page.space_id === scope.spaceId;
  if (scope.depth === "children") return page.parent_id === scope.pageId;
  const seen = new Set<string>();
  let parent = page.parent_id;
  while (parent && !seen.has(parent)) {
    if (parent === scope.pageId) return true;
    seen.add(parent);
    parent = (await orm.select({ parent_id: p.parent_id }).from(p).where(eq(p.id, parent)).limit(1))[0]?.parent_id ?? null;
  }
  return false;
}

// The wait after the last change (#829) is in ../page-changed-wait.ts.
export { PAGE_CHANGED_CONTENT_WAIT_MS, PAGE_CHANGED_MIN_WAIT_MS, PAGE_CHANGED_TITLE_WAIT_MS, PAGE_CHANGED_WAITS, pageChangedWait } from "../page-changed-wait";

function includes(selection: WorkflowNode["config"][string], item: Payload[string]) {
  if (Array.isArray(selection)) return selection.includes(item);
  if (isWorkflowText(selection)) return selection.includes(String(item));
  throw new TypeError("Invalid trigger selection");
}

function hasSelection(selection: WorkflowNode["config"][string]) {
  return (Array.isArray(selection) || isWorkflowText(selection) || z.util.isObject(selection)) && !!selection.length;
}

// A change of a property the runner may not read is none for the workflow:
// starting it would tell them of it.
async function hiddenFromRunner(runner: Identity | null, pageId: string | null) {
  const page = runner && pageId ? await one<Page>("SELECT * FROM pages WHERE id=?", pageId) : undefined;
  return page && runner ? await hiddenFieldsFor(runner, page, await databaseFields(page.id)) : new Set<string>();
}

// Whether the event matches the trigger's configuration (the database is
// matched by the lookup already: scope_id).
export async function triggerMatches(type: string, config: WorkflowNode["config"], event: WorkflowEvent, payload: Payload, runner: Identity | null): Promise<boolean> {
  switch (type) {
    case "trigger.record.created":
      return config.includeForm !== false || payload.via !== "form";
    case "trigger.form.submitted":
    case "trigger.record.done":
      return true;
    case "trigger.record.changed": {
      const before = cells(payload.before);
      const after = cells(payload.after);
      const changed = changedFields(payload, before, after);
      if (!changed.length) return false;
      let watched = changed;
      if (hasSelection(config.fields)) {
        if (!Array.isArray(config.fields)) throw new TypeError("Invalid watched fields");
        watched = config.fields.filter((field) => changed.includes(field));
      }
      if (!watched.length) return false;
      const hidden = await hiddenFromRunner(runner, event.page_id);
      watched = watched.filter((field) => !hidden.has(String(field)));
      if (!watched.length) return false;
      if (config.from === undefined && config.to === undefined) return true;
      return watched.some((key) => {
        const field = String(key);
        return (config.from === undefined || cellText(before[field]) === config.from) && (!config.to || cellText(after[field]) === config.to);
      });
    }
    // SLA (#1264): the level and, unless any, the target the event names.
    case "trigger.record.sla":
      return (config.level || "missed") === payload.level && (!config.target || config.target === "any" || config.target === payload.target);
    case "trigger.record.date":
      // Aimed at one trigger, as the ones below.
      return !(await hiddenFromRunner(runner, event.page_id)).has(String(config.field || ""));
    case "trigger.schedule":
    case "trigger.manual":
    case "trigger.webhook":
      // Aimed at one trigger (payload.workflow/node), checked by the dispatcher.
      return true;
    case "trigger.journal.day":
      // The scope (one journal or all) is the lookup's; PIN journals never (mayObserve).
      return true;
    case "trigger.mail.received": {
      // Spoofing (§9.7): "verified" only with a passed check, "not_failed" not with a failed one.
      const verdict = String(payload.authenticated || "unknown");
      if (config.senders === "verified") return verdict === "pass";
      if (config.senders === "any") return true;
      return verdict !== "fail";
    }
    // A Flowlet's event (#1318): the Flowlet is the lookup's scope; one
    // from the start page has no page, so only "the whole workspace" fits.
    case "trigger.flowlet.event":
      return config.flowlet === event.scope_id && config.event === payload.event && (await matchesScope(config.scope, event.page_id));
    // Bookings (#1657): the runner's own page, or a team page they manage.
    case "trigger.booking.made":
    case "trigger.booking.moved":
    case "trigger.booking.cancelled":
      return await bookingTriggers().fits(config, payload, runner);
    case "trigger.page.created": {
      if (hasSelection(config.kinds) && !includes(config.kinds, String(payload.kind || ""))) return false;
      return await matchesScope(config.scope, event.page_id);
    }
    case "trigger.page.changed": {
      const what = config.what || ["title", "content"];
      const changes = payload.changes || [];
      if (!Array.isArray(changes)) throw new TypeError("Invalid page changes");
      if (!changes.some((change) => includes(what, change))) return false;
      return await matchesScope(config.scope, event.page_id);
    }
    case "trigger.page.moved":
      if (config.to && payload.to !== config.to) return false;
      return await matchesScope(config.scope, event.page_id);
    case "trigger.page.tagged": {
      if (hasSelection(config.tags) && !includes(config.tags, String(payload.tagId || ""))) return false;
      return await matchesScope(config.scope, event.page_id);
    }
    case "trigger.comment.created": {
      const on = config.on || ["pages", "records"];
      if (!includes(on, event.row_id ? "records" : "pages")) return false;
      if (config.inline === false && payload.inline) return false;
      return await matchesScope(config.scope, event.page_id);
    }
    case "trigger.mention": {
      const who = config.who || "any";
      if (who === "me" && payload.userId !== runner?.id) return false;
      if (who === "people" && !includes(config.people || [], String(payload.userId))) return false;
      return await matchesScope(config.scope, event.page_id);
    }
  }
  return false;
}

function storedId(value: Payload[string]) {
  if (isWorkflowText(value)) return value;
  if ((z.util.isObject(value) || Array.isArray(value)) && Object.keys(value).length) throw new Error("Invalid workflow reference");
  return null;
}

// The trigger's output for an event, as `who` may see it.
// A stored trigger output (the last real event, built for the runner) as
// another person sees it: the record again with their read rules, and
// nothing derived from a property hidden from them (old values, the list of
// changed properties, form answers, the date of a hidden date property).
export async function outputFor(type: string, output: Payload, who: Identity, config: WorkflowNode["config"] = {}, options: { timeZone?: string; locale?: Locale } = {}): Promise<Payload> {
  const ref = output.record;
  if (z.util.isObject(ref) && ref.id) {
    const id = storedId(ref.id);
    const rec = id ? await recordValue(who, id) : null;
    // raw: whole-row reads of pages (Page), as other modules read them
    const page = rec ? await one<Page>("SELECT * FROM pages WHERE id=?", rec.database.id) : undefined;
    const fields = page ? await databaseFields(page.id) : [];
    const hidden = page ? await hiddenFieldsFor(who, page, fields) : new Set(fields.map((f) => f.id));
    const next = { ...output };
    next.record = rec;
    if (z.util.isObject(output.before) || Array.isArray(output.before)) next.before = Object.fromEntries(Object.entries(output.before).filter(([k]) => !hidden.has(k)));
    if (Array.isArray(output.changed)) next.changed = output.changed.filter((k) => isWorkflowText(k) && !hidden.has(k));
    if ("answers" in output) {
      const answers: Payload = {};
      for (const f of fields) if (rec && f.id in rec.fields && rec.fields[f.id] !== null && rec.fields[f.id] !== "") answers[f.name] = rec.fields[f.id];
      next.answers = answers;
    }
    if (type === "trigger.record.date" && (!rec || hidden.has(String(config.field || "")))) next.date = null;
    return next;
  }
  // A booking (#1657): what is kept names it and its times; the visitor only
  // for who may follow it.
  const booked = bookingKind(type);
  if (booked) {
    const kept = timesOfOutput(output);
    const now = kept && (await bookingTriggers().output(who, kept.id, kept.times, booked));
    if (!now) throw new HttpError(404, "Noch kein echtes Ereignis.");
    return now;
  }
  const pageRef = output.page;
  if (z.util.isObject(pageRef) && pageRef.id) {
    const id = storedId(pageRef.id);
    return { ...output, page: id ? await pageValue(id) : null };
  }
  // A journal day's "An diesem Tag erledigt" (#273): built again for them.
  if (type === "trigger.journal.day" && "completed" in output) {
    const day = output.day;
    const dayId = z.util.isObject(day) ? storedId(day.id) : undefined;
    return { ...output, completed: await completedValue(who, dayId, options.timeZone || "UTC", options.locale) };
  }
  return output;
}

// `options`: the workflow's time zone and language (a journal day's `completed`).
export async function triggerOutput(
  type: string,
  event: Pick<WorkflowEvent, "workspace_id" | "page_id" | "row_id" | "actor_id">,
  payload: Payload,
  who: Identity | null,
  options: { timeZone?: string; locale?: Locale } = {},
): Promise<Payload> {
  const booked = bookingKind(type);
  if (booked) return (await bookingTriggers().output(who, payload.bookingId, bookingTimes.safeParse(payload.times).data, booked)) ?? { booking: null, visitor: null, answers: {} };
  const actor = await personValue(event.actor_id, event.workspace_id);
  const record = async () => (event.row_id ? await recordValue(who, event.row_id) : null);
  switch (type) {
    case "trigger.record.created":
      return { record: await record(), actor, via: payload.via || "app" };
    case "trigger.record.done":
      return { record: await record(), actor };
    case "trigger.record.changed": {
      const page = event.page_id ? await one<Page>("SELECT * FROM pages WHERE id=?", event.page_id) : undefined;
      const fields = page ? await databaseFields(page.id) : [];
      const hidden = page && who ? await hiddenFieldsFor(who, page, fields) : new Set<string>();
      const before = Object.fromEntries(Object.entries(payload.before || {}).filter(([k]) => !hidden.has(k)));
      const changed = changedFields(payload, before, cells(payload.after), hidden);
      return { record: await record(), before, changed, actor };
    }
    case "trigger.form.submitted": {
      const rec = await record();
      const fields = event.page_id ? await databaseFields(event.page_id) : [];
      const answers: Payload = {};
      for (const f of fields) if (rec && f.id in rec.fields && rec.fields[f.id] !== null && rec.fields[f.id] !== "") answers[f.name] = rec.fields[f.id];
      return { record: rec, answers, respondent: actor };
    }
    case "trigger.record.date":
      return { record: await record(), date: payload.date ?? null };
    case "trigger.record.sla":
      return { record: await record(), level: payload.level ?? null, target: payload.target ?? null };
    case "trigger.schedule":
      return { slot: payload.slot ?? null };
    case "trigger.page.created":
    case "trigger.page.changed": {
      const page = event.page_id ? await pageValue(event.page_id) : null;
      return { page, actor, ...(type === "trigger.page.changed" && { changes: payload.changes || [] }) };
    }
    case "trigger.page.moved":
      return {
        page: event.page_id ? await pageValue(event.page_id) : null,
        from: isWorkflowText(payload.from) ? await pageValue(payload.from, { text: false }) : null,
        to: isWorkflowText(payload.to) ? await pageValue(payload.to, { text: false }) : null,
        actor,
      };
    case "trigger.page.tagged":
      return { page: event.page_id ? await pageValue(event.page_id) : null, tag: payload.tag ?? "", actor };
    case "trigger.comment.created":
      return {
        comment: { id: payload.commentId ?? null, text: String(payload.text || "").slice(0, 10_000), url: event.page_id ? (await pageValue(event.page_id, { text: false }))?.url : null },
        page: event.page_id ? await pageValue(event.page_id) : null,
        record: await record(),
        actor,
      };
    case "trigger.mention":
      return {
        page: event.page_id ? await pageValue(event.page_id) : null,
        record: await record(),
        mentioned: await personValue(String(payload.userId || ""), event.workspace_id),
        actor,
      };
    case "trigger.manual":
      return { inputs: payload.inputs || {}, startedBy: actor, source: payload.source || "workflow" };
    case "trigger.webhook":
      return { body: payload.body ?? null, query: payload.query || {}, headers: payload.headers || {}, receivedAt: payload.receivedAt || new Date().toISOString() };
    case "trigger.mail.received":
      return { mail: payload.mail || {}, authenticated: payload.authenticated || "unknown" };
    case "trigger.flowlet.event":
      return { event: payload.event ?? "", values: payload.values || {}, page: event.page_id ? await pageValue(event.page_id) : null, actor };
    case "trigger.journal.day":
      return {
        day: event.page_id ? await pageValue(event.page_id) : null,
        date: payload.date ?? null,
        journal: isWorkflowText(payload.journal) ? await pageValue(payload.journal, { text: false }) : null,
        completed: await completedValue(who, event.page_id, options.timeZone || "UTC", options.locale),
      };
  }
  return {};
}

// An example output from the catalogue's shape, for a test run without data.
export function sampleOutput(outputs: { key: string; type: string; children?: { key: string; type: string }[] }[]): Payload {
  const value = (type: string) => {
    switch (type) {
      case "number":
        return 1;
      case "boolean":
        return true;
      case "date":
        return new Date().toISOString().slice(0, 10);
      case "datetime":
        return new Date().toISOString();
      case "list":
        return [];
      case "object":
        return {};
      default:
        return SAMPLE_TEXT;
    }
  };
  return Object.fromEntries(outputs.map(({ key, type, children }) => [
    key,
    children?.length ? Object.fromEntries(children.map((child) => [child.key, value(child.type)])) : value(type),
  ]));
}
