// "An Journaltag anhängen" (#250): Markdown with placeholders into the day
// of a journal – today, yesterday (in the workflow's time zone) or a date
// from a placeholder – at the end of the day or below one of its headings
// (modules/journal/journal-place.ts, as carried tasks are placed, #247). A missing day
// is made as opening the journal would make it (modules/journal/journal.ts
// ensureJournalDay: the template, carried tasks by the journal's setting).
// As the person the workflow runs as and with their rights: they must be
// able to edit the journal; journals behind a PIN, locked pages and
// encrypted spaces are refused, as for every page action.
//
// The Markdown is the author's: placeholders are taken out before it is
// parsed and their values put back as text nodes afterwards (page values as
// page links), so a value never becomes markup (docs/specs/workflows.md
// §7.4) – the same rule as "An Seite anhängen".
import { errorMessage } from "@/modules/platform/error-message";
import { Node as PMNode } from "@tiptap/pm/model";
import { and, eq, isNull } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { pageRole } from "@/modules/workspaces/permissions";
import { htmlJson } from "@/modules/document-model/document-server";
import { markdownToHtml } from "../markdown-import";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { ensureJournalDay } from "@/modules/journal/journal";
import { placeBlocks } from "@/modules/document-model/journal-place";
import type { Page } from "@/modules/shared/types";
import { aiCompletedItems, completedLine, completedSection } from "@/modules/ai/journal-completed";
import { completedValue } from "@/modules/workflows/nodes/journal-completed";
import { evaluatePlaceholder, parseTemplate, valueText, type RenderScope } from "@/modules/workflows/placeholders";
import { behindJournalPin } from "@/modules/workspaces/lock-ancestors";
import { isWorkflowText, pageValue } from "@/modules/workflows/nodes/data";
import { changeDocument, dueDay, pageLinkOf } from "@/modules/workflows/nodes/pages";
import { dryRun, StepError, type NodeImpl, type NodeRun } from "@/modules/workflows/nodes/types";
import { registerNodeImpls } from "@/modules/workflows/node-registry";

type Json = { type: string; attrs?: PMNode["attrs"]; content?: Json[]; text?: string; marks?: { type: string; attrs?: PMNode["attrs"] }[] };
export type JournalAppendConfig = {
  journal: string;
  day?: "today" | "yesterday" | "date";
  date?: string;
  content: string;
  place?: "end" | "heading";
  heading?: string;
};

// Placeholders stand in the Markdown as these markers while it is parsed.
const OPEN = "",
  CLOSE = "";
const MARKER = new RegExp(`${OPEN}(\\d+)${CLOSE}`, "g");
const SAFE_HREF = /^(?:https?:|mailto:|\/|#)/i;

// The Markdown as document blocks, with the placeholders' values as text.
export function markdownBlocks(markdown: string, scope: RenderScope): Json[] {
  const values: unknown[] = [];
  let source = "";
  const parts = parseTemplate(markdown);
  parts.forEach((s, index) => {
    if (isWorkflowText(s)) {
      source += s.replace(/[]/g, "");
      return;
    }
    const value = evaluatePlaceholder(s, scope);
    // A placeholder alone on its line – such as an AI step's answer – is
    // Markdown itself (#376): headings, lists and tasks become blocks.
    // Within a line or in a link it stays text, so a "#" or "*" in a
    // record's value is just a character there.
    const next = parts[index + 1];
    const alone = /(^|\n)[ \t]*$/.test(source) && (next === undefined || (isWorkflowText(next) && /^[ \t]*(\n|$)/.test(next)));
    if (alone && isWorkflowText(value)) {
      // Its line breaks stay line breaks (two spaces at the end of a
      // line), as for values within a line – except in code blocks.
      let fenced = false;
      const broken = value
        .split("\n")
        .map((line) => {
          if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
          return fenced || !line.trim() || /^\s*(```|~~~)/.test(line) ? line : `${line.replace(/\s+$/, "")}  `;
        })
        .join("\n");
      source += broken.replace(/[]/g, "").replace(/[^\t\n\u0020-\uffff]/g, "");
      return;
    }
    values.push(value);
    source += `${OPEN}${values.length - 1}${CLOSE}`;
  });
  const { content } = htmlJson(markdownToHtml(source));
  const text = (i: number) => valueText(values[i], scope.locale, scope.timeZone).replace(/[^\t\n\u0020-\uffff]/g, "");
  // Attributes (a link's address, an image's source …): the value as text,
  // URL-encoded in addresses; an address that does not start with a fixed
  // scheme loses its link.
  const attrs = (a: PMNode["attrs"] | undefined, url: boolean) =>
    a &&
    Object.fromEntries(
      Object.entries(a).map(([k, v]) => [k, isWorkflowText(v) ? v.replace(MARKER, (_, i) => (url ? encodeURIComponent(text(Number(i))) : text(Number(i)))) : v]),
    );
  const marks = (list: Json["marks"]) =>
    list
      ?.map((m) => (m.type === "link" ? { ...m, attrs: attrs(m.attrs, true) } : m))
      .filter((m) => m.type !== "link" || SAFE_HREF.test(String(m.attrs?.href || "")));
  const walk = (node: Json, code: boolean): Json[] => {
    if (node.type === "text") {
      const own = marks(node.marks);
      const out: Json[] = [];
      const push = (t: string, extra?: Json["marks"]) => {
        if (!t) return;
        const m = [...(own || []), ...(extra || [])];
        // Line breaks of a value: real line breaks, except in code.
        const lines = code ? [t] : t.split("\n");
        lines.forEach((line, i) => {
          if (i) out.push({ type: "hardBreak" });
          if (line) out.push({ type: "text", text: line, ...(!!m.length && { marks: m }) });
        });
      };
      let last = 0;
      const raw = node.text || "";
      for (const match of raw.matchAll(MARKER)) {
        push(raw.slice(last, match.index));
        const value = values[Number(match[1])];
        const link = pageLinkOf(value);
        if (link && !own?.some((m) => m.type === "link")) push(link.title || link.id, [{ type: "link", attrs: { href: `/#page=${link.id}` } }]);
        else push(text(Number(match[1])));
        last = match.index! + match[0].length;
      }
      push(raw.slice(last));
      return out;
    }
    const content = node.content?.flatMap((child) => walk(child, code || node.type === "codeBlock"));
    return [{ ...node, ...(!!node.attrs && { attrs: attrs(node.attrs, ["image", "media", "linkCard"].includes(node.type)) }), ...(!!content && { content }) }];
  };
  const blocks = Array.isArray(content) ? content.flatMap((n) => walk(n, false)) : [];
  // Nothing but empty lines (no content, or only empty values): nothing.
  return blocks.every((b) => b.type === "paragraph" && !b.content?.length) ? [] : blocks;
}

const zonedDay = (timeZone: string) => {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
};
// The date of the day: today or yesterday in the workflow's time zone (as
// $today), or a date (a placeholder on one, a moment's day in that zone).
function targetDate(ctx: NodeRun, c: Pick<JournalAppendConfig, "day" | "date">) {
  const today = isWorkflowText(ctx.scope.values.$today) && /^\d{4}-\d{2}-\d{2}$/.test(ctx.scope.values.$today) ? ctx.scope.values.$today : zonedDay(ctx.scope.timeZone || "UTC");
  const day = c.day || "today";
  if (day === "today") return { date: today, today };
  if (day === "yesterday") {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return { date: d.toISOString().slice(0, 10), today };
  }
  const date = dueDay(ctx, c.date || "");
  if (!date) throw new StepError("Kein Datum für den Journaltag.", "validation");
  return { date, today };
}

// "Journaltag lesen" (#273): a day's text and its list "An diesem Tag
// erledigt" for the steps after it – a workflow started by hand or on a
// schedule has no journal day of its own, and an AI step only knows what
// its prompt carries. As the person it runs as: the journal must be
// readable for them, journals behind a PIN and encrypted spaces are
// refused. The completed list as in `completedValue`; the AI step checks the
// day (or the journal) again through its sources. A day not made yet reads
// as empty text with the day's completed list. Changes nothing.
export const journalRead: NodeImpl = async (ctx) => {
  const c = ctx.config;
  if (!ctx.runner) throw new StepError("Keine ausführende Person.", "permission");
  const runner = ctx.runner;
  // raw: whole-row reads of pages (Page), as other modules read them
  const journal = c.journal ? await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", String(c.journal)) : undefined;
  if (!journal || journal.kind !== "journal" || journal.workspace_id !== ctx.run.workspaceId || !(await pageRole(runner, journal)))
    throw new StepError("Das Journal gibt es nicht (mehr).", "validation");
  if (await behindJournalPin(journal)) throw new StepError("Dieses Journal ist mit einer PIN gesperrt – Workflows lesen es nicht.", "permission");
  if (await isEncryptedPage(journal)) throw new StepError("Das Journal liegt in einem verschlüsselten Bereich, dort kann der Server nichts lesen.", "validation");
  const { date } = targetDate(ctx, c);
  const existing = await one<Page>("SELECT * FROM pages WHERE parent_id=? AND journal_date=? AND deleted_at IS NULL", journal.id, date);
  const day = existing && (await pageRole(runner, existing)) ? existing : null;
  const dayValue = day ? await pageValue(day.id) : null;
  const list = await aiCompletedItems(runner, day || { id: "", workspace_id: journal.workspace_id, parent_id: journal.id, journal_date: date }, ctx.scope.timeZone || "UTC");
  const section = completedSection(list, ctx.scope.locale);
  return {
    port: "out",
    output: {
      content: [dayValue?.text.trim() || "", section].filter(Boolean).join("\n\n"),
      completed: list ? list.items.map((item) => completedLine(item, ctx.scope.locale)) : [],
      day: dayValue,
      date,
      journal: await pageValue(journal.id, { text: false }),
      found: !!day,
    },
  };
};

function journalPlace(c: Pick<JournalAppendConfig, "place" | "heading">) {
  return c.place === "heading" ? { at: "heading" as const, heading: c.heading || "" } : { at: "end" as const };
}

export const journalAppend: NodeImpl = async (ctx) => {
  const c = ctx.config;
  if (!ctx.runner) throw new StepError("Keine ausführende Person.", "permission");
  const runner = ctx.runner;
  // raw: whole-row reads of pages (Page), as other modules read them
  const journal = c.journal ? await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", String(c.journal)) : undefined;
  if (!journal || journal.kind !== "journal" || journal.workspace_id !== ctx.run.workspaceId) throw new StepError("Das Journal gibt es nicht (mehr).", "validation");
  const role = await pageRole(runner, journal);
  if (!role) throw new StepError("Das Journal gibt es nicht (mehr).", "validation");
  if (role !== "editor" && role !== "owner") throw new StepError(`${runner.name || runner.email} darf das Journal „${journal.title || "Ohne Titel"}“ nicht bearbeiten.`, "permission");
  if (await behindJournalPin(journal)) throw new StepError("Dieses Journal ist mit einer PIN gesperrt – Workflows schreiben nicht hinein.", "permission");
  if (journal.locked) throw new StepError("Diese Seite ist schreibgeschützt.", "validation");
  if (await isEncryptedPage(journal)) throw new StepError("Das Journal liegt in einem verschlüsselten Bereich, dort kann der Server nichts schreiben.", "validation");
  const { date, today } = targetDate(ctx, c);
  if (date > today) throw new StepError("In einen künftigen Tag lässt sich noch nichts schreiben – der Tag entsteht erst, wenn er beginnt.", "validation");
  const blocks = markdownBlocks(isWorkflowText(c.content) ? c.content : "", ctx.scope);
  if (!blocks.length) throw new StepError("Es gibt nichts anzuhängen.", "validation");
  const place = journalPlace(c);
  const p = pagesTable;
  const [existing] = await orm
    .select({ id: p.id })
    .from(p)
    .where(and(eq(p.parent_id, journal.id), eq(p.journal_date, date), isNull(p.deleted_at)))
    .limit(1);
  if (dryRun(ctx))
    return {
      port: "out",
      output: { wouldAppend: { journal: journal.id, date, newDay: !existing, blocks: blocks.length, place: place.at, heading: place.heading ?? "" }, day: existing ? await pageValue(existing.id) : null, date, journal: await pageValue(journal.id, { text: false }), completed: await completedValue(runner, existing?.id, ctx.scope.timeZone, ctx.scope.locale) },
    };
  let dayId: string;
  let created = false;
  try {
    ({ dayId, created } = await ensureJournalDay(runner, journal, date, today));
  } catch (e) {
    throw new StepError(errorMessage(e) ?? "", "validation");
  }
  const day = (await one<Page>("SELECT * FROM pages WHERE id=?", dayId))!;
  if (day.locked) throw new StepError("Diese Seite ist schreibgeschützt.", "validation");
  await changeDocument(ctx, day, (doc, schema) => {
    const added = blocks.map((b) => PMNode.fromJSON(schema, b));
    const children: PMNode[] = [];
    doc.content.forEach((n) => children.push(n));
    // An empty day (one empty line): the blocks take its place.
    const empty = children.length === 1 && children[0].type.name === "paragraph" && !children[0].content.size;
    return doc.type.create(doc.attrs, placeBlocks(empty ? [] : children, added, place, "end"));
  });
  return { port: "out", output: { day: await pageValue(dayId), date, journal: await pageValue(journal.id, { text: false }), created, completed: await completedValue(runner, dayId, ctx.scope.timeZone, ctx.scope.locale) } };
};

// Registered with the engine's registry (modules/workflows/node-registry.ts),
// as modules/workflows/nodes/index.ts registers the other node types; loaded
// by the entries that run workflows (modules/api/data-steps.ts and
// modules/api/workers/job-worker.ts).
registerNodeImpls({ "action.journal.append": journalAppend, "action.journal.read": journalRead }, new Set());
