// notify.person (docs/specs/workflows.md §6.4): a notification of the kind
// "workflow" (or, for the database rules, "automation" with their old
// wording) – in the app and, as chosen per node, by push, e-mail and chat
// apps; the person's own settings per kind and channel always win. A link
// only goes to recipients who may see the page or record.
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { id, nowText, one } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { messengerDeliveriesTable } from "@/modules/platform/db-schema/messenger-deliveries";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { pushDeliveriesTable } from "@/modules/platform/db-schema/push-deliveries";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workflowMailUsageTable } from "../db-schema/workflow-mail-usage";
import { isAtom, type InlineRun } from "@/modules/shared/inline-markdown";
import { pageRole } from "@/modules/workspaces/permissions";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { hiddenFieldsFor, stripCells } from "@/modules/record-access/field-access";
import { cellText } from "@/modules/shared/cell-text";
import type { Identity, Page } from "@/modules/shared/types";
import { headerSafe, isEmpty, renderText, renderValue } from "../placeholders";
import { hasNotifyMarkup, MAX_NOTIFY_MARKUP, notifyEscape, notifyMarkup, notifyPlain, renderNotifyRuns } from "@/modules/notifications/notify-text";
import { mailConfig, mailEscape, mailLayout, queueMail } from "@/modules/notifications/mail";
import { queueWorkflowMessage } from "@/modules/notifications/webhook-emit";
import { recordUrl } from "@/modules/notifications/notification-events";
import { workflowLimits } from "@/modules/platform/limits";
import { refId, type RecordValue } from "./data";
import { addedPeople, personIds } from "@/modules/database-model/person-values";
import { dryRun, StepError, type NodeImpl, type NodeRun } from "./types";

const MAX_RECIPIENTS = 50;

const personConfig = z.object({
  to: z.array(z.string()),
  title: z.string().nullish(),
  message: z.string().nullish(),
  link: z.string().nullish(),
  channels: z.array(z.string()).nullish(),
  kind: z.string().nullish(),
  ruleName: z.string().nullish(),
});
const emailConfig = z.object({ to: z.array(z.string()).nullish(), subject: z.string().nullish(), message: z.string().nullish() });
const chatConfig = z.object({ webhook: z.string(), title: z.string().nullish(), message: z.string().nullish() });

function triggerCells(value: RecordValue["fields"][string]): RecordValue["fields"] | undefined {
  if (z.util.isObject(value)) return value;
  if (Array.isArray(value) || (value && z.util.getParsedType(value) === "string")) return Object.fromEntries(Object.entries(value));
  return undefined;
}

function triggerValues(ctx: NodeRun) {
  const value = ctx.scope.values[ctx.run.triggerNodeId];
  const trigger = z.util.isObject(value) ? value : {};
  const record = z.util.isObject(trigger.record) ? trigger.record : {};
  const creator = z.util.isObject(record.createdBy) ? record.createdBy.id : undefined;
  return {
    createdBy: z.string().safeParse(creator).data ?? null,
    fields: triggerCells(record.fields) ?? {},
    before: triggerCells(trigger.before),
    changed: trigger.changed,
  };
}

// Recipients: ids, "@actor", "@creator", "@runner", "field:<id>" of the
// triggering record, or placeholders on people.
// A change of that very person property triggered the run (an assignment,
// #535): only the people it added hear of it – not those who were on the
// record before.
export async function recipients(ctx: NodeRun, to: string[], cells: RecordValue["fields"], createdBy: string | null) {
  const out: string[] = [];
  const trigger = triggerValues(ctx);
  for (const entry of to) {
    if (entry === "@creator") {
      if (createdBy) out.push(createdBy);
    } else if (entry === "@actor") {
      if (ctx.actor) out.push(ctx.actor.id);
    } else if (entry === "@runner") {
      if (ctx.runner) out.push(ctx.runner.id);
    } else if (entry.startsWith("field:")) {
      const fieldId = entry.slice(6);
      if (trigger.before && Array.isArray(trigger.changed) && trigger.changed.includes(fieldId)) out.push(...addedPeople(trigger.before[fieldId], cells[fieldId]));
      else out.push(...personIds(cells[fieldId]));
    } else if (entry.includes("{{")) {
      const value = renderValue(entry, ctx.scope);
      for (const v of Array.isArray(value) ? value : [value]) {
        const uid = refId(v);
        if (uid) out.push(uid);
      }
    } else if (entry) out.push(entry);
  }
  return [...new Set(out)];
}

export const notifyPerson: NodeImpl = async (ctx) => {
  const c = personConfig.parse(ctx.config);
  const inline = ctx.inline;
  const triggerPageId = ctx.trigger.pageId;
  const triggerRowId = ctx.trigger.rowId;
  const trigger = inline ? undefined : triggerValues(ctx);
  let cells = inline ? { ...inline.cells, ...inline.patch } : trigger?.fields ?? {};
  // The runner's read rules apply to the immediate part as to the queued
  // one, whose trigger output leaves hidden properties out (§9.1), and
  // those of a database rule's person to the rule.
  if (inline && !ctx.legacy) cells = ctx.runner ? stripCells(cells, await hiddenFieldsFor(ctx.runner, inline.databasePage, inline.fields)) : {};
  if (inline && ctx.legacy?.rights) cells = stripCells({ ...ctx.legacy.rights.cells, ...inline.patch }, ctx.legacy.rights.hidden);
  const createdBy = inline ? inline.row.created_by : trigger?.createdBy ?? null;
  // The message is formatted (#330): `body` is its plain text (push, chat
  // apps, widgets, the API), `markup` the inline Markdown the inbox and
  // e-mails show – only when there is formatting. Values of placeholders
  // and the record's title are text in it, never Markdown.
  const members = await workspaceMembers(ctx.run.workspaceId);
  const automation = c.kind === "automation" && !!inline;
  const runs = c.message ? renderNotifyRuns(c.message, { template: !automation, value: (raw) => renderText(raw, ctx.scope), members }) : [];
  const trimmed = trimRuns(runs);
  const message = notifyPlain(trimmed);
  let markup: string | null = hasNotifyMarkup(trimmed) ? notifyMarkup(trimmed) : null;
  // The rules' wording (modules/workflows/automations.ts notify()).
  let body: string;
  if (automation) {
    const title = cellText(cells[inline.fields[0]?.id || "title"]) || "Ohne Titel";
    body = message ? `${message} – „${title}“` : `${c.ruleName || "Automation"}: „${title}“ in „${inline.databasePage.title}“`;
    if (markup) markup = `${markup} – „${notifyEscape(title)}“`;
  } else {
    const title = renderText(c.title || "", ctx.scope).trim();
    body = [title, message].filter(Boolean).join(" – ") || ctx.workflowPage?.title || "Workflow";
    if (markup && title) markup = `${notifyEscape(title)} – ${markup}`;
  }
  // Too long to keep whole: the plain text only (cut Markdown could break).
  if (markup && markup.length > MAX_NOTIFY_MARKUP) markup = null;
  // Where the notification points: the trigger's page/record, none, or a placeholder.
  let pageId: string | null = null,
    rowId: string | null = null;
  if (c.link === "trigger" || c.link === undefined) {
    pageId = triggerPageId;
    rowId = triggerRowId;
  } else if (c.link && c.link !== "none") {
    const target = refId(renderValue(c.link, ctx.scope));
    if (target) {
      const [row] = await orm.select({ id: rowsTable.id, page_id: rowsTable.page_id }).from(rowsTable).where(eq(rowsTable.id, target)).limit(1);
      if (row) {
        pageId = row.page_id;
        rowId = row.id;
      } else if ((await orm.select({ one: sql`1` }).from(pagesTable).where(eq(pagesTable.id, target)).limit(1)).length) pageId = target;
    }
  }
  // A link only into the workflow's own workspace.
  // raw: whole-row reads (Page, the recipient as Identity), as other modules read them
  const page = pageId ? await one<Page>("SELECT * FROM pages WHERE id=? AND workspace_id=?", pageId, ctx.run.workspaceId) : undefined;
  if (!page) rowId = null;
  const people = await recipients(ctx, c.to, cells, createdBy);
  if (people.length > MAX_RECIPIENTS) throw new StepError(`Höchstens ${MAX_RECIPIENTS} Empfänger je Schritt.`, "limit");
  if (dryRun(ctx)) return { port: "out", output: { wouldNotify: people, body: body.slice(0, 500), ...(!!markup && { markup }) } };
  let notified = 0;
  for (const uid of people) {
    const member = await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0", uid);
    if (!member) continue;
    const who: Identity = { ...member, groups: [], isAdmin: false };
    // Recipients are members; the link only for those who may see it.
    const m = membersTable;
    if (!(await orm.select({ one: sql`1` }).from(m).where(and(eq(m.workspace_id, ctx.run.workspaceId), eq(m.user_id, uid))).limit(1)).length) continue;
    let linkPage = page?.id ?? null,
      linkRow = rowId;
    if (page && (!(await pageRole(who, page)) || (linkRow && (await hiddenRowIds(who, page)).has(linkRow)))) {
      // The rules notify nobody who may not see the record; workflows send without the link.
      if (c.kind === "automation") continue;
      linkPage = linkRow = null;
    }
    const nid = id();
    const inserted = await changes(
      orm.insert(notificationsTable).values({
        id: nid,
        user_id: uid,
        body: body.slice(0, 500),
        markup,
        page_id: linkPage,
        row_id: linkRow,
        kind: c.kind === "automation" ? "automation" : "workflow",
      }),
    );
    if (!inserted) continue;
    notified++;
    // Channels the node did not choose: their deliveries go again.
    if (c.kind !== "automation") {
      const channels = new Set(c.channels || []);
      if (!channels.has("push")) await orm.delete(pushDeliveriesTable).where(eq(pushDeliveriesTable.notification_id, nid));
      if (!channels.has("messenger")) await orm.delete(messengerDeliveriesTable).where(eq(messengerDeliveriesTable.notification_id, nid));
      if (!channels.has("email")) await orm.update(notificationsTable).set({ emailed_at: nowText() }).where(eq(notificationsTable.id, nid));
    }
  }
  return { port: "out", output: { notified } };
};
// The members of the workspace by id → name: mentions of others become text.
async function workspaceMembers(workspaceId: string) {
  const u = usersTable;
  const m = membersTable;
  const rows = await orm.select({ id: u.id, name: u.name }).from(u).innerJoin(m, eq(m.user_id, u.id)).where(and(eq(m.workspace_id, workspaceId), eq(u.disabled, 0)));
  return new Map(rows.map((r) => [r.id.toLowerCase(), r.name]));
}
// Leading and trailing whitespace of a message goes (as trim() did).
function trimRuns(runs: InlineRun[]): InlineRun[] {
  const out = runs.map((r) => ({ ...r }));
  while (out.length && !isAtom(out[0]) && !(out[0].text = out[0].text.replace(/^\s+/, ""))) out.shift();
  while (out.length && !isAtom(out[out.length - 1]) && !(out[out.length - 1].text = out[out.length - 1].text.replace(/\s+$/, ""))) out.pop();
  return out;
}
export const hasRecipients = (to: NodeRun["config"]["to"]) => Array.isArray(to) && to.some((v) => !isEmpty(v));

/* ---------- Wave 2: e-mail and chat ---------- */

const ADDRESS = /^[^\s@<>",;:()[\]\\]+@[^\s@<>",;:()[\]\\]+\.[^\s@<>",;:()[\]\\]+$/;
const day = () => new Date().toISOString().slice(0, 10);

// Recipients of an e-mail: people (their address, only members) and
// addresses (also from placeholders: a person value, a text with "@").
// `external`: addresses no member has; `dynamic`: those of them that came
// from a placeholder or a property, not written in the node.
export async function mailRecipients(ctx: NodeRun, to: string[]) {
  const trigger = triggerValues(ctx);
  const people = new Set<string>();
  const addresses = new Set<string>();
  const literal = new Set<string>();
  const take = (v: ReturnType<typeof renderValue>, written = false) => {
    for (const x of Array.isArray(v) ? v : [v]) {
      const text = z.string().safeParse(x).data;
      if (text?.includes("@")) {
        addresses.add(text.trim().toLowerCase());
        if (written) literal.add(text.trim().toLowerCase());
      } else if ((z.util.isObject(x) || Array.isArray(x)) && "id" in x) {
        const uid = z.string().safeParse(x.id).data;
        if (uid !== undefined) people.add(uid);
      } else if (text && /^[0-9a-f-]{36}$/i.test(text.trim())) people.add(text.trim());
    }
  };
  for (const entry of to) {
    if (entry === "@runner") {
      if (ctx.runner) people.add(ctx.runner.id);
    } else if (entry === "@actor") {
      if (ctx.actor) people.add(ctx.actor.id);
    } else if (entry === "@creator") {
      if (trigger.createdBy) people.add(trigger.createdBy);
    } else if (entry.startsWith("field:")) take(trigger.fields[entry.slice(6)]);
    else if (entry.includes("{{")) take(renderValue(entry, ctx.scope));
    else take(entry.trim(), true);
  }
  const members = new Map<string, string>();
  for (const uid of people) {
    const [u] = await orm
      .select({ email: usersTable.email })
      .from(usersTable)
      .innerJoin(membersTable, and(eq(membersTable.user_id, usersTable.id), eq(membersTable.workspace_id, ctx.run.workspaceId)))
      .where(and(eq(usersTable.id, uid), eq(usersTable.disabled, 0)))
      .limit(1);
    if (u?.email) members.set(u.email.toLowerCase(), uid);
  }
  const list = [...new Set([...members.keys(), ...addresses])];
  for (const a of list) if (a.length > 254 || !ADDRESS.test(a)) throw new StepError(`„${a.slice(0, 80)}“ ist keine E-Mail-Adresse.`, "validation");
  // External: an address no member of the workspace has.
  const external: string[] = [];
  for (const a of list)
    if (
      !members.has(a) &&
      !(
        await orm
          .select({ one: sql`1` })
          .from(usersTable)
          .innerJoin(membersTable, and(eq(membersTable.user_id, usersTable.id), eq(membersTable.workspace_id, ctx.run.workspaceId)))
          .where(sql`lower(${usersTable.email}) = ${a}`)
          .limit(1)
      ).length
    )
      external.push(a);
  return { list, external, dynamic: external.filter((a) => !literal.has(a)) };
}
export const DYNAMIC_MAIL_OFF = "E-Mails an Adressen außerhalb der Mitglieder, die aus Platzhaltern oder Eigenschaften kommen, sind auf dieser Instanz abgeschaltet – nur im Knoten eingetragene Adressen.";

export const notifyEmail: NodeImpl = async (ctx) => {
  const c = emailConfig.parse(ctx.config);
  const limits = await workflowLimits();
  const { list, external, dynamic } = await mailRecipients(ctx, c.to || []);
  if (!list.length) throw new StepError("Keine Empfänger.", "validation");
  if (list.length > MAX_RECIPIENTS) throw new StepError(`Höchstens ${MAX_RECIPIENTS} Empfänger je Schritt.`, "limit");
  if (external.length && !limits.externalMail) throw new StepError("E-Mails an Adressen außerhalb der Mitglieder sind auf dieser Instanz abgeschaltet.", "permission");
  // An outside address from a placeholder (a form answer, a sender, an AI
  // answer) only when the instance allows it (modules/platform/limits.ts).
  if (dynamic.length && !limits.externalMailDynamic) throw new StepError(DYNAMIC_MAIL_OFF, "permission");
  const subject = headerSafe(renderText(c.subject || "", ctx.scope)).trim().slice(0, 200) || ctx.workflowPage?.title || "Workflow";
  const text = renderText(c.message || "", ctx.scope).slice(0, 20_000);
  if (dryRun(ctx)) return { port: "out", output: { wouldSend: list, subject } };
  if (!mailConfig()) throw new StepError("Auf dieser Instanz ist kein E-Mail-Versand eingerichtet.", "permission");
  // At most FLOWPLAN_WORKFLOW_MAILS_PER_DAY per workflow (counted in this
  // step's transaction, so a retry never counts twice).
  const usage = workflowMailUsageTable;
  await orm
    .insert(usage)
    .values({ page_id: ctx.run.pageId, day: day(), mails: 0 })
    .onConflictDoNothing({ target: [usage.page_id, usage.day] });
  const taken = await changes(
    orm
      .update(usage)
      .set({ mails: sql`${usage.mails} + ${list.length}` })
      .where(and(eq(usage.page_id, ctx.run.pageId), eq(usage.day, day()), sql`${usage.mails} + ${list.length} <= ${limits.mailsPerDay}`)),
  );
  if (!taken) throw new StepError(`Höchstens ${limits.mailsPerDay} E-Mails je Workflow und Tag.`, "limit");
  // The text becomes escaped HTML (§7.4): a value is never markup.
  const paragraphs = text.split(/\n{2,}/).map((p) => mailEscape(p.trim()).replace(/\n/g, "<br>")).filter(Boolean);
  const html = await mailLayout(subject, paragraphs.length ? paragraphs : [""]);
  let sent = 0;
  for (const to of list) if (await queueMail(to, subject, text, html)) sent++;
  return { port: "out", output: { sent } };
};

export const notifyChat: NodeImpl = async (ctx) => {
  const c = chatConfig.parse(ctx.config);
  const text = renderText(c.message || "", ctx.scope).trim().slice(0, 2000);
  const title = renderText(c.title || "", ctx.scope).trim().slice(0, 200);
  if (!text && !title) throw new StepError("Keine Nachricht.", "validation");
  if (dryRun(ctx)) return { port: "out", output: { wouldSend: { webhook: c.webhook, title, text } } };
  const page = ctx.workflowPage;
  const id = await queueWorkflowMessage({
    hookId: c.webhook,
    workspaceId: ctx.run.workspaceId,
    pageId: page?.id || ctx.run.pageId,
    page: page?.title || "Workflow",
    title,
    text,
    url: recordUrl(page?.id || ctx.run.pageId),
    actor: ctx.runner?.name || "K-Note",
    runId: ctx.run.id,
  });
  if (!id) throw new StepError("Der Chat-Webhook gibt es nicht oder er ist nicht für Workflows freigegeben.", "validation");
  return { port: "out", output: { sent: 1 } };
};
