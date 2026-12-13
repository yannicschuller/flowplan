// Image occlusion cards from tape (#814, docs/specs/flashcards.md §5.5):
// "Lernkarten aus Klebeband" in a notebook. The browser draws the sheet
// without its tapes as a picture (modules/notebooks/ui/tape-cards.ts) and
// uploads it to the deck's page; study.occlusion.create then adds one record
// to the deck with that picture in its document and a mask per tape strip
// (data-occlusion, modules/document-model/study-occlusion.ts) – the existing image occlusion
// cards: one card per strip, editable later with "Bildverdeckung
// bearbeiten" like any other.
// - Needs write access to the deck (it adds a record, through rows.import).
// - The deck must be able to hold image occlusion records: of type
//   "occlusion" for all records, or with a card type property (its option
//   for image occlusion – one is added by name when missing). A deck with
//   one fixed other type is refused.
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { filesTable } from "@/modules/platform/db-schema/files";
import { HttpError } from "@/modules/platform/http-error";
import { registeredCommandRunner, type CommandRunner } from "@/modules/platform/command-runner";
import { deckSettings } from "./study-deck";
import { escaped } from "@/modules/document-model/document-server";
import { OCCLUSION_MODES, MAX_MASKS, parseOcclusion } from "../document-model/study-occlusion";
import { typeOfOption, type StudySettings } from "@/modules/shared/study-schema";
import type { Field, Identity, Page } from "@/modules/shared/types";

const input = z.object({
  pageId: z.uuid(),
  fileId: z.uuid(),
  title: z.string().max(200).default(""),
  alt: z.string().max(200).default(""),
  masks: z.array(z.unknown()).min(1).max(MAX_MASKS),
  mode: z.enum(OCCLUSION_MODES).default("hide-all"),
  timeZone: z.string().max(100).optional(),
});
const OCCLUSION_NAME = "Bildverdeckung";

// The cells and document of the record (pure; tests/study-tape.test.ts).
// Null: the deck cannot hold image occlusion records.
export function occlusionRecord(settings: StudySettings, fields: Field[], card: { src: string; alt: string; title: string; occlusion: string }) {
  const cells: Record<string, string> = {};
  if ("fixed" in settings.type) {
    if (settings.type.fixed !== "occlusion") return null;
  } else {
    const { field: typeField, map } = settings.type;
    const field = fields.find((f) => f.id === typeField);
    if (!field) return null;
    // The option that means image occlusion, else one by its name.
    cells[typeField] = field.options?.find((o) => typeOfOption(o, map) === "occlusion") ?? OCCLUSION_NAME;
  }
  const titleId = fields[0]?.id;
  const title = card.title.replace(/\s+/g, " ").trim();
  // The title (the sheet), when the first property is text.
  if (titleId && title && fields[0].type === "text") cells[titleId] = title;
  const html = `<p><img src="${escaped(card.src)}" alt="${escaped(card.alt || title)}" data-occlusion="${escaped(card.occlusion)}"></p>`;
  return { cells, html };
}

export async function createTapeCards(user: Identity, deck: Page, raw: Parameters<CommandRunner>[1]) {
  const data = input.parse(raw);
  if (deck.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  const settings = await deckSettings(deck.id);
  if (!settings) throw new HttpError(409, "Für diese Datenbank sind noch keine Lernkarten eingerichtet.");
  // The picture: a file of the deck's page (uploaded there just before).
  const [picture] = await orm
    .select({ id: filesTable.id })
    .from(filesTable)
    .where(and(eq(filesTable.id, data.fileId), eq(filesTable.page_id, deck.id), isNull(filesTable.deleted_at)))
    .limit(1);
  if (!picture) throw new HttpError(404, "Bild nicht gefunden.");
  const occlusion = parseOcclusion({ v: 1, mode: data.mode, masks: data.masks });
  if (!occlusion) throw new HttpError(400, "Kein Klebeband auf dem Blatt.");
  const [database] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, deck.id)).limit(1);
  const fields: Field[] = JSON.parse(database?.fields || "[]");
  const record = occlusionRecord(settings, fields, { src: `/api/files/${data.fileId}`, alt: data.alt, title: data.title, occlusion: JSON.stringify(occlusion) });
  if (!record) throw new HttpError(409, "Dieser Stapel nimmt keine Bildverdeckungskarten auf – wähle einen mit dem Kartentyp „Bildverdeckung“.");
  await registeredCommandRunner()(user, { action: "rows.import", pageId: deck.id, rows: [record.cells], documents: [record.html], ...(!!data.timeZone && { timeZone: data.timeZone }) }, true);
  return { deckId: deck.id, title: deck.title, cards: occlusion.masks.length };
}
