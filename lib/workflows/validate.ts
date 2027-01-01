// The check before activating (docs/specs/workflows.md §5.2): the
// structural check of lib/workflows/graph.ts plus the references – the
// databases, properties, pages, templates and people a graph names must
// exist, belong to the workspace and be readable (writable for write
// actions) by the person who will run it. Errors keep a graph from being
// activated, warnings not.
import { one } from "../db";
import { pageRole } from "../permissions";
import { isEncryptedPage } from "../e2ee-server";
import { hiddenFieldsFor } from "../field-access";
import type { Field, Identity, Page } from "../types";
import { nodeSpec, RECORD_TRIGGERS } from "./catalog";
import { checkGraph, type GraphIssue, type WorkflowGraph } from "./graph";
import { conditionField } from "./legacy";
import { hasPlaceholders } from "./placeholders";
import { databaseFields } from "./nodes/data";
import { behindJournalPin } from "./runner";
import { AI_TYPES, fixedHost } from "./catalog";
import { dynamicMailEntry, untrustedOrigin, untrustedTargetIssues } from "./provenance";
import { workflowLimits } from "./limits";
import { resolveAi } from "../ai/resolve";
import { workflowChatHooks } from "../webhooks";
import { titlePatternProblems } from "./title-pattern";
import { flowletActionIssues, flowletEventIssues } from "../flowlet-actions";
import { replyConfig } from "../requester-mail";
import { triggerProblem } from "../appointments/follow";

const WRITE_TYPES = new Set(["ai.title", "action.record.create", "action.record.update", "action.record.template", "action.page.create", "action.page.append", "action.page.tag", "action.page.move", "action.task.create", "action.journal.append", "action.flowlet.run"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function validateGraph(graph: WorkflowGraph, ctx: { workspaceId: string; runner: Identity | null; pageId?: string }): Promise<GraphIssue[]> {
  const issues = checkGraph(graph);
  const limits = await workflowLimits();
  await waveTwoChecks(graph, ctx, issues);
  const pages = new Map<string, Page | null>();
  const pageOf = async (id: string) => {
    if (!pages.has(id)) pages.set(id, (await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", id)) ?? null);
    return pages.get(id)!;
  };
  // A page (or database) named by id: exists here, readable/writable by the runner.
  const checkPage = async (nodeId: string, pageId: unknown, write: boolean, database = false) => {
    if (typeof pageId !== "string" || !pageId || hasPlaceholders(pageId)) return null;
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
  const checkField = async (nodeId: string, dbId: string | undefined, fieldId: string, type?: Field["type"]) => {
    if (!dbId || !UUID.test(dbId)) return;
    if (!(await fields(dbId)).some((f) => f.id === fieldId && (!type || f.type === type))) issues.push({ level: "error", code: "unknown_field", nodeId, params: { field: fieldId } });
  };
  const triggerDatabase = new Map<string, string>();
  for (const n of graph.nodes) if (RECORD_TRIGGERS.has(n.type) && typeof n.config.database === "string") triggerDatabase.set(n.id, n.config.database);
  for (const n of graph.nodes) {
    if (!nodeSpec(n.type)) continue;
    const c = n.config as Record<string, unknown>;
    const write = WRITE_TYPES.has(n.type);
    if (typeof c.database === "string") await checkPage(n.id, c.database, write, true);
    for (const key of ["page", "parent"] as const) if (typeof c[key] === "string") await checkPage(n.id, c[key], write);
    const db = typeof c.database === "string" ? c.database : undefined;
    if (n.type === "trigger.record.changed") for (const f of (c.fields as string[]) || []) await checkField(n.id, db, f);
    if (n.type === "trigger.record.date") await checkField(n.id, db, String(c.field || ""));
    // Only a button can be pressed (#2087).
    if (n.type === "trigger.record.button") await checkField(n.id, db, String(c.field || ""), "button");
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
      for (const f of Object.keys((c.values as Record<string, unknown>) || {})) await checkField(n.id, target, f);
      if (n.type === "action.record.update" && !String(c.record || "").trim() && !triggerDatabase.size) issues.push({ level: "error", code: "no_record_trigger", nodeId: n.id });
    }
    if (n.type === "action.record.template") {
      const target = db ?? [...triggerDatabase.values()][0];
      if (target && UUID.test(target) && !(await one("SELECT 1 FROM row_templates WHERE id=? AND page_id=?", String(c.template), target)))
        issues.push({ level: "error", code: "unknown_template", nodeId: n.id });
      if (!String(c.record || "").trim() && !triggerDatabase.size) issues.push({ level: "error", code: "no_record_trigger", nodeId: n.id });
    }
    // "KI: Titel erzeugen" (#845): a record of the trigger or the one named;
    // the properties it reads and the pattern's {Property} exist there.
    if (n.type === "ai.title" && c.target !== "page") {
      const target = db ?? [...triggerDatabase.values()][0];
      if (!String(c.record || "").trim() && !triggerDatabase.size) issues.push({ level: "error", code: "no_record_trigger", nodeId: n.id });
      for (const f of (c.fields as string[]) || []) await checkField(n.id, target, f);
      if (target && UUID.test(target) && typeof c.pattern === "string") {
        // Without the properties the runner does not read: not there for them.
        const page = await one<Page>("SELECT * FROM pages WHERE id=?", target);
        const hidden = ctx.runner && page ? await hiddenFieldsFor(ctx.runner, page, await fields(target)) : new Set<string>();
        const names = (await fields(target)).filter((f) => !hidden.has(f.id)).map((f) => f.name);
        for (const p of titlePatternProblems(c.pattern, "record", names)) if (p.code === "title_pattern_field") issues.push({ level: "error", code: p.code, nodeId: n.id, params: p.params });
      }
    }
    if (n.type === "action.record.create" && c.template && db && UUID.test(db) && !(await one("SELECT 1 FROM row_templates WHERE id=? AND page_id=?", String(c.template), db)))
      issues.push({ level: "error", code: "unknown_template", nodeId: n.id });
    if (n.type === "action.record.find" && db) {
      const walk = async (g: { rules?: { kind: string; left?: string; rules?: unknown[] }[] } | undefined): Promise<void> => {
        for (const r of g?.rules || []) {
          if (r.kind === "group") await walk(r as never);
          else await checkField(n.id, db, String(r.left || "").trim());
        }
      };
      await walk(c.filter as never);
    }
    if (n.type === "logic.if") {
      const walk = async (g: { rules?: { kind: string; left?: string }[] } | undefined): Promise<void> => {
        for (const r of g?.rules || []) {
          if (r.kind === "group") await walk(r as never);
          else {
            const target = conditionField(String(r.left || ""));
            if (target && triggerDatabase.has(target.node)) await checkField(n.id, triggerDatabase.get(target.node), target.field);
          }
        }
      };
      await walk(c.condition as never);
    }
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
      for (const to of (c.assignee as string[]) || [])
        if (UUID.test(to) && !(await one("SELECT 1 FROM members WHERE workspace_id=? AND user_id=?", ctx.workspaceId, to)))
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
        const views = JSON.parse((await one<{ views: string }>("SELECT views FROM databases WHERE page_id=?", db))?.views || "[]") as { id: string }[];
        if (!views.some((v) => v.id === c.view)) issues.push({ level: "error", code: "unknown_view", nodeId: n.id });
      }
      if (save === "record" && source !== "record") issues.push({ level: "error", code: "pdf_save_record", nodeId: n.id });
      if (save === "record" && target && UUID.test(target)) {
        await checkPage(n.id, target, true, true);
        const files = (await fields(target)).filter((f) => f.type === "files");
        if (c.field ? !files.some((f) => f.id === c.field) : files.length !== 1) issues.push({ level: "error", code: c.field ? "unknown_field" : "no_files_field", nodeId: n.id, params: { field: String(c.field || "") } });
      }
      if (save === "page") {
        if (String(c.targetPage || "").trim()) await checkPage(n.id, c.targetPage, true);
        else if (source !== "page") issues.push({ level: "error", code: "no_target_page", nodeId: n.id });
        else await checkPage(n.id, c.page, true);
      }
      const templateId = String(c.template || "");
      if (templateId) {
        const template = UUID.test(templateId) ? await one<{ workspace_id: string; database_id: string | null }>("SELECT workspace_id,database_id FROM pdf_templates WHERE id=?", templateId) : undefined;
        // A database's template fits only its own database's records.
        const fits = !!template && template.workspace_id === ctx.workspaceId && (!template.database_id || (source !== "page" && (!target || template.database_id === target)));
        if (!fits) issues.push({ level: "error", code: "unknown_template", nodeId: n.id });
        if (source === "page" && c.children) issues.push({ level: "error", code: "pdf_template_children", nodeId: n.id });
      }
    }
    if (n.type === "notify.person")
      for (const to of (c.to as string[]) || [])
        if (UUID.test(to) && !(await one("SELECT 1 FROM members WHERE workspace_id=? AND user_id=?", ctx.workspaceId, to)))
          issues.push({ level: "error", code: "unknown_person", nodeId: n.id });
    if (n.type === "trigger.mention")
      for (const p of (c.people as string[]) || [])
        if (!(await one("SELECT 1 FROM members WHERE workspace_id=? AND user_id=?", ctx.workspaceId, p))) issues.push({ level: "error", code: "unknown_person", nodeId: n.id });
  }
  return issues;
}
export const hasErrors = (issues: GraphIssue[]) => issues.some((i) => i.level === "error");

// Where an AI answer or data from outside would decide a recipient, an
// approver or a target (§9.8, lib/workflows/provenance.ts): an error unless
// the workflow's settings allow it. An AI answer in a URL's path or query
// (the host is fixed text): a warning, the activating person decides.

async function waveTwoChecks(graph: WorkflowGraph, ctx: { workspaceId: string; runner: Identity | null; pageId?: string }, issues: GraphIssue[]) {
  const limits = await workflowLimits();
  issues.push(...untrustedTargetIssues(graph));
  let chatHooks: Set<string> | null = null;
  let aiOk: boolean | null = null;
  for (const n of graph.nodes) {
    const c = n.config as Record<string, unknown>;
    if (n.type === "http.request") {
      if (!limits.http) issues.push({ level: "error", code: "http_off", nodeId: n.id });
      if (typeof c.url === "string" && /^http:/i.test(c.url.trim()) && !limits.httpAllowPrivate) issues.push({ level: "error", code: "http_host", nodeId: n.id });
      const host = typeof c.url === "string" ? fixedHost(c.url) : null;
      const hostname = host?.replace(/:\d+$/, "") ?? "";
      if (host && limits.httpHosts.length && !limits.httpHosts.includes(hostname) && !limits.httpHosts.includes(host))
        issues.push({ level: "error", code: "http_host_not_allowed", nodeId: n.id, params: { host: hostname } });
      if (c.credential) {
        const cred = ctx.pageId ? await one<{ host: string }>("SELECT host FROM workflow_credentials WHERE id=? AND page_id=?", String(c.credential), ctx.pageId) : undefined;
        if (!cred) issues.push({ level: "error", code: "unknown_credential", nodeId: n.id });
        else if (host && cred.host !== host) issues.push({ level: "error", code: "credential_host", nodeId: n.id, params: { host: cred.host } });
      }
    }
    if (AI_TYPES.has(n.type) && ctx.runner) {
      aiOk ??= (await resolveAi(ctx.runner, "workflows", { workspaceId: ctx.workspaceId })).ok;
      if (!aiOk) issues.push({ level: "error", code: "ai_unavailable", nodeId: n.id });
    }
    if (n.type === "ai.classify" && c.source === "field") {
      const db = typeof c.database === "string" ? c.database : "";
      const fieldId = typeof c.field === "string" ? c.field : "";
      const page = UUID.test(db) ? await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", db) : undefined;
      if (!page || page.workspace_id !== ctx.workspaceId || page.kind !== "database") issues.push({ level: "error", code: "unknown_database", nodeId: n.id });
      else if (!(await databaseFields(db)).some((f) => f.id === fieldId && (f.type === "select" || f.type === "multiselect"))) issues.push({ level: "error", code: "unknown_field", nodeId: n.id, params: { field: fieldId } });
      else if (ctx.runner && !(await pageRole(ctx.runner, page))) issues.push({ level: "error", code: "page_not_readable", nodeId: n.id });
    }
    if (n.type === "notify.chat") {
      chatHooks ??= new Set((await workflowChatHooks(ctx.workspaceId)).map((h) => h.id));
      if (!chatHooks.has(String(c.webhook || ""))) issues.push({ level: "error", code: "unknown_webhook", nodeId: n.id });
    }
    if (n.type === "notify.email" && !limits.externalMail && ((c.to as string[]) || []).some((t) => typeof t === "string" && t.includes("@")))
      issues.push({ level: "warning", code: "external_mail_off", nodeId: n.id });
    // Addresses from placeholders reach members only, unless the instance allows more.
    if (n.type === "notify.email" && limits.externalMail && !limits.externalMailDynamic && ((c.to as unknown[]) || []).some(dynamicMailEntry))
      issues.push({ level: "warning", code: "external_mail_dynamic_off", nodeId: n.id });
    if (n.type === "trigger.webhook" && c.mode === "token") issues.push({ level: "warning", code: "token_webhook", nodeId: n.id });
    if (n.type === "trigger.mail.received") {
      const address = await one<{ page_id: string; workspace_id: string }>("SELECT page_id,workspace_id FROM inbound_addresses WHERE id=?", String(c.address || ""));
      if (!address || address.workspace_id !== ctx.workspaceId || (ctx.pageId && address.page_id !== ctx.pageId)) issues.push({ level: "error", code: "unknown_address", nodeId: n.id });
    }
    if (n.type === "trigger.journal.day" && c.journal) {
      const j = UUID.test(String(c.journal)) ? await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", String(c.journal)) : undefined;
      if (!j || j.kind !== "journal" || j.workspace_id !== ctx.workspaceId || (await behindJournalPin(j)) || (ctx.runner && !(await pageRole(ctx.runner, j)))) issues.push({ level: "error", code: "unknown_journal", nodeId: n.id });
    }
    if (n.type.startsWith("trigger.booking.") && ctx.runner) {
      const code = await triggerProblem(c, ctx.runner, ctx.workspaceId);
      if (code) issues.push({ level: "error", code, nodeId: n.id });
    }
    if (n.type === "logic.approval")
      for (const a of (c.approvers as string[]) || [])
        if (UUID.test(a) && !(await one("SELECT 1 FROM members WHERE workspace_id=? AND user_id=? AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=members.workspace_id AND g.user_id=members.user_id)", ctx.workspaceId, a)))
          issues.push({ level: "error", code: "unknown_person", nodeId: n.id });
    if (n.type === "http.request" && !n.disabled) {
      const texts = [typeof c.url === "string" ? c.url : "", ...((c.query as { value?: string }[]) || []).map((q) => String(q?.value || ""))];
      if (untrustedOrigin(graph, n.id, texts)?.kind === "ai") issues.push({ level: "warning", code: "ai_to_url", nodeId: n.id });
    }
  }
}
