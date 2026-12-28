// A deck as a file (docs/specs/flashcards.md §8.2, §8.3): CSV and Anki's
// .apkg, of the cards the person may study.
import { z } from "zod";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { filesTable } from "@/modules/platform/db-schema/files";
import { cardStatesTable } from "./db-schema/card-states";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { hiddenFileIds } from "@/modules/databases/row-files";
import { escaped } from "@/modules/document-model/document-server";
import { occlusionTargets, toAnkiOcclusion } from "@/modules/document-model/study-occlusion";
import { sidePlain, type CardSide, type DerivedCard } from "./study-content";
import type { StudySettings } from "@/modules/shared/study-schema";
import { htmlToMarkdown, type MarkdownContext } from "@/modules/document-model/markdown";
import { inlineToHtml, toPlain } from "@/modules/shared/inline-markdown";
import { readUpload } from "@/modules/platform/storage";
import { CSV_FORMULA } from "@/modules/shared/cell-text";
import { ct } from "@/modules/platform/content-locale";
import { exportName } from "@/modules/shared/export-name";
import { cardKey } from "./study-queue";
import type { AnkiExportNote } from "./study-anki-export";
import type { Identity, Row } from "@/modules/shared/types";
import { cardsOfRows, deckOf, drainStudyCards, requireDeck, rowsOf, studyable, type Deck } from "./study-deck";
import { zoneFor, zoneInput } from "./study-personal";

const uuid = z.string().uuid();

const exportInput = z.object({ pageId: uuid, state: z.boolean().optional(), zone: zoneInput, viewId: z.string().max(100).optional() });
const csvLinks: MarkdownContext = {
  url: (raw) => (/^(https?:|mailto:)/i.test(raw) ? raw : null),
  linked: () => null,
};
// One line per card the person may study (suspended ones too): the sides
// as written – text as plain text with its {{c1::…}} clozes, documents as
// Markdown (the editor's clozes as {{cN::…}}) – hint, extra, tags, type and
// the card ("" the card, "r" its reverse, "c1" … the clozes). With `state`
// the person's own learning state; nobody else's is ever read. The import
// wizard (modules/study/study-import.ts) reads the file back, one record per line
// with the same front and back.
// The tags of a card as an export may show them: none when the property
// the mapping takes them from is hidden from the person (#491).
async function exportTags(user: Identity, deck: Deck, settings: StudySettings, hidden?: Set<string>) {
  hidden ??= await hiddenFieldsFor(user, deck.page, deck.fields);
  const blocked = !!settings.tags && hidden.has(settings.tags.field);
  return (card: DerivedCard) => (blocked ? [] : card.tags || []);
}
export async function studyExport(user: Identity, raw: z.input<typeof exportInput>) {
  const input = exportInput.parse(raw);
  const deck = await deckOf(user, input.pageId);
  const settings = requireDeck(deck);
  await drainStudyCards(deck.page.id);
  await zoneFor(user, input.zone);
  const { cards } = await studyable(user, deck, settings, input.viewId, true);
  const tagsOf = await exportTags(user, deck, settings);
  const suspended = new Set(
    (
      await orm
        .select({ row_id: cardStatesTable.row_id, sub: cardStatesTable.sub })
        .from(cardStatesTable)
        .where(and(eq(cardStatesTable.user_id, user.id), eq(cardStatesTable.page_id, deck.page.id), eq(cardStatesTable.suspended, 1)))
    ).map((r) => cardKey(r.row_id, r.sub)),
  );
  const text = (side: CardSide | undefined) =>
    !side ? "" : "html" in side ? htmlToMarkdown(side.html, csvLinks).trim() : side.formatted ? toPlain(side.text) : side.text;
  const types = { basic: ct("Vorder-/Rückseite", "Front/back"), cloze: ct("Lückentext", "Cloze"), typed: ct("Eintippen", "Typed"), choice: ct("Multiple Choice", "Multiple choice"), occlusion: ct("Bildverdeckung", "Image occlusion") } satisfies Record<string, string>;
  const states = { 0: ct("Neu", "New"), 1: ct("Lernen", "Learning"), 2: ct("Wiederholung", "Review||card state"), 3: ct("Wiederlernen", "Relearning") } satisfies Record<number, string>;
  const header = [ct("Vorderseite", "Front"), ct("Rückseite", "Back||card"), ct("Hinweis", "Hint"), ct("Zusatz", "Extra"), "Tags", ct("Kartentyp", "Card type"), ct("Karte", "Card")];
  if (input.state) header.push(ct("Zustand", "State"), ct("Fällig", "Due||cards"), ct("Stabilität (Tage)", "Stability (days)"), ct("Schwierigkeit", "Difficulty"), ct("Wiederholungen", "Reviews"), ct("Vergessen", "Lapses"), ct("Ausgesetzt", "Suspended"));
  const lines: string[][] = [];
  const sorted = [...cards].sort((a, b) => a.position - b.position || (a.rowId < b.rowId ? -1 : a.rowId > b.rowId ? 1 : 0) || (a.sub < b.sub ? -1 : 1));
  for (let i = 0; i < sorted.length; i += 500) {
    const part = sorted.slice(i, i + 500);
    const derived = await cardsOfRows(settings, deck.fields, await rowsOf(deck.page.id, [...new Set(part.map((c) => c.rowId))]));
    for (const c of part) {
      const card = derived.get(c.rowId)?.find((d) => d.sub === c.sub);
      if (!card) continue;
      // The record's sides as written (a reverse card names them as the
      // record does, so the file reads back as one record per line).
      const record = card.sub === "r" ? { front: card.back, back: card.front } : card;
      const line = [text(record.front), text(record.back), text(card.hint), text(card.extra), tagsOf(card).join(", "), types[card.kind] || card.kind, card.sub];
      if (input.state) {
        const m = c.memory;
        line.push(
          states[m?.state ?? 0],
          m ? (m.state === 2 && m.dueDay ? m.dueDay : new Date(m.due).toISOString()) : "",
          m ? String(Math.round(m.stability * 100) / 100) : "",
          m ? String(Math.round(m.difficulty * 100) / 100) : "",
          m ? String(m.reps) : "0",
          m ? String(m.lapses) : "0",
          suspended.has(cardKey(c.rowId, c.sub)) ? ct("ja", "yes") : "",
        );
      }
      lines.push(line);
    }
  }
  const cell = (value: string) => {
    const safe = CSV_FORMULA.test(value) ? `'${value}` : value;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return {
    name: `${exportName(deck.page.title || ct("Lernkarten", "Flashcards")).slice(0, 80)}.csv`,
    csv: "﻿" + [header, ...lines].map((l) => l.map(cell).join(",")).join("\r\n") + "\r\n",
    cards: lines.length,
  };
}

// ---- Anki export (§8.2) ----

const subdeckName = z.string().trim().transform((name) => name.slice(0, 200));
// Media of an .apkg at most (the ZIP stays below 100 MB).
const ANKI_EXPORT_MEDIA_BYTES = 80 * 1024 * 1024;
// The cards the person may study (with the view's filters, suspended ones
// too) as Anki notes, one per record: the sides as written – text as HTML,
// documents with their images and sounds as media, clozes as {{cN::…}},
// formulas as \(…\) – tags, and the select "Deck" (as the Anki import
// creates it) as the sub-deck. Only files of this database go along. No
// learning state (it stays in Flowplan).
export async function studyAnkiExport(user: Identity, raw: z.input<typeof exportInput>) {
  const input = exportInput.parse(raw);
  const deck = await deckOf(user, input.pageId);
  const settings = requireDeck(deck);
  await drainStudyCards(deck.page.id);
  const { cards } = await studyable(user, deck, settings, input.viewId, true);
  const { ankiFieldHtml, buildAnkiPackage } = await import("./study-anki-export");
  const allowed = new Set(cards.map((c) => cardKey(c.rowId, c.sub)));
  const position = new Map<string, number>();
  for (const c of cards) position.set(c.rowId, Math.min(position.get(c.rowId) ?? Infinity, c.position));
  const rowIds = [...position.keys()].sort((a, b) => position.get(a)! - position.get(b)! || (a < b ? -1 : 1));
  const hiddenProps = await hiddenFieldsFor(user, deck.page, deck.fields);
  const tagsOf = await exportTags(user, deck, settings, hiddenProps);
  const deckField = deck.fields.find((f) => f.type === "select" && /^deck$/i.test(f.name.trim()) && !hiddenProps.has(f.id));
  const files = new Map<string, string>();
  const fileName = (fileId: string) => {
    const key = fileId.toLowerCase();
    if (!files.has(key)) files.set(key, "");
    return key;
  };
  const html = (side: CardSide | undefined) =>
    !side ? "" : "html" in side ? ankiFieldHtml(side.html, fileName) : side.formatted ? inlineToHtml(side.text) : escaped(side.text).replace(/\n/g, "<br>");
  type Note = AnkiExportNote;
  const notes: Note[] = [];
  for (let i = 0; i < rowIds.length; i += 500) {
    const part = rowIds.slice(i, i + 500);
    const stored = await rowsOf(deck.page.id, part);
    const derived = await cardsOfRows(settings, deck.fields, stored);
    const cellsOf = new Map<string, Row["cells"]>(stored.map((r) => [r.id, JSON.parse(r.cells || "{}")]));
    for (const rowId of part) {
      const list = (derived.get(rowId) || []).filter((c) => allowed.has(cardKey(rowId, c.sub)));
      if (!list.length) continue;
      const first = list.find((c) => c.sub === "") || list[0];
      const subdeck = deckField ? subdeckName.safeParse(cellsOf.get(rowId)?.[deckField.id]).data || undefined : undefined;
      const tags = tagsOf(first);
      const hint = html(first.hint),
        extra = html(first.extra);
      if (first.kind === "occlusion") {
        // One Image Occlusion note per picture: its masks as Anki's
        // "Occlusion" field, a card per mask or group (cloze N → N-1).
        for (const src of new Set(list.map((c) => c.occlusion!.src))) {
          const cardsOfImage = list.filter((c) => c.occlusion!.src === src);
          const { mode, masks, texts, alt } = cardsOfImage[0].occlusion!;
          const occlusion = { v: 1 as const, mode, masks, ...(!!texts && { texts }) };
          // The header and Back Extra as Anki writes them: text without a
          // paragraph around it.
          const onlyParagraph = (text: string) => /^<p>((?:(?!<\/?p\b)[\s\S])*)<\/p>$/.exec(text)?.[1] ?? text;
          const keys = occlusionTargets(occlusion).map((t) => t.key);
          notes.push({
            kind: "occlusion",
            fields: [toAnkiOcclusion(occlusion), ankiFieldHtml(`<img src="${escaped(src)}" alt="${escaped(alt)}">`, fileName), onlyParagraph(html(first.front)), onlyParagraph(html(first.back)), extra],
            ords: cardsOfImage.map((c) => keys.indexOf(c.sub)).filter((i) => i >= 0),
            tags,
            subdeck,
          });
        }
        continue;
      }
      if (first.kind === "cloze") {
        const text = first.cloze?.on === "back" ? first.back : first.front;
        const other = first.cloze?.on === "back" ? first.front : first.back;
        notes.push({ kind: "cloze", fields: [html(text), html(other), hint, extra], ords: list.map((c) => (c.cloze?.n ?? 1) - 1), tags, subdeck });
        continue;
      }
      let front = html(first.front);
      if (first.kind === "choice") {
        const options = [sidePlain(first.back), ...(first.choices || [])].sort((a, b) => a.localeCompare(b));
        front += `<ul>${options.map((o) => `<li>${escaped(o)}</li>`).join("")}</ul>`;
      }
      const kind = first.kind === "typed" ? "typed" : first.kind === "basic" && list.some((c) => c.sub === "r") ? "reversed" : "basic";
      notes.push({ kind, fields: [front, html(first.back), hint, extra], ords: kind === "reversed" ? list.map((c) => (c.sub === "r" ? 1 : 0)) : [0], tags, subdeck });
    }
  }
  // The media: files of this database the sides show.
  const media: { name: string; data: Buffer }[] = [];
  const names = new Map<string, string>();
  const taken = new Set<string>();
  let bytes = 0,
    skipped = 0;
  // Not the files hidden from the person (#497): those of records they may
  // not see (modules/databases/row-files.ts) and those in the trash.
  const hiddenFiles = new Set([...(await hiddenFileIds(user, deck.page))].map((h) => h.toLowerCase()));
  const ids = [...files.keys()].filter((fid) => !hiddenFiles.has(fid));
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    for (const f of await orm
      .select({ id: filesTable.id, name: filesTable.name, size: filesTable.size })
      .from(filesTable)
      .where(and(eq(filesTable.page_id, deck.page.id), isNull(filesTable.deleted_at), inArray(filesTable.id, part)))) {
      if (bytes + Number(f.size) > ANKI_EXPORT_MEDIA_BYTES) {
        skipped++;
        continue;
      }
      const data = await readUpload(f.id);
      if (!data) continue;
      let name = (f.name || "datei").replace(/[^\u0020-\uffff]|[\\/:*?"<>|]/g, "_").slice(0, 120) || "datei";
      if (taken.has(name.toLowerCase())) name = `${f.id.slice(0, 8)}-${name}`;
      taken.add(name.toLowerCase());
      names.set(f.id.toLowerCase(), name);
      bytes += data.length;
      media.push({ name, data });
    }
  }
  // File references become the media names; others are dropped.
  const withMedia = (field: string) =>
    field
      .replace(/\[sound:([0-9a-f-]{36})\]/gi, (_, fid: string) => (names.has(fid.toLowerCase()) ? `[sound:${names.get(fid.toLowerCase())}]` : ""))
      .replace(/<img src="([0-9a-f-]{36})"[^>]*>/gi, (_, fid: string) => (names.has(fid.toLowerCase()) ? `<img src="${escaped(names.get(fid.toLowerCase())!)}">` : ""));
  for (const note of notes) note.fields = note.fields.map(withMedia);
  return {
    name: `${exportName(deck.page.title || ct("Lernkarten", "Flashcards")).slice(0, 80)}.apkg`,
    bytes: await buildAnkiPackage(deck.page.title || ct("Lernkarten", "Flashcards"), notes, media),
    notes: notes.length,
    skippedMedia: skipped,
  };
}
