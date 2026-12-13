// Flashcards through a share link or a publication (docs/specs/flashcards.md
// §7.3): the study view of a shared deck shows its cards to browse
// ("Durchblättern", server HTML) and to practise ("Üben", in the browser,
// modules/study/ui/public-practice.tsx). Nothing about a visitor is stored:
// the learning state lives in the visitor's localStorage only, the server
// hands out the cards and nothing else – no counter, no address.
//
// - Access is the link's own (modules/publishing/publication.ts publicPage): password and
//   end date (modules/publishing/share-access.ts), the pages of the share.
// - Only public properties: every property the card mapping reads must be
//   public (publicFieldIds, modules/record-access/public-fields.ts) – else there are no cards
//   at all, as in the app (rather none than half). Private records never.
// - Documents go out as on the published page (publishedHtml): files only
//   through the share's own paths, links outside the share removed.
// - At most PUBLIC_STUDY_PAGE cards per answer; `next` names the offset of
//   the next part.
import { moduleOff } from "@/modules/feature-modules/instance-modules";
import { and, asc, eq, inArray, isNull, like, ne } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { filesTable } from "@/modules/platform/db-schema/files";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { HttpError } from "@/modules/platform/http-error";
import { publicFile, publicPage, publishedHtml } from "@/modules/publishing/publication";
import { publicFieldIds } from "@/modules/record-access/public-fields";
import { effectiveFilterGroup, filterCount, matchesFilterGroup } from "@/modules/database-model/database-filters";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { deriveCards, needsDocument, studyFieldIds, type DerivedCard } from "@/modules/study/study-content";
import { deckSettings, documentHtml } from "@/modules/study/study-deck";
import { choiceCandidates, poolRows, present, withCardInk } from "@/modules/study/study-session";
import { mapAsync } from "@/modules/shared/each-async";
import type { StudySettings } from "@/modules/shared/study-schema";
import type { PublicStudyAnswer } from "@/modules/document-model/public-study-types";
import type { Field, Page, Row, View } from "@/modules/shared/types";

export type { PublicStudyAnswer, PublicStudyCard } from "@/modules/document-model/public-study-types";
export const PUBLIC_STUDY_PAGE = 2000;

// Whether a deck's cards may be shown publicly: every property its mapping
// reads is public (and exists).
export function publicStudyMapping(settings: StudySettings | undefined, fields: Field[]): settings is StudySettings {
  if (!settings) return false;
  const shown = publicFieldIds(fields);
  return studyFieldIds(settings).every((id) => shown.has(id));
}

type Deck = { page: Page; pages: Page[]; fields: Field[]; views: View[]; settings: StudySettings };
// The deck behind a page of the share, or null (no database, no mapping, a
// mapping that reads properties the link does not show).
export async function publicStudyDeck(token: string, pageId?: string): Promise<Deck | null> {
  const { page, pages } = await publicPage(token, pageId);
  // Flashcards switched off for the instance (#386): no public studying.
  if (page.kind !== "database" || (await moduleOff("flashcards")) || (await isEncryptedPage(page))) return null;
  const [raw] = await orm.select({ fields: databasesTable.fields, views: databasesTable.views }).from(databasesTable).where(eq(databasesTable.page_id, page.id)).limit(1);
  if (!raw) return null;
  const fields: Field[] = JSON.parse(raw.fields);
  const settings = await deckSettings(page.id);
  if (!publicStudyMapping(settings, fields)) return null;
  return { page, pages, fields, views: JSON.parse(raw.views), settings };
}

type PublicRow = { id: string; cells: Row["cells"]; content: string | null };
// The records of the deck a visitor sees, in their order: not private,
// only public cells, the study view's filters (sub-decks) applied to them.
async function publicRecords(deck: Deck, view: View | undefined): Promise<PublicRow[]> {
  const shown = publicFieldIds(deck.fields);
  const group = view ? effectiveFilterGroup(view) : null;
  const filtered = !!group && filterCount(group) > 0;
  const now = new Date();
  const out: PublicRow[] = [];
  for (const r of await orm
    .select({ id: rowsTable.id, cells: rowsTable.cells, content: rowsTable.content })
    .from(rowsTable)
    .where(and(eq(rowsTable.page_id, deck.page.id), ne(rowsTable.access, "private")))
    .orderBy(asc(rowsTable.position), asc(rowsTable.id))) {
    const stored: Row["cells"] = JSON.parse(r.cells || "{}");
    const cells = Object.fromEntries(Object.entries(stored).filter(([key]) => shown.has(key)));
    if (filtered && !matchesFilterGroup(cells, group!, deck.fields, now)) continue;
    out.push({ id: r.id, cells, content: r.content });
  }
  return out;
}

async function documentsOf(ids: string[]) {
  const out = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    for (const d of await orm.select({ row_id: rowDocumentsTable.row_id, html: rowDocumentsTable.html }).from(rowDocumentsTable).where(inArray(rowDocumentsTable.row_id, part)))
      out.set(d.row_id, d.html);
  }
  return out;
}
// Cards of records; `publish`: documents as the link serves them.
async function cardsOf(deck: Deck, rows: PublicRow[], publish?: (html: string) => Promise<string>) {
  const needing = rows.filter((r) => needsDocument(deck.settings, r.cells));
  const docs = needing.length ? await documentsOf(needing.map((r) => r.id)) : new Map<string, string>();
  const out = new Map<string, DerivedCard[]>();
  for (const r of rows) {
    let html: string | null = null;
    if (needsDocument(deck.settings, r.cells)) {
      html = documentHtml(r, docs.get(r.id));
      if (publish) html = await publish(html);
    }
    out.set(r.id, deriveCards(deck.settings, deck.fields, r.cells, html));
  }
  return out;
}

// Whether the share serves a file, asked once per file: the deck's own
// files (used by its documents) without scanning every document again.
function fileCheck(token: string, deck: Deck) {
  const known = new Map<string, Promise<boolean>>();
  let own: Promise<Set<string>> | null = null;
  return (fileId: string) => {
    if (!known.has(fileId))
      known.set(
        fileId,
        (async () => {
          own ??= orm
            .select({ id: filesTable.id })
            .from(filesTable)
            .where(and(eq(filesTable.page_id, deck.page.id), isNull(filesTable.deleted_at)))
            .then((list) => new Set(list.map((f) => f.id)));
          if ((await own).has(fileId)) {
            // Files of the database are served when a public record uses
            // them (modules/publishing/publication.ts publicFile) – these documents are.
            const [used] = await orm
              .select({ row_id: rowDocumentsTable.row_id })
              .from(rowDocumentsTable)
              .innerJoin(rowsTable, eq(rowsTable.id, rowDocumentsTable.row_id))
              .where(and(eq(rowsTable.page_id, deck.page.id), ne(rowsTable.access, "private"), like(rowDocumentsTable.html, `%/api/files/${fileId}%`)))
              .limit(1);
            if (used) return true;
          }
          try {
            await publicFile(token, fileId);
            return true;
          } catch {
            return false;
          }
        })(),
      );
    return known.get(fileId)!;
  };
}

// The cards of a shared deck's study view (or of the whole deck), from
// `offset`, at most `limit` (≤ PUBLIC_STUDY_PAGE).
export async function sharedStudyCards(token: string, input: { pageId?: string; viewId?: string; offset?: number; limit?: number }): Promise<PublicStudyAnswer> {
  const deck = await publicStudyDeck(token, input.pageId);
  if (!deck) throw new HttpError(404, "Keine Lernkarten in dieser Freigabe.");
  const view = input.viewId ? deck.views.find((v) => v.id === input.viewId && v.type === "study") : undefined;
  if (input.viewId && !view) throw new HttpError(404, "Ansicht nicht gefunden.");
  const offset = Math.max(0, Math.floor(input.offset || 0));
  const limit = Math.max(1, Math.min(PUBLIC_STUDY_PAGE, Math.floor(input.limit || PUBLIC_STUDY_PAGE)));
  const rows = await publicRecords(deck, view);
  // Every card (without documents published) for the count and the part.
  const all = await cardsOf(deck, rows);
  const flat = rows.flatMap((r) => (all.get(r.id) || []).map((card) => ({ rowId: r.id, sub: card.sub })));
  const part = flat.slice(offset, offset + limit);
  const partRows = new Set(part.map((c) => c.rowId));
  const served = fileCheck(token, deck);
  const published = await cardsOf(
    deck,
    rows.filter((r) => partRows.has(r.id)),
    (html) => publishedHtml(html, token, deck.pages, undefined, served),
  );
  // Choice options come from the backs of the deck's other public cards,
  // the same records all day (as in the app, modules/study/study-session.ts).
  const day = new Date().toISOString().slice(0, 10);
  const pool = poolRows(rows.map((r) => r.id), day);
  const candidates = part.some((c) => published.get(c.rowId)?.some((d) => d.sub === c.sub && d.kind === "choice"))
    ? choiceCandidates(new Map(pool.map((id) => [id, all.get(id) || []])))
    : [];
  const presented = part.flatMap((c) => {
    const card = published.get(c.rowId)?.find((d) => d.sub === c.sub);
    if (!card) return [];
    const { memory: _none, ...shown } = present(card, { rowId: c.rowId, sub: c.sub, memory: null }, candidates);
    return [shown];
  });
  // Handwriting of the published records as pictures (#812).
  const cards = await mapAsync(presented, (card) => withCardInk(card, deck.page));
  const s = deck.settings;
  return {
    pageId: deck.page.id,
    title: deck.page.title,
    viewId: view?.id ?? null,
    settings: {
      newPerDay: s.newPerDay,
      reviewsPerDay: s.reviewsPerDay,
      retention: s.retention,
      learningSteps: s.learningSteps,
      relearningSteps: s.relearningSteps,
      maxInterval: s.maxInterval,
      buryNew: s.buryNew,
      buryReviews: s.buryReviews,
      typedCompare: s.typedCompare,
    },
    total: flat.length,
    offset,
    next: offset + limit < flat.length ? offset + limit : null,
    cards,
  };
}
