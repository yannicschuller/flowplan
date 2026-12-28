// The check before activating (docs/specs/workflows.md §5.2): the
// structural check of modules/workflows/graph.ts plus the references – the
// databases, properties, pages, templates and people a graph names must
// exist, belong to the workspace and be readable (writable for write
// actions) by the person who will run it. Errors keep a graph from being
// activated, warnings not.
import { z } from "zod";
import { isConfigText } from "./node-schema";
import { and, eq, notExists, sql } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { inboundAddressesTable } from "@/modules/platform/db-schema/inbound-addresses";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { membersTable } from "@/modules/platform/db-schema/members";
import { rowTemplatesTable } from "@/modules/platform/db-schema/row-templates";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { workflowCredentialsTable } from "./db-schema/workflow-credentials";
import { pageRole } from "@/modules/workspaces/permissions";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import type { Field, Identity, Page } from "@/modules/shared/types";
import { nodeSpec, RECORD_TRIGGERS, AI_TYPES, fixedHost } from "./catalog";
import { triggerProblem } from "./booking-triggers";
import { checkGraph, type GraphIssue, type WorkflowGraph } from "./graph";
import { conditionField } from "./legacy";
import { hasPlaceholders } from "./placeholders";
import { databaseFields } from "./nodes/data";
import { behindJournalPin } from "@/modules/workspaces/lock-ancestors";
import { dynamicMailEntry, untrustedOrigin, untrustedTargetIssues } from "./provenance";
import { workflowLimits } from "@/modules/platform/limits";
import { resolveAi } from "@/modules/ai/resolve";
import { workflowChatHooks } from "@/modules/notifications/webhooks";
import { titlePatternProblems } from "./title-pattern";
import { flowletActionIssues, flowletEventIssues } from "@/modules/flowlets/flowlet-actions";
import { replyConfig } from "@/modules/databases/requester-records";
import { workflowPdfPort } from "./pdf-port";

const WRITE_TYPES = new Set(["ai.title", "action.record.create", "action.record.update", "action.record.template", "action.page.create", "action.page.append", "action.page.tag", "action.page.move", "action.task.create", "action.journal.append", "action.flowlet.run"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Config = WorkflowGraph["nodes"][number]["config"];

function configArray(value: Config[string]) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  throw new TypeError("Expected a list in workflow settings");
}

const configList = (value: Config[string]) => isConfigText(value) ? value : configArray(value);

async function checkConditions(group: Config[string], check: (left: string) => Promise<void>): Promise<void> {
  if (!z.util.isObject(group)) return;
  for (const rule of configList(group.rules)) {
    if (rule.kind === "group") await checkConditions(rule, check);
    else await check(String(rule.left || ""));
  }
}

export async function validateGraph(graph: WorkflowGraph, ctx: { workspaceId: string; runner: Identity | null; pageId?: string }): Promise<GraphIssue[]> {
  const issues = checkGraph(graph);
  const limits = await workflowLimits();
  await waveTwoChecks(graph, ctx, issues);
  const pages = new Map<string, Page | null>();
  const pageOf = async (id: string) => {
    // raw: a whole-row read of the page (Page), as other modules read it
    if (!pages.has(id)) pages.set(id, (await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", id)) ?? null);
    return pages.get(id)!;
  };
  // A page (or database) named by id: exists here, readable/writable by the runner.
  const checkPage = async (nodeId: string, pageId: string, write: boolean, database = false) => {
    if (!pageId || hasPlaceholders(pageId)) return null;
    if (!UUID.test(pageId)) return null;
    const page = await pageOf(pageId);
    if (!page || page.workspace_id !== ctx.workspaceId || (database && page.kind !== "database")) {
      issues.push({ level: "error", code: database ? "unknown_database" : "unknown_page", nodeId });
      return null;
    }
    if ((await isEncryptedPage(page)) || (await behindJournalPin(page))) {
      issues.push({ level: "error", code: "encrypted", nodeId });
      return null;
    }
    if (ctx.runner) {
      const role = await pageRole(ctx.runner, page);
      if (!role) issues.push({ level: "error", code: "page_not_readable", nodeId });
      else if (write && role === "viewer") issues.push({ level: "error", code: "page_not_writable", nodeId });
    }
    return page;
  };
  const fieldsOf = new Map<string, Field[]>();
  const fields = async (dbId: string) => {
    if (!fieldsOf.has(dbId)) fieldsOf.set(dbId, await databaseFields(dbId));
    return fieldsOf.get(dbId)!;
  };
  const checkField = async (nodeId: string, dbId: string | undefined, fieldId: string) => {
    if (!dbId || !UUID.test(dbId)) return;
    if (!(await fields(dbId)).some((f) => f.id === fieldId)) issues.push({ level: "error", code: "unknown_field", nodeId, params: { field: fieldId } });
  };
  const triggerDatabase = new Map<string, string>();
  for (const n of graph.nodes) if (RECORD_TRIGGERS.has(n.type) && isConfigText(n.config.database)) triggerDatabase.set(n.id, n.config.database);
  for (const n of graph.nodes) {
    if (!nodeSpec(n.type)) continue;
    const c = n.config;
    const write = WRITE_TYPES.has(n.type);
    if (isConfigText(c.database)) await checkPage(n.id, c.database, write, true);
    for (const key of ["page", "parent"] as const) if (isConfigText(c[key])) await checkPage(n.id, c[key], write);
    const db = isConfigText(c.database) ? c.database : undefined;
    if (n.type === "trigger.record.changed") for (const f of configList(c.fields)) await checkField(n.id, db, f);
    if (n.type === "trigger.record.date") await checkField(n.id, db, String(c.field || ""));
    // Flowlets (#1318): the action or event exists in the active, approved
    // version, the properties it writes are mapped, a record to change.
    if (n.type === "trigger.flowlet.event") issues.push(...(await flowletEventIssues(ctx.workspaceId, c)).map((i) => ({ ...i, nodeId: n.id })));
    if (n.type === "action.flowlet.run") {
      if (!db) issues.push({ level: "error", code: "unknown_database", nodeId: n.id });
      const page = db && UUID.test(db) ? await pageOf(db) : null;
      const known = page && page.workspace_id === ctx.workspaceId && page.kind === "database" ? await fields(page.id) : null;
      const found = await flowletActionIssues(ctx.workspaceId, c, known);
      issues.push(...found.issues.map((i) => ({ ...i, nodeId: n.id })));
      if (found.op === "update" && !String(c.record || "").trim() && !triggerDatabase.size) issues.push({ level: "error", code: "no_record_trigger", nodeId: n.id });
    }
    if (n.type === "action.record.create" || n.type === "action.record.update") {
      // Without a database of its own, an update on the triggering record uses the trigger's.
      const target = db ?? [...triggerDatabase.values()][0];
      for (const f of Object.keys(c.values || {})) await checkField(n.id, target, f);
      if (n.type === "action.record.update" && !String(c.record || "").trim() && !triggerDatabase.size) issues.push({ level: "error", code: "no_record_trigger", nodeId: n.id });
    }
    if (n.type === "action.record.template") {
      const target = db ?? [...triggerDatabase.values()][0];
      if (target && UUID.test(target) && !(await hasTemplate(String(c.template), target)))
        issues.push({ level: "error", code: "unknown_template", nodeId: n.id });
      if (!String(c.record || "").trim() && !triggerDatabase.size) issues.push({ level: "error", code: "no_record_trigger", nodeId: n.id });
    }
    // "KI: Titel erzeugen" (#845): a record of the trigger or the one named;
    // the properties it reads and the pattern's {Property} exist there.
    if (n.type === "ai.title" && c.target !== "page") {
      const target = db ?? [...triggerDatabase.values()][0];
      if (!String(c.record || "").trim() && !triggerDatabase.size) issues.push({ level: "error", code: "no_record_trigger", nodeId: n.id });
      for (const f of configList(c.fields)) await checkField(n.id, target, f);
      if (target && UUID.test(target) && isConfigText(c.pattern)) {
        // Without the properties the runner does not read: not there for them.
        // raw: the whole page row goes to hiddenFieldsFor.
        const page = await one<Page>("SELECT * FROM pages WHERE id=?", target);
        const hidden = ctx.runner && page ? await hiddenFieldsFor(ctx.runner, page, await fields(target)) : new Set<string>();
        const names = (await fields(target)).filter((f) => !hidden.has(f.id)).map((f) => f.name);
        for (const p of titlePatternProblems(c.pattern, "record", names)) if (p.code === "title_pattern_field") issues.push({ level: "error", code: p.code, nodeId: n.id, params: p.params });
      }
    }
    if (n.type === "action.record.create" && c.template && db && UUID.test(db) && !(await hasTemplate(String(c.template), db)))
      issues.push({ level: "error", code: "unknown_template", nodeId: n.id });
    if (n.type === "action.record.find" && db)
      await checkConditions(c.filter, (left) => checkField(n.id, db, left.trim()));
    if (n.type === "logic.if")
      await checkConditions(c.condition, async (left) => {
        const target = conditionField(left);
        if (target && triggerDatabase.has(target.node)) await checkField(n.id, triggerDatabase.get(target.node), target.field);
      });
    if (n.type === "action.task.create" && (c.target || "page") === "page" && !String(c.page || "").trim())
      issues.push({ level: "error", code: "no_target_page", nodeId: n.id });
    if (n.type === "action.task.create" && !String(c.text || "").trim()) issues.push({ level: "error", code: "no_task_text", nodeId: n.id });
    // "Antwort an Anfragende" (#1092): a text, and a record to answer.
    if (n.type === "action.record.reply") {
      if (!String(c.message || "").trim()) issues.push({ level: "error", code: "no_reply_text", nodeId: n.id });
      if (!String(c.record || "").trim() && !triggerDatabase.size) issues.push({ level: "error", code: "no_record_trigger", nodeId: n.id });
      // Without an inbound address with replies on, every run would fail.
      const target = !String(c.record || "").trim() ? [...triggerDatabase.values()][0] : undefined;
      if (target && UUID.test(target) && !(await replyConfig(target))) issues.push({ level: "warning", code: "no_reply_address", nodeId: n.id });
    }
    if (n.type === "action.task.create")
      for (const to of configList(c.assignee))
        if (UUID.test(to) && !(await isMember(ctx.workspaceId, to)))
          issues.push({ level: "error", code: "unknown_person", nodeId: n.id });
    // "An Journaltag anhängen" (#250): a journal the runner may edit, no PIN.
    if (n.type === "action.journal.append") {
      const jid = String(c.journal || "");
      const j = UUID.test(jid) ? await pageOf(jid) : null;
      if (!jid) issues.push({ level: "error", code: "no_journal", nodeId: n.id });
      else if (!j || j.kind !== "journal" || j.workspace_id !== ctx.workspaceId || (await behindJournalPin(j)) || (await isEncryptedPage(j))) issues.push({ level: "error", code: "unknown_journal", nodeId: n.id });
      else if (ctx.runner) {
        const role = await pageRole(ctx.runner, j);
        if (!role) issues.push({ level: "error", code: "unknown_journal", nodeId: n.id });
        else if (role === "viewer") issues.push({ level: "error", code: "page_not_writable", nodeId: n.id });
      }
      if (c.day === "date" && !String(c.date || "").trim()) issues.push({ level: "error", code: "no_journal_date", nodeId: n.id });
      if (!String(c.content || "").trim()) issues.push({ level: "error", code: "no_journal_content", nodeId: n.id });
      if (c.place === "heading" && !String(c.heading || "").trim()) issues.push({ level: "warning", code: "no_journal_heading", nodeId: n.id });
    }
    // "Journaltag lesen" (#273): a journal the runner may read, no PIN.
    if (n.type === "action.journal.read") {
      const jid = String(c.journal || "");
      const j = UUID.test(jid) ? await pageOf(jid) : null;
      if (!jid) issues.push({ level: "error", code: "no_journal", nodeId: n.id });
      else if (!j || j.kind !== "journal" || j.workspace_id !== ctx.workspaceId || (await behindJournalPin(j)) || (await isEncryptedPage(j)) || (ctx.runner && !(await pageRole(ctx.runner, j))))
        issues.push({ level: "error", code: "unknown_journal", nodeId: n.id });
      if (c.day === "date" && !String(c.date || "").trim()) issues.push({ level: "error", code: "no_journal_date", nodeId: n.id });
    }
    // "PDF erzeugen" (#1207): something to make it of, a target that fits,
    // a template of this workspace (and of the database, if it is one's).
    if (n.type === "action.pdf.create") {
      const source = String(c.source || "record"),
        save = String(c.save || "record");
      const target = db ?? (source === "record" && !String(c.record || "").trim() ? [...triggerDatabase.values()][0] : undefined);
      if (!limits.pdfsPerHour) issues.push({ level: "error", code: "pdf_off", nodeId: n.id });
      if (source === "record" && !String(c.record || "").trim() && !triggerDatabase.size) issues.push({ level: "error", code: "no_record_trigger", nodeId: n.id });
      if ((source === "page" && !String(c.page || "").trim()) || (source === "records" && !String(c.records || "").trim()) || (source === "view" && !db))
        issues.push({ level: "error", code: "no_pdf_source", nodeId: n.id });
      if (source === "view" && !String(c.view || "")) issues.push({ level: "error", code: "no_pdf_view", nodeId: n.id });
      else if (source === "view" && db && UUID.test(db)) {
        if (!(await hasView(db, c.view))) issues.push({ level: "error", code: "unknown_view", nodeId: n.id });
      }
      if (save === "record" && source !== "record") issues.push({ level: "error", code: "pdf_save_record", nodeId: n.id });
      if (save === "record" && target && UUID.test(target)) {
        await checkPage(n.id, target, true, true);
        const files = (await fields(target)).filter((f) => f.type === "files");
        if (c.field ? !files.some((f) => f.id === c.field) : files.length !== 1) issues.push({ level: "error", code: c.field ? "unknown_field" : "no_files_field", nodeId: n.id, params: { field: String(c.field || "") } });
      }
      if (save === "page") {
        if (isConfigText(c.targetPage) && c.targetPage.trim()) await checkPage(n.id, c.targetPage, true);
        else if (source !== "page") issues.push({ level: "error", code: "no_target_page", nodeId: n.id });
        else await checkPage(n.id, String(c.page || ""), true);
      }
      const templateId = String(c.template || "");
      if (templateId) {
        const template = UUID.test(templateId) ? await workflowPdfPort().template(templateId) : null;
        // A database's template fits only its own database's records.
        const fits = !!template && template.workspaceId === ctx.workspaceId && (!template.databaseId || (source !== "page" && (!target || template.databaseId === target)));
        if (!fits) issues.push({ level: "error", code: "unknown_template", nodeId: n.id });
        if (source === "page" && c.children) issues.push({ level: "error", code: "pdf_template_children", nodeId: n.id });
      }
    }
    if (n.type === "notify.person")
      for (const to of configList(c.to))
        if (UUID.test(to) && !(await isMember(ctx.workspaceId, to)))
          issues.push({ level: "error", code: "unknown_person", nodeId: n.id });
    if (n.type === "trigger.mention")
      for (const p of configList(c.people))
        if (!(await isMember(ctx.workspaceId, p))) issues.push({ level: "error", code: "unknown_person", nodeId: n.id });
  }
  return issues;
}
export const hasErrors = (issues: GraphIssue[]) => issues.some((i) => i.level === "error");

// Whether `userId` is a member of the workspace (`noGuest`: and not its guest).
async function isMember(workspaceId: string, userId: string, noGuest = false): Promise<boolean> {
  const m = membersTable;
  const g = workspaceGuestsTable;
  const guest = notExists(orm.select({ one: sql`1` }).from(g).where(and(eq(g.workspace_id, m.workspace_id), eq(g.user_id, m.user_id))));
  const where = and(eq(m.workspace_id, workspaceId), eq(m.user_id, userId), noGuest ? guest : undefined);
  return (await orm.select({ one: sql`1` }).from(m).where(where).limit(1)).length > 0;
}
// Whether the database `pageId` has a view with the id `viewId`.
const storedViews = z.array(z.looseObject({ id: z.unknown() }));
async function hasView(pageId: string, viewId: Config[string]): Promise<boolean> {
  const d = databasesTable;
  const [db] = await orm.select({ views: d.views }).from(d).where(eq(d.page_id, pageId)).limit(1);
  return storedViews.parse(JSON.parse(db?.views || "[]")).some((v) => v.id === viewId);
}
// Whether the record template `templateId` belongs to the database `pageId`.
async function hasTemplate(templateId: string, pageId: string): Promise<boolean> {
  const t = rowTemplatesTable;
  return (await orm.select({ one: sql`1` }).from(t).where(and(eq(t.id, templateId), eq(t.page_id, pageId))).limit(1)).length > 0;
}

// Where an AI answer or data from outside would decide a recipient, an
// approver or a target (§9.8, modules/workflows/provenance.ts): an error unless
// the workflow's settings allow it. An AI answer in a URL's path or query
// (the host is fixed text): a warning, the activating person decides.

async function waveTwoChecks(graph: WorkflowGraph, ctx: { workspaceId: string; runner: Identity | null; pageId?: string }, issues: GraphIssue[]) {
  const limits = await workflowLimits();
  issues.push(...untrustedTargetIssues(graph));
  let chatHooks: Set<string> | null = null;
  let aiOk: boolean | null = null;
  for (const n of graph.nodes) {
    const c = n.config;
    if (n.type === "http.request") {
      if (!limits.http) issues.push({ level: "error", code: "http_off", nodeId: n.id });
      if (isConfigText(c.url) && /^http:/i.test(c.url.trim()) && !limits.httpAllowPrivate) issues.push({ level: "error", code: "http_host", nodeId: n.id });
      const host = isConfigText(c.url) ? fixedHost(c.url) : null;
      const hostname = host?.replace(/:\d+$/, "") ?? "";
      if (host && limits.httpHosts.length && !limits.httpHosts.includes(hostname) && !limits.httpHosts.includes(host))
        issues.push({ level: "error", code: "http_host_not_allowed", nodeId: n.id, params: { host: hostname } });
      if (c.credential) {
        const t = workflowCredentialsTable;
        const [cred] = ctx.pageId
          ? await orm
              .select({ host: t.host })
              .from(t)
              .where(and(eq(t.id, String(c.credential)), eq(t.page_id, ctx.pageId)))
              .limit(1)
          : [];
        if (!cred) issues.push({ level: "error", code: "unknown_credential", nodeId: n.id });
        else if (host && cred.host !== host) issues.push({ level: "error", code: "credential_host", nodeId: n.id, params: { host: cred.host } });
      }
    }
    if (AI_TYPES.has(n.type) && ctx.runner) {
      aiOk ??= (await resolveAi(ctx.runner, "workflows", { workspaceId: ctx.workspaceId })).ok;
      if (!aiOk) issues.push({ level: "error", code: "ai_unavailable", nodeId: n.id });
    }
    if (n.type === "ai.classify" && c.source === "field") {
      const db = isConfigText(c.database) ? c.database : "";
      const fieldId = isConfigText(c.field) ? c.field : "";
      // raw: a whole-row read of the page (Page), as other modules read it
      const page = UUID.test(db) ? await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", db) : undefined;
      if (!page || page.workspace_id !== ctx.workspaceId || page.kind !== "database") issues.push({ level: "error", code: "unknown_database", nodeId: n.id });
      else if (!(await databaseFields(db)).some((f) => f.id === fieldId && (f.type === "select" || f.type === "multiselect"))) issues.push({ level: "error", code: "unknown_field", nodeId: n.id, params: { field: fieldId } });
      else if (ctx.runner && !(await pageRole(ctx.runner, page))) issues.push({ level: "error", code: "page_not_readable", nodeId: n.id });
    }
    if (n.type === "notify.chat") {
      chatHooks ??= new Set((await workflowChatHooks(ctx.workspaceId)).map((h) => h.id));
      if (!chatHooks.has(String(c.webhook || ""))) issues.push({ level: "error", code: "unknown_webhook", nodeId: n.id });
    }
    if (n.type === "notify.email" && !limits.externalMail && configArray(c.to).some((t) => isConfigText(t) && t.includes("@")))
      issues.push({ level: "warning", code: "external_mail_off", nodeId: n.id });
    // Addresses from placeholders reach members only, unless the instance allows more.
    if (n.type === "notify.email" && limits.externalMail && !limits.externalMailDynamic && configArray(c.to).some(dynamicMailEntry))
      issues.push({ level: "warning", code: "external_mail_dynamic_off", nodeId: n.id });
    if (n.type === "trigger.webhook" && c.mode === "token") issues.push({ level: "warning", code: "token_webhook", nodeId: n.id });
    if (n.type === "trigger.mail.received") {
      const i = inboundAddressesTable;
      const [address] = await orm
        .select({ page_id: i.page_id, workspace_id: i.workspace_id })
        .from(i)
        .where(eq(i.id, String(c.address || "")))
        .limit(1);
      if (!address || address.workspace_id !== ctx.workspaceId || (ctx.pageId && address.page_id !== ctx.pageId)) issues.push({ level: "error", code: "unknown_address", nodeId: n.id });
    }
    if (n.type === "trigger.journal.day" && c.journal) {
      // raw: a whole-row read of the journal (Page), as other modules read it
      const j = UUID.test(String(c.journal)) ? await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", String(c.journal)) : undefined;
      if (!j || j.kind !== "journal" || j.workspace_id !== ctx.workspaceId || (await behindJournalPin(j)) || (ctx.runner && !(await pageRole(ctx.runner, j)))) issues.push({ level: "error", code: "unknown_journal", nodeId: n.id });
    }
    if (n.type.startsWith("trigger.booking.") && ctx.runner) {
      const code = await triggerProblem(c, ctx.runner, ctx.workspaceId);
      if (code) issues.push({ level: "error", code, nodeId: n.id });
    }
    if (n.type === "logic.approval")
      for (const a of configList(c.approvers))
        if (UUID.test(a) && !(await isMember(ctx.workspaceId, a, true)))
          issues.push({ level: "error", code: "unknown_person", nodeId: n.id });
    if (n.type === "http.request" && !n.disabled) {
      const texts = [isConfigText(c.url) ? c.url : "", ...configArray(c.query).map((q) => String(q?.value || ""))];
      if (untrustedOrigin(graph, n.id, texts)?.kind === "ai") issues.push({ level: "warning", code: "ai_to_url", nodeId: n.id });
    }
  }
}
