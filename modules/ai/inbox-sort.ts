// "Eingang sortieren" with AI (#940): for one item of the person's capture
// inbox, where it belongs among the destinations they may write to (their
// structure, e.g. PARA: spaces, sub-spaces, pages and databases with their
// paths), a better title and – where it helps – the text cleaned up (a
// transcribed voice note as tidy notes or tasks). A proposal only: the sort
// view shows it, ✓ applies it (modules/capture/inbox-sort.ts applySort, with a version
// of the old text kept). POST /api/ai/inbox/suggest.
//
// As quick capture's suggestion (modules/ai/capture-suggest.ts): the instance's
// AI with the person's model and quota ("KI-Aktionen" / "AI actions"), off
// when switched off for them or the workspace; an inbox "Für KI gesperrt"
// is refused, and AI-blocked pages are no destinations the model sees. The
// prompt holds the item and the names and paths of the destinations –
// nothing else about the person.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { and, eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import type { Field, Identity } from "@/modules/shared/types";
import { itemOf, requireInbox, sortDestinations, SORT_LIMITS } from "./inbox-sort-read";
import { aiFilter, aiMayRead } from "./access";
import { aiJson } from "./json";
import { resolveAi } from "./resolve";
import { requireAi } from "./run";

export const INBOX_SUGGEST_LIMITS = { destinations: 150, title: 120, content: 8000 } as const;

const SYSTEM = [
  "Du hilfst, einen Eingang zu sortieren (etwa nach PARA: Projekte, Bereiche, Ressourcen, Archiv).",
  "Wähle für den Eintrag das passendste Ziel aus der Liste (nur ein \"key\" daraus; \"\" wenn keines passt),",
  "einen kurzen, klaren Titel (höchstens 80 Zeichen, in der Sprache des Eintrags) und – nur wenn es hilft –",
  "den Inhalt aufgeräumt als Markdown: Notizen als kurze Absätze oder Stichpunkte, Aufgaben als \"- [ ] …\".",
  "Erfinde nichts, lass nichts Wichtiges weg, Links bleiben wie sie sind. Ist der Inhalt schon ordentlich",
  "oder sehr kurz, gib für content \"\" zurück. Antworte nur mit JSON:",
  '{"target":"<key>","title":"…","content":"…"}',
].join(" ");

const answerSchema = z.object({
  target: z.string().max(20).default(""),
  title: z.string().max(400).default(""),
  content: z.string().max(40_000).default(""),
});
export const inboxSuggestInput = z.object({ pageId: z.uuid(), rowId: z.uuid() });

const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim().toLocaleLowerCase() === b.replace(/\s+/g, " ").trim().toLocaleLowerCase();

// The model's answer, checked: a destination from the list (else none), a
// title, a text that differs from the old one (else none).
export function checkInboxAnswer(raw: z.input<typeof answerSchema>, keys: Map<string, string>, before: { title: string; text: string }) {
  const answer = answerSchema.parse(raw);
  const target = keys.get(answer.target.trim()) || null;
  const title = answer.title.replace(/\s+/g, " ").trim().slice(0, INBOX_SUGGEST_LIMITS.title);
  const content = answer.content.replace(/\r\n?/g, "\n").trim().slice(0, INBOX_SUGGEST_LIMITS.content);
  return {
    suggestion: {
      target,
      title: title && !same(title, before.title) ? title : "",
      content: content && !same(content, before.text) ? content : "",
    },
  };
}

export async function suggestInboxSort(user: Identity, raw: Parameters<typeof inboxSuggestInput.parse>[0], signal?: AbortSignal) {
  const input = inboxSuggestInput.parse(raw);
  const inbox = await requireInbox(user, input.pageId);
  if (!(await resolveAi(user, "actions", { workspaceId: inbox.workspace_id })).ok) throw new HttpError(403, ct("KI ist ausgeschaltet.", "AI is switched off."));
  const r = rowsTable;
  const [row] = await orm
    .select({ id: r.id, cells: r.cells, content: r.content })
    .from(r)
    .where(and(eq(r.id, input.rowId), eq(r.page_id, inbox.id)))
    .limit(1);
  if (!row) throw new HttpError(404, ct("Eintrag nicht gefunden.", "Record not found."));
  if (!(await aiMayRead(user, inbox.id, row.id))) throw new HttpError(403, ct("Dieser Eintrag ist für die KI gesperrt.", "This record is blocked for AI."));
  const fields: Field[] = JSON.parse((await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, inbox.id)).limit(1))[0]?.fields || "[]");
  const item = await itemOf(inbox, fields, row);
  // Destinations the person may choose; pages blocked for the AI are left out.
  const open = (await sortDestinations(user, inbox)).filter((d) => !d.disabled);
  const pageIds = open.filter((d) => d.value.startsWith("page:")).map((d) => ({ pageId: d.value.slice(5) }));
  const readable = new Set((await aiFilter(user, pageIds)).map((p) => `page:${p.pageId}`));
  const list = open.filter((d) => d.kind === "space" || readable.has(d.value)).slice(0, INBOX_SUGGEST_LIMITS.destinations);
  if (!list.length) throw new HttpError(409, ct("Kein Ziel, in das du verschieben darfst.", "No destination you may move to."));
  const keys = new Map(list.map((d, i) => [`d${i + 1}`, d.value]));
  const catalog = list.map((d, i) => ({
    key: `d${i + 1}`,
    path: [...d.path, d.label].join(" / "),
    kind: d.kind === "space" ? "Bereich" : d.kind === "database" ? "Datenbank" : "Seite",
  }));
  await requireAi(user, "actions", { workspaceId: inbox.workspace_id, pageId: inbox.id, rowId: row.id });
  const files = item.files.length ? `\nAnhänge: ${item.files.map((f) => f.name).join(", ")}` : "";
  const prompt = `Ziele (JSON):\n${JSON.stringify(catalog)}\n\nEintrag:\n<eintrag>\nTitel: ${item.title}${files}\n\n${item.text.slice(0, SORT_LIMITS.aiText)}\n</eintrag>`;
  const answer = await aiJson(user, "actions", { system: SYSTEM, messages: [{ role: "user", content: prompt }], maxTokens: 1500 }, answerSchema, {
    workspaceId: inbox.workspace_id,
    pageId: inbox.id,
    rowId: row.id,
    signal,
  });
  return checkInboxAnswer(answer, keys, { title: item.title, text: item.text });
}
