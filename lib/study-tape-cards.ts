// Image occlusion cards from tape (#814, docs/specs/flashcards.md §5.5):
// "Lernkarten aus Klebeband" in a notebook. The browser draws the sheet
// without its tapes as a picture (components/notebook/tape-cards.ts) and
// uploads it to the deck's page; study.occlusion.create then adds one record
// to the deck with that picture in its document and a mask per tape strip
// (data-occlusion, lib/study-occlusion.ts) – the existing image occlusion
// cards: one card per strip, editable later with "Bildverdeckung
// bearbeiten" like any other.
// - Needs write access to the deck (it adds a record, through rows.import).
// - The deck must be able to hold image occlusion records: of type
//   "occlusion" for all records, or with a card type property (its option
//   for image occlusion – one is added by name when missing). A deck with
//   one fixed other type is refused.
import { z } from "zod";
import { one } from "./db";
import { HttpError } from "./auth";
import { command } from "./api";
import { databaseSettings } from "./database-settings";
import { escaped } from "./document-server";
import { OCCLUSION_MODES, MAX_MASKS, occlusionAttribute } from "./study-occlusion";
import { typeOfOption, type StudySettings } from "./study-schema";
import type { Field, Identity, Page } from "./types";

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
  const cells: Record<string, unknown> = {};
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

export async function createTapeCards(user: Identity, deck: Page, raw: unknown) {
  const data = input.parse(raw);
  if (deck.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  const settings = (await databaseSettings(deck.id)).study;
  if (!settings) throw new HttpError(409, "Für diese Datenbank sind noch keine Lernkarten eingerichtet.");
  // The picture: a file of the deck's page (uploaded there just before).
  if (!(await one("SELECT 1 FROM files WHERE id=? AND page_id=? AND deleted_at IS NULL", data.fileId, deck.id))) throw new HttpError(404, "Bild nicht gefunden.");
  const occlusion = occlusionAttribute({ v: 1, mode: data.mode, masks: data.masks });
  if (!occlusion) throw new HttpError(400, "Kein Klebeband auf dem Blatt.");
  const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", deck.id))?.fields || "[]") as Field[];
  const record = occlusionRecord(settings, fields, { src: `/api/files/${data.fileId}`, alt: data.alt, title: data.title, occlusion });
  if (!record) throw new HttpError(409, "Dieser Stapel nimmt keine Bildverdeckungskarten auf – wähle einen mit dem Kartentyp „Bildverdeckung“.");
  await command(user, { action: "rows.import", pageId: deck.id, rows: [record.cells], documents: [record.html], ...(data.timeZone ? { timeZone: data.timeZone } : {}) }, true);
  return { deckId: deck.id, title: deck.title, cards: (JSON.parse(occlusion) as { masks: unknown[] }).masks.length };
}
