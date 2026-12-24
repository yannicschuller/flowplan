// Everything a journal offers beyond one page per day: a template for new
// days, trackers per day (mood, sleep, sport …), place and photos, reviews
// of a week or month, the day's appointments and a PIN lock.
import * as Y from "yjs";
import { Node as PMNode } from "@tiptap/pm/model";
import { prosemirrorJSONToYDoc, yDocToProsemirrorJSON } from "y-prosemirror";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { and, desc, eq, isNotNull, isNull, lt, sql as q } from "drizzle-orm";
import { all, audit, id, lockFor, one, refuseKeeping, run, nowText, sql } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { journalEntriesTable } from "@/modules/platform/db-schema/journal-entries";
import { journalSettingsTable } from "@/modules/platform/db-schema/journal-settings";
import { journalUnlocksTable } from "@/modules/platform/db-schema/journal-unlocks";
import { loginFailuresTable } from "@/modules/platform/db-schema/login-failures";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { passkeysTable } from "@/modules/platform/db-schema/passkeys";
import { publicationPagesTable } from "@/modules/platform/db-schema/publication-pages";
import { publicationsTable } from "@/modules/platform/db-schema/publications";
import { shareLinksTable } from "@/modules/platform/db-schema/share-links";
import { usersTable } from "@/modules/platform/db-schema/users";
import { documentSchema } from "@/modules/document-model/document-schema";
import { isContinuedTask, taskStatusOf } from "@/modules/document-model/task-status";
import { failuresSince } from "@/modules/auth/login-failures";
import { htmlState, stateHtml } from "@/modules/document-model/document-server";
import { HttpError } from "@/modules/platform/http-error";
import { appUnlockInfo, dropAppUnlockTarget } from "@/modules/auth/app-unlock";
import { isGuest, memberRole, pageRole, requirePage } from "@/modules/workspaces/permissions";
import { isCellText } from "@/modules/database-model/empty-value";
import { calendarRange } from "@/modules/database-model/database-calendar";
import { visibleRows } from "@/modules/record-access/row-access";
import { cellText } from "@/modules/shared/cell-text";
import {
  occurrenceDates,
  parseRecurrence,
  recurrenceSchema,
  type Recurrence,
} from "@/modules/shared/recurrence";
import { Temporal, validZone } from "@/modules/shared/date-values";
import { safeFetch } from "@/modules/platform/safe-fetch";
import type { Field, Identity, Page, Row, View } from "@/modules/shared/types";
import { dayEntry, imagePattern, journalReview, plainText, words, type EntryData } from "@/modules/document-model/journal-review";
import {
  EVENTS_ICS,
  TEMPLATE_LIMIT,
  defaultTrackers,
  ensureSettings,
  journalDayTitleFormats,
  journalDayTitlePattern,
  journalOptionsSchema,
  journalSettings,
  journalSidebarModes,
  setJournalOptions,
  trackerSchema,
  type JournalOptions,
  type Tracker,
} from "./journal-options";

export { dayEntry, journalReview, plainText, words, type EntryData };
export {
  EVENTS_ICS,
  TEMPLATE_LIMIT,
  defaultTrackers,
  journalDayTitleFormats,
  journalDayTitlePattern,
  journalOptionsSchema,
  journalSettings,
  journalSidebarModes,
  setJournalOptions,
  trackerSchema,
  type JournalOptions,
  type Tracker,
};
import { dropLiveProjections } from "@/modules/document-model/shared-live";
import { JOURNAL_TREE } from "@/modules/page-locks/lock-descendants";
import { journalLocked, settingsRow } from "@/modules/page-locks/page-locks";

let cachedSchema: Awaited<ReturnType<typeof documentSchema>> | undefined;
const schema = () => (cachedSchema ??= documentSchema());

// The journal a page belongs to: the journal itself or the one of a day.
export async function journalOf(page: Page) {
  if (page.kind === "journal") return page;
  if (!page.journal_date || !page.parent_id) return null;
  // Raw SQL: the row is read as a Page (modules/shared/types), a shape the table's schema does not give.
  return await one<Page>(
    "SELECT * FROM pages WHERE id=? AND kind='journal'",
    page.parent_id,
  ) || null;
}

// ---- Template ----

// Template HTML goes through the document schema, so it is as safe as any
// stored document. Tasks start unchecked and without a day of origin.
export function normalizeTemplate(html: string) {
  if (html.length > TEMPLATE_LIMIT)
    throw new HttpError(413, "Die Vorlage ist zu lang.");
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, htmlState(html));
  const doc = PMNode.fromJSON(schema(), yDocToProsemirrorJSON(ydoc, "default"));
  ydoc.destroy();
  const fresh = resetTasks(doc);
  if (!fresh.textContent.trim() && !hasAtoms(fresh)) return "";
  const built = prosemirrorJSONToYDoc(schema(), fresh.toJSON(), "default");
  const result = stateHtml(built);
  built.destroy();
  return result;
}
function hasAtoms(doc: PMNode) {
  let found = false;
  doc.descendants((node) => {
    if (node.isAtom && node.type.name !== "hardBreak") found = true;
    return !found;
  });
  return found;
}
function resetTasks(doc: PMNode): PMNode {
  const walk = (node: PMNode): PMNode => {
    if (node.isText || node.isLeaf) return node;
    const children: PMNode[] = [];
    node.forEach((child) => children.push(walk(child)));
    const attrs =
      node.type.name === "taskItem"
        ? { ...node.attrs, checked: false, status: null, symbol: null, journalSince: null, journalContinued: null, journalWas: null }
        : node.attrs;
    return node.type.create(attrs, children, node.marks);
  };
  return walk(doc);
}
// The template as document nodes, for a new day.
export async function templateNodes(
  journalId: string,
  target: Awaited<ReturnType<typeof documentSchema>> = schema(),
): Promise<PMNode[]> {
  return templateNodesOf((await journalSettings(journalId)).template, target);
}
// The nodes of one version of a template (stored HTML).
export function templateNodesOf(
  html: string,
  target: Awaited<ReturnType<typeof documentSchema>> = schema(),
): PMNode[] {
  if (!html) return [];
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, htmlState(html));
  const doc = PMNode.fromJSON(target, yDocToProsemirrorJSON(ydoc, "default"));
  ydoc.destroy();
  const nodes: PMNode[] = [];
  doc.forEach((node) => nodes.push(node));
  return nodes;
}
// Texts of the template's tasks: they come back every day by themselves and
// are not carried over as well.
export async function templateTaskTexts(journalId: string, nodes?: Awaited<ReturnType<typeof templateNodes>>) {
  if (nodes === undefined) nodes = await templateNodes(journalId);
  const texts = new Set<string>();
  for (const node of nodes)
    node.descendants((child) => {
      if (child.type.name === "taskItem") texts.add(child.textContent.trim());
      return true;
    });
  return texts;
}
// Text as a person reads it (#547): spaces of any kind (no-break, the
// editor's, several in a row) count as one, invisible ones as none, and
// none at the ends of a line.
export const readableText = (text: string) =>
  text.normalize("NFKC").replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, "").replace(/\s+/g, " ").trim();
// What a day holds of its own, as a list of lines: the text of every line
// and block (marks, attributes like block ids, headings or lists around it
// do not matter), atoms such as images or dividers, and tasks with their
// state. Left out: empty lines and line breaks, tasks carried over from an
// earlier day and still open – or copied on from there (#469) –, empty
// open tasks, and open tasks whose text is in `daily` (the template's own,
// which come back every day). Empty: nothing of its own.
export function contentLines(doc: PMNode, date: string, daily: Set<string> = new Set()) {
  const lines: string[] = [];
  const atomsIn = (node: PMNode) => {
    const atoms: string[] = [];
    node.descendants((child) => {
      if (child.isAtom && !child.isText && child.type.name !== "hardBreak") atoms.push(child.type.name);
      return true;
    });
    return atoms;
  };
  const visit = (node: PMNode) => {
    if (node.type.name === "taskItem") {
      const text = readableText(node.textContent);
      const carried = isCellText(node.attrs.journalSince) && node.attrs.journalSince < date;
      const open = !node.attrs.checked;
      if ((open || isContinuedTask(node.attrs)) && carried) return;
      const atoms = atomsIn(node);
      if (open && (daily.has(text) || (!text && !atoms.length))) return;
      lines.push(`task:${taskStatusOf(node.attrs)}:${text}:${atoms.join(",")}`);
      return;
    }
    if (node.isTextblock) {
      const text = readableText(node.textContent);
      const atoms = atomsIn(node);
      if (text || atoms.length) lines.push(`${text}:${atoms.join(",")}`);
      return;
    }
    if (node.isAtom && !node.isText) {
      if (node.type.name !== "hardBreak") lines.push(`atom:${node.type.name}`);
      return;
    }
    node.forEach(visit);
  };
  doc.forEach(visit);
  return lines;
}
// Whether anything was written on that day: text, media, new or completed
// tasks. Tasks carried over from an earlier day and still open – or copied
// on to a later day from there (#469) – do not count; a task written on
// that day and copied on does. Spaces, empty lines and empty open tasks do
// not count either (modules/journal/journal-extras.ts contentLines, #547).
export function hasOwnEntry(doc: PMNode, date: string) {
  return contentLines(doc, date).length > 0;
}

// A day that still reads exactly like the template (plus carried tasks,
// open or copied on to a later day): the current one, or the version the
// day was created from. Line by line (contentLines): what the editor does
// to a day when it merely opens it – joining two lists, giving blocks ids,
// an empty line at the end – and spaces or empty lines added do not count
// as written (#547).
export async function onlyTemplate(
  journalId: string,
  doc: PMNode,
  date: string,
  nodes?: PMNode[],
) {
  if (nodes === undefined) nodes = await templateNodes(journalId);
  if (!nodes.length) return false;
  const tasks = new Set([...(await templateTaskTexts(journalId, nodes))].map(readableText));
  const template = schema().node("doc", null, nodes);
  return JSON.stringify(contentLines(doc, date, tasks)) === JSON.stringify(contentLines(template, date, tasks));
}
export async function setJournalTemplate(journal: Page, html: string) {
  await ensureSettings(journal.id);
  await orm
    .update(journalSettingsTable)
    .set({ template: html ? normalizeTemplate(html) : "" })
    .where(eq(journalSettingsTable.page_id, journal.id));
}
// The template from an existing day: its content with unchecked tasks.
export async function templateFromDay(journal: Page, dayId: string) {
  // Raw SQL: read as a Page.
  const day = await one<Page>(
    "SELECT * FROM pages WHERE id=? AND parent_id=? AND journal_date IS NOT NULL",
    dayId,
    journal.id,
  );
  if (!day) throw new HttpError(404, "Tag nicht gefunden.");
  const html = String(
    (await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, day.id)).limit(1))[0]?.html || "",
  );
  await setJournalTemplate(journal, html);
}

// ---- Trackers, place ----

export async function setJournalTrackers(journal: Page, trackers: Tracker[]) {
  const list = z.array(trackerSchema).max(12).parse(trackers);
  if (new Set(list.map((t) => t.id)).size !== list.length)
    throw new HttpError(400, "Tracker doppelt.");
  await ensureSettings(journal.id);
  await orm.update(journalSettingsTable).set({ trackers: JSON.stringify(list) }).where(eq(journalSettingsTable.page_id, journal.id));
}
export const entrySchema = z.object({
  values: z
    .record(
      z.string().regex(/^[a-z0-9-]{1,40}$/),
      z.union([z.number().min(-1e6).max(1e6), z.boolean(), z.null()]),
    )
    .optional(),
  place: z.string().trim().max(120).optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lon: z.number().min(-180).max(180).nullable().optional(),
});
export async function hasEntryData(dayId: string) {
  const entry = await dayEntry(dayId);
  return !!(Object.keys(entry.values).length || entry.place || entry.lat !== null);
}
export async function saveDayEntry(journal: Page, day: Page, input: Parameters<typeof entrySchema.parse>[0]) {
  const patch = entrySchema.parse(input);
  const current = await dayEntry(day.id);
  const trackers = new Map((await journalSettings(journal.id)).trackers.map((t) => [t.id, t]));
  const values = { ...current.values };
  for (const [key, value] of Object.entries(patch.values || {})) {
    const tracker = trackers.get(key);
    if (!tracker) throw new HttpError(400, "Unbekannter Tracker.");
    if (value === null) {
      delete values[key];
      continue;
    }
    const checked = value === true || value === false;
    if ((tracker.kind === "check") !== checked)
      throw new HttpError(400, `Ungültiger Wert für „${tracker.name}“.`);
    if (!checked && (tracker.kind === "mood" || tracker.kind === "scale") && ![1, 2, 3, 4, 5].includes(value))
      throw new HttpError(400, `„${tracker.name}“ geht von 1 bis 5.`);
    values[key] = value;
  }
  const next = {
    values,
    place: patch.place ?? current.place,
    lat: patch.lat === undefined ? current.lat : patch.lat,
    lon: patch.lon === undefined ? current.lon : patch.lon,
  };
  if ((next.lat === null) !== (next.lon === null))
    throw new HttpError(400, "Breite und Länge gehören zusammen.");
  await orm
    .insert(journalEntriesTable)
    .values({ page_id: day.id, data: JSON.stringify(next.values), place: next.place, lat: next.lat, lon: next.lon, updated_at: Date.now() })
    .onConflictDoUpdate({
      target: journalEntriesTable.page_id,
      set: { data: q`excluded.data`, place: q`excluded.place`, lat: q`excluded.lat`, lon: q`excluded.lon`, updated_at: q`excluded.updated_at` },
    });
  await orm.update(pagesTable).set({ updated_at: nowText() }).where(eq(pagesTable.id, day.id));
  return next;
}

// ---- Overview ----

// The days with what the journal page shows about them: trackers, place,
// first photo, number of words.
export async function journalDayDetails(journalId: string) {
  return (
    await orm
      .select({
        id: pagesTable.id,
        title: pagesTable.title,
        // Never null for a day (created with icon, journal_date and updated_at).
        icon: q<string>`${pagesTable.icon}`,
        journal_date: q<string>`${pagesTable.journal_date}`,
        updated_at: q<string>`${pagesTable.updated_at}`,
        html: documentsTable.html,
        data: journalEntriesTable.data,
        place: journalEntriesTable.place,
      })
      .from(pagesTable)
      .leftJoin(documentsTable, eq(documentsTable.page_id, pagesTable.id))
      .leftJoin(journalEntriesTable, eq(journalEntriesTable.page_id, pagesTable.id))
      .where(and(eq(pagesTable.parent_id, journalId), isNotNull(pagesTable.journal_date), isNull(pagesTable.deleted_at)))
      .orderBy(desc(pagesTable.journal_date))
  ).map(({ html, data, place, ...day }) => {
    let values: Record<string, number | boolean> = {};
    try {
      values = data ? JSON.parse(data) : {};
    } catch {}
    return {
      ...day,
      values,
      place: place || "",
      image: html?.match(imagePattern)?.[1] || null,
      words: words(html || ""),
      excerpt: plainText(html || "").slice(0, 160),
    };
  });
}

// ---- Review of a week or month ----

// ---- PIN lock ----

const UNLOCK_MS = 15 * 60_000;
// Wrong PINs are counted in the database (modules/auth/local-auth.ts login_failures),
// so a restart does not hand out fresh attempts: 5 per 5 minutes and 20 per
// day for each person and journal. A million six-digit PINs at 20 a day are
// out of reach; the owner hears about it after the fifth wrong attempt.
const PIN_BURST = 5,
  PIN_BURST_MS = 5 * 60_000,
  PIN_PER_DAY = 20,
  DAY_MS = 86_400_000;
// "salt:hash:digits": the number of digits goes along, so the lock screen
// shows that many boxes and opens once the last one is typed (like a phone's
// lock screen, which shows the length too). checkPin reads only salt and
// hash; PINs set before this have no length (null).
function pinHash(pin: string, salt = randomBytes(16).toString("hex")) {
  return `${salt}:${scryptSync(pin, salt, 32).toString("hex")}:${pin.length}`;
}
export function pinDigits(stored: string | null | undefined) {
  const digits = Number((stored || "").split(":")[2]);
  return Number.isInteger(digits) && digits >= 4 && digits <= 8 ? digits : null;
}
// The length of a journal's PIN for its lock screen (null: unknown).
export async function journalPinDigits(journalId: string) {
  return pinDigits((await settingsRow(journalId))?.lock_hash);
}
// New PINs have six to eight digits; shorter ones set earlier keep working.
export const pinSchema = z.string().regex(/^\d{6,8}$/, "Die PIN hat 6 bis 8 Ziffern.");
// Who sets, changes or removes a journal's PIN: whoever created the journal
// and the workspace's owners – not every editor, who could otherwise lock
// everybody else out of a shared journal.
const workspaceOwner = async (user: Identity, workspaceId: string) =>
  (await memberRole(user, workspaceId)) === "owner" && !(await isGuest(user, workspaceId));
export async function mayManageJournalLock(user: Identity, journal: Page) {
  return journal.created_by === user.id || await workspaceOwner(user, journal.workspace_id);
}
// Owners remove a PIN they do not know (a reset); the creator hears of it.
export async function mayResetJournalLock(user: Identity, journal: Page) {
  return await workspaceOwner(user, journal.workspace_id);
}
// A user account that exists and is not disabled.
const activeUser = async (userId: string) =>
  !!(await orm.select({ one: q`1` }).from(usersTable).where(and(eq(usersTable.id, userId), eq(usersTable.disabled, 0))).limit(1)).length;
export async function setJournalLock(user: Identity, journal: Page, pin: string | null, current?: string) {
  if (!(await mayManageJournalLock(user, journal)))
    throw new HttpError(403, "Die PIN setzen nur, wer das Journal erstellt hat, und Besitzer des Arbeitsbereichs.");
  await ensureSettings(journal.id);
  const row = await settingsRow(journal.id);
  // Changing or removing an existing lock needs the PIN – except for an
  // owner removing it without one.
  const reset = !!row?.lock_hash && pin === null && !current && await mayResetJournalLock(user, journal);
  // The current PIN counts like one entered to open the journal: the same
  // limits, the same alert to whoever created it.
  if (row?.lock_hash && !reset) await checkPinAttempt(user, journal, row.lock_hash, current || "", "Die bisherige PIN stimmt nicht.");
  // Removing a PIN one does not know opens the journal to everyone with
  // access: the owner confirms it once more, like other sensitive steps
  // (modules/auth/step-up.ts; POST /api/auth/journal-pin-reset sets stepUp).
  if (reset && !user.stepUp) throw new HttpError(403, JOURNAL_RESET_STEP_UP);
  if (reset) {
    await audit(user.id, "journal.lock.reset", journal.id, (journal.title || "").slice(0, 200));
    if (journal.created_by && journal.created_by !== user.id && await activeUser(journal.created_by))
      await orm.insert(notificationsTable).values({
        id: id(),
        user_id: journal.created_by,
        body: `${user.name} hat die PIN von „${journal.title || "Ohne Titel"}“ zurückgesetzt`,
        page_id: journal.id,
        kind: "security",
      });
  }
  // Whoever sets the PIN may later unlock with their passkey.
  await orm
    .update(journalSettingsTable)
    .set({ lock_hash: pin ? pinHash(pinSchema.parse(pin)) : null, lock_set_by: pin ? user.id : null })
    .where(eq(journalSettingsTable.page_id, journal.id));
  await orm.delete(journalUnlocksTable).where(eq(journalUnlocksTable.page_id, journal.id));
  // Face ID in the app (modules/auth/app-unlock.ts) was set up with the old PIN.
  await dropAppUnlockTarget({ kind: "journal", id: journal.id });
  if (pin) await unlockUntil(user, journal);
  return { revoked: pin ? (await revokePublicAccess(user, journal)) : 0 };
}
export const JOURNAL_RESET_STEP_UP = "Bitte bestätige das Zurücksetzen der PIN zur Sicherheit noch einmal.";

// A PIN keeps a journal private: setting one ends every public way in –
// share links and publications of the journal or a page below, the
// journal's pages in links and publications of pages above it, and public
// forms of its databases. Returns how many were revoked; the security log
// records it (modules/auth/security-events.ts, "share.revoked").
// Marking a page "Geschützt" ends them the same way (#950,
// modules/page-locks/protected-pages.ts; `action` "protection.revoke").
// Raw SQL: the statements over JOURNAL_TREE (WITH RECURSIVE, modules/page-locks/lock-descendants.ts).
export async function revokePublicAccess(user: Identity, journal: Page, action = "journal.lock.revoke") {
  const links = await all<{ token: string }>(`${JOURNAL_TREE} SELECT token FROM share_links WHERE root_id IN (SELECT id FROM tree)`, journal.id);
  for (const link of links) await orm.delete(shareLinksTable).where(eq(shareLinksTable.token, link.token));
  await dropLiveProjections(links.map((l) => l.token));
  const widerLinks = await all<{ token: string }>(`${JOURNAL_TREE} SELECT DISTINCT token FROM share_link_pages WHERE page_id IN (SELECT id FROM tree)`, journal.id);
  await run(`${JOURNAL_TREE} DELETE FROM share_link_pages WHERE page_id IN (SELECT id FROM tree)`, journal.id);
  const published = await all<{ id: string }>(
    `${JOURNAL_TREE} SELECT p.id FROM pages p WHERE p.id IN (SELECT id FROM tree) AND (p.public_token IS NOT NULL OR EXISTS(SELECT 1 FROM publications u WHERE u.page_id=p.id))`,
    journal.id,
  );
  // A publication switched off earlier does not come back either (#1413).
  await run(`${JOURNAL_TREE} DELETE FROM publication_parked WHERE page_id IN (SELECT id FROM tree)`, journal.id);
  for (const page of published) {
    await orm.delete(publicationPagesTable).where(eq(publicationPagesTable.root_id, page.id));
    await orm.delete(publicationsTable).where(eq(publicationsTable.page_id, page.id));
    await orm.update(pagesTable).set({ public_token: null }).where(eq(pagesTable.id, page.id));
  }
  const widerPublications = await all<{ root_id: string }>(
    `${JOURNAL_TREE} SELECT DISTINCT root_id FROM publication_pages WHERE page_id IN (SELECT id FROM tree)`,
    journal.id,
  );
  await run(`${JOURNAL_TREE} DELETE FROM publication_pages WHERE page_id IN (SELECT id FROM tree)`, journal.id);
  const forms = (await run(`${JOURNAL_TREE} UPDATE forms SET enabled=0 WHERE enabled=1 AND internal=0 AND page_id IN (SELECT id FROM tree)`, journal.id)).changes;
  // Links to collect files (#1661) into a folder below it.
  const collecting = Number((await run(`${JOURNAL_TREE} DELETE FROM collect_links WHERE page_id IN (SELECT id FROM tree)`, journal.id)).changes);
  const revoked = collecting + links.length + widerLinks.length + published.length + widerPublications.length + Number(forms);
  if (revoked)
    await audit(
      user.id,
      action,
      journal.id,
      `${revoked}: ${links.length + widerLinks.length + collecting} links, ${published.length + widerPublications.length} publications, ${forms} forms`,
    );
  return revoked;
}
function checkPin(stored: string, pin: string) {
  const [salt, expected] = stored.split(":");
  if (!salt || !expected) return false;
  const actual = scryptSync(pin, salt, 32);
  return timingSafeEqual(actual, Buffer.from(expected, "hex"));
}
async function unlockUntil(user: Identity, journal: Page) {
  await orm
    .insert(journalUnlocksTable)
    .values({ user_id: user.id, page_id: journal.id, until: Date.now() + UNLOCK_MS })
    .onConflictDoUpdate({ target: [journalUnlocksTable.user_id, journalUnlocksTable.page_id], set: { until: q`excluded.until` } });
}
export async function unlockJournal(user: Identity, journal: Page, pin: string, now = Date.now()) {
  const row = await settingsRow(journal.id);
  if (!row?.lock_hash) return;
  await checkPinAttempt(user, journal, row.lock_hash, pin, "Die PIN stimmt nicht.", now);
  await unlockUntil(user, journal);
}
// A PIN entered for a journal, under the limits. Runs inside the command's
// transaction: parallel attempts of the same person take turns (lockFor),
// and a wrong PIN is refused with refuseKeeping, so its failure row and
// the alert stay although the command rolls back (modules/platform/db.ts).
// The counter of a person's attempts at a journal's PIN; also the lock the
// command takes for them (modules/api/api.ts KEEPS_REFUSALS).
export const pinAttemptKey = (user: Pick<Identity, "id">, journalId: string) => `pin:${user.id}:${journalId}`;
async function checkPinAttempt(user: Identity, journal: Page, stored: string, pin: string, wrong: string, now = Date.now()) {
  const key = pinAttemptKey(user, journal.id);
  await lockFor(key);
  await orm.delete(loginFailuresTable).where(and(eq(loginFailuresTable.key, key), lt(loginFailuresTable.at, now - DAY_MS)));
  if ((await failuresSince(key, DAY_MS, now)) >= PIN_PER_DAY)
    throw new HttpError(429, "Zu viele Versuche für heute. Bitte morgen erneut versuchen.");
  const burst = await failuresSince(key, PIN_BURST_MS, now);
  if (burst >= PIN_BURST) throw new HttpError(429, "Zu viele Versuche. Warte ein paar Minuten.");
  if (checkPin(stored, pin)) {
    await orm.delete(loginFailuresTable).where(eq(loginFailuresTable.key, key));
    return;
  }
  // Raw SQL: refuseKeeping takes statements as text with ? placeholders.
  await refuseKeeping(
    new HttpError(403, wrong),
    ["INSERT INTO login_failures(key,at) VALUES(?,?)", key, now],
    ...(burst + 1 === PIN_BURST ? await pinAttemptsAlert(user, journal) : []),
  );
}
// The person who created the journal learns when somebody else keeps
// guessing its PIN (once per burst; their own typos stay quiet): the
// notification to write.
async function pinAttemptsAlert(user: Identity, journal: Page): Promise<[string, ...string[]][]> {
  if (!journal.created_by || journal.created_by === user.id) return [];
  if (!(await activeUser(journal.created_by))) return [];
  // Raw SQL: a statement for refuseKeeping (text with ? placeholders).
  return [
    [
      "INSERT INTO notifications(id,user_id,body,page_id,kind) VALUES(?,?,?,?,'security')",
      id(),
      journal.created_by,
      `${user.name} hat mehrmals eine falsche PIN für „${journal.title || "Ohne Titel"}“ eingegeben`,
      journal.id,
    ],
  ];
}
// Unlocking with a passkey instead of the PIN: only the person who set
// the PIN – for a PIN set before that was stored, whoever created the
// journal. Everybody else still enters the PIN. The device verifies the
// person (Face ID, Touch ID, Windows Hello, device PIN), checked in
// modules/auth/local-auth.ts passkeyUnlock like the unlock of protected pages
// (modules/page-locks/protected-pages.ts). Without a PIN there is nothing to unlock.
export const JOURNAL_NO_PIN = "Dieses Journal hat keine PIN.";
export const JOURNAL_PASSKEY_SETTER_ONLY = "Mit einem Passkey entsperrt nur, wer die PIN gesetzt hat.";
function pinSetter(journal: Page, row?: Awaited<ReturnType<typeof settingsRow>>) {
  if (!row?.lock_hash) return null;
  return row.lock_set_by || journal.created_by || null;
}
export async function mayUnlockJournalWithPasskey(user: Identity, journal: Page) {
  return !user.apiScope && pinSetter(journal, await settingsRow(journal.id)) === user.id;
}
// What the lock screen offers the person: the passkey button only to the
// one who set the PIN, and only with a passkey in their account.
export async function journalLockPasskey(user: Identity, journal: Page) {
  return (await mayUnlockJournalWithPasskey(user, journal)) && (await orm.select({ one: q`1` }).from(passkeysTable).where(eq(passkeysTable.user_id, user.id)).limit(1)).length > 0;
}
// Face ID, Touch ID or the fingerprint in the app (modules/auth/app-unlock.ts): the
// same rule as the passkey – only whoever set the PIN.
export async function journalAppUnlock(user: Identity, journal: Page) {
  return await appUnlockInfo(user, { kind: "journal", id: journal.id }, await mayUnlockJournalWithPasskey(user, journal));
}
// After the passkey was confirmed: the journal opens like with the right
// PIN (15 minutes, the lock button ends it). Failed or cancelled passkeys
// never count against the PIN's limits.
export async function unlockJournalWithPasskey(user: Identity, journal: Page, setterOnly = JOURNAL_PASSKEY_SETTER_ONLY) {
  const row = await settingsRow(journal.id);
  if (!row?.lock_hash) throw new HttpError(409, JOURNAL_NO_PIN);
  if (!(await mayUnlockJournalWithPasskey(user, journal))) throw new HttpError(403, setterOnly);
  await unlockUntil(user, journal);
}
// The route's step (POST /api/auth/journal-passkey) once the passkey is
// verified: the journal by its id, readable for the person. The same for
// Face ID in the app (POST /api/auth/journal-app-unlock, modules/auth/app-unlock.ts).
export async function unlockJournalPageWithPasskey(user: Identity, pageId: string, setterOnly = JOURNAL_PASSKEY_SETTER_ONLY) {
  const journal = await requirePage(user, pageId);
  if (journal.kind !== "journal") throw new HttpError(400, "Diese Seite ist kein Journal.");
  await unlockJournalWithPasskey(user, journal, setterOnly);
}
export const JOURNAL_APP_SETTER_ONLY = "Mit Biometrie entsperrt nur, wer die PIN gesetzt hat.";
// Setting up Face ID in the app for a journal (POST
// /api/auth/app-unlock-register): only whoever set the PIN, and only with
// the PIN – checked under its limits like at the lock screen.
export async function proveJournalPin(user: Identity, pageId: string, pin: string) {
  const journal = await requirePage(user, pageId);
  if (journal.kind !== "journal") throw new HttpError(400, "Diese Seite ist kein Journal.");
  if (!(await mayUnlockJournalWithPasskey(user, journal))) throw new HttpError(403, JOURNAL_APP_SETTER_ONLY);
  await unlockJournal(user, journal, pin);
}
export async function lockJournalNow(user: Identity, journal: Page) {
  await orm.delete(journalUnlocksTable).where(and(eq(journalUnlocksTable.user_id, user.id), eq(journalUnlocksTable.page_id, journal.id)));
}

// ---- Appointments of a day ----

export type DayEvent = {
  title: string;
  start: string;
  end: string;
  timed: boolean;
  source: string;
  pageId?: string;
  rowId?: string;
  // Calendar events: their UID and attendees (meeting notes, modules/meetings/meeting-notes.ts).
  uid?: string;
  attendees?: { email: string; name: string }[];
  // The meeting note of this appointment, when there is one the reader can open.
  noteId?: string;
  // An appointment of a calendar (an ICS link, or a database with a calendar
  // view) – not just a dated record such as a sync log or a task (#229: the
  // meeting block's event picker lists the others only on request).
  calendar?: boolean;
};
function shift(date: string, days: number) {
  return Temporal.PlainDate.from(date).add({ days }).toString();
}
function zonedDay(ms: number, zone: string) {
  return Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone).toPlainDate().toString();
}
function covers(range: { timed: boolean; start: string; end: string; startMs: number; endMs: number }, date: string, zone: string) {
  if (!range.timed) return range.start <= date && date <= range.end;
  const first = zonedDay(range.startMs, zone);
  const last = zonedDay(Math.max(range.startMs, range.endMs - 1), zone);
  return first <= date && date <= last;
}
// Which view and date properties make a database's appointments: the
// calendar view's, else the timeline view's, else the first date property –
// or the date property chosen in the journal's settings (#830), then
// without an end.
export function eventSchedule(fields: Field[], views: View[], chosen?: string) {
  const calendar = views.some((v) => v.type === "calendar");
  const base: Pick<View, "id" | "name" | "type" | "dateField" | "endDateField"> =
    views.find((v) => v.type === "calendar") ||
    views.find((v) => v.type === "timeline") ||
    { id: "", type: "table", name: "" };
  const usual = base.dateField
    ? fields.find((f) => f.id === base.dateField && f.type === "date")
    : fields.find((f) => f.type === "date");
  const picked = chosen ? fields.find((f) => f.id === chosen && f.type === "date") : undefined;
  const start = picked || usual;
  const own = !!start && start === usual;
  const end = own && base.endDateField ? fields.find((f) => f.id === base.endDateField) : undefined;
  const view = { ...base, dateField: start?.id, endDateField: own ? base.endDateField : undefined };
  return { calendar, view, start, end, usual };
}
// The sources a journal's appointments leave out, and the chosen date
// properties (#830).
export type EventChoice = { off?: readonly string[]; dates?: Readonly<Record<string, string>> };
export async function journalEventChoice(journalId: string): Promise<EventChoice> {
  const { eventsOff, eventDates } = (await journalSettings(journalId)).options;
  return { off: eventsOff, dates: eventDates };
}
// Entries of all databases the person may read whose date falls on the day,
// without the databases a journal leaves out (`choice`, #830).
export async function databaseEvents(user: Identity, workspaceId: string, date: string, zone: string, choice: EventChoice = {}) {
  if (!validZone(zone)) zone = "UTC";
  const events: DayEvent[] = [];
  const off = new Set(choice.off || []);
  // Raw SQL: the rows are read as a Page (modules/shared/types), a shape the table's schema does not give.
  const pages = (await all<Page & { fields: string; views: string }>(
    "SELECT p.*,d.fields,d.views FROM pages p JOIN databases d ON d.page_id=p.id WHERE p.workspace_id=? AND p.deleted_at IS NULL",
    workspaceId,
  )).filter((page) => !off.has(page.id));
  for (const page of pages) {
    if (!(await pageRole(user, page)) || await journalLocked(user, page)) continue;
    const fields: Field[] = JSON.parse(page.fields);
    const views: View[] = JSON.parse(page.views);
    const { calendar, view, start, end } = eventSchedule(fields, views, choice.dates?.[page.id]);
    if (!start) continue;
    const path = (id: string) => id.replace(/"/g, "");
    // A generous prefilter in SQL; the exact check follows below.
    // Raw SQL: read as a Row, with the dialect's JSON path (sql.jsonKey).
    const candidates = (await all<Omit<Row, "cells" | "recurrence"> & { cells: string; recurrence: string | null }>(
      `SELECT * FROM rows WHERE page_id=? AND (
        (recurrence IS NOT NULL AND recurrence!='') OR
        substr(${sql.jsonKey("cells")},1,10) BETWEEN ? AND ? OR
        (? != '' AND substr(${sql.jsonKey("cells")},1,10) <= ? AND substr(${sql.jsonKey("cells")},1,10) >= ?)
      ) LIMIT 2000`,
      page.id,
      path(start.id),
      shift(date, -1),
      shift(date, 1),
      end?.id || "",
      path(start.id),
      shift(date, 1),
      path(end?.id || start.id),
      shift(date, -1),
    )).map((r) => {
      const cells: Row["cells"] = JSON.parse(r.cells);
      return { ...r, cells };
    });
    const schedule: View = { filters: [], sorts: [], ...view };
    const title = fields[0];
    for (const row of await visibleRows(user, page, candidates)) {
      const range = calendarRange(row, fields, schedule, zone);
      if (!range) continue;
      let hit = covers(range, date, zone);
      const rule = parseRecurrence(row.recurrence);
      if (!hit && rule && !range.timed) {
        const length = Temporal.PlainDate.from(range.start).until(range.end, { largestUnit: "days" }).days;
        hit = occurrenceDates(range.start, rule, shift(date, -length), date, 50).some(
          (d) => d <= date && shift(d, length) >= date,
        );
      } else if (!hit && rule && range.timed) {
        const first = zonedDay(range.startMs, zone);
        hit = first < date && occurrenceDates(first, rule, date, date, 2).includes(date);
      }
      if (!hit) continue;
      events.push({
        title: cellText(row.cells[title?.id || ""]) || "Ohne Titel",
        start: range.start,
        end: range.end,
        timed: range.timed,
        source: page.title || "Datenbank",
        pageId: page.id,
        rowId: row.id,
        calendar,
      });
      if (events.length >= 100) return events;
    }
  }
  return events;
}

// "Termine aus" (#830): the databases with a date property in the journal's
// workspace that the person may read – the same ones databaseEvents goes
// through –, each with its date properties and the one that counts.
export type EventSource = {
  id: string;
  title: string;
  icon: string;
  space: string;
  dateFields: { id: string; name: string }[];
  // The date property the appointments come from without a choice.
  dateField: string;
};
export async function journalEventSources(user: Identity, journal: Page) {
  const sources: EventSource[] = [];
  // Raw SQL: read as a Page.
  const pages = await all<Page & { fields: string; views: string; space_name: string | null }>(
    `SELECT p.*,d.fields,d.views,s.name space_name FROM pages p JOIN databases d ON d.page_id=p.id
     LEFT JOIN spaces s ON s.id=p.space_id WHERE p.workspace_id=? AND p.deleted_at IS NULL`,
    journal.workspace_id,
  );
  for (const page of pages) {
    let fields: Field[];
    let views: View[];
    try {
      fields = JSON.parse(page.fields);
      views = JSON.parse(page.views);
    } catch {
      continue;
    }
    const dates = fields.filter((f) => f.type === "date");
    if (!dates.length) continue;
    if (!(await pageRole(user, page)) || await journalLocked(user, page)) continue;
    const { usual } = eventSchedule(fields, views);
    sources.push({
      id: page.id,
      title: page.title,
      icon: page.icon || "",
      space: page.space_name || "",
      dateFields: dates.map((f) => ({ id: f.id, name: f.name })),
      dateField: usual?.id || "",
    });
    if (sources.length >= 500) break;
  }
  return sources.sort((a, b) => a.space.localeCompare(b.space) || a.title.localeCompare(b.title));
}

// External calendar (ICS link) of a journal.
const icsCache = new Map<string, { at: number; events: IcsEvent[] }>();
type IcsEvent = {
  title: string;
  start: string;
  end: string;
  timed: boolean;
  startMs: number;
  endMs: number;
  rule: Recurrence | null;
  exclude: string[];
  uid: string;
  attendees: { email: string; name: string }[];
};
export const icsUrlSchema = z
  .string()
  .trim()
  .max(1000)
  .refine((v) => v === "" || /^(https|webcal):\/\//i.test(v), "Nur https- oder webcal-Adressen.");
export async function setJournalCalendar(journal: Page, url: string) {
  await ensureSettings(journal.id);
  await orm
    .update(journalSettingsTable)
    .set({ ics_url: icsUrlSchema.parse(url).replace(/^webcal:/i, "https:") || null })
    .where(eq(journalSettingsTable.page_id, journal.id));
}
function unfold(text: string) {
  return text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
}
function icsText(value: string) {
  return value.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();
}
function icsDate(value: string, params: string, fallbackZone: string) {
  const date = value.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (date || /VALUE=DATE(?!-)/i.test(params)) {
    const d = value.slice(0, 8);
    const plain = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
    return { value: plain, timed: false, ms: 0 };
  }
  const m = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!m) return null;
  const local = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
  let instant: Temporal.Instant;
  if (m[7]) instant = Temporal.Instant.from(`${local}Z`);
  else {
    const zone = params.match(/TZID=([^;:]+)/i)?.[1]?.replace(/^"|"$/g, "");
    const use = zone && validZone(zone) ? zone : fallbackZone;
    instant = Temporal.PlainDateTime.from(local).toZonedDateTime(use).toInstant();
  }
  return { value: instant.toString(), timed: true, ms: instant.epochMilliseconds };
}
export function parseIcs(text: string, zone = "UTC"): IcsEvent[] {
  const events: IcsEvent[] = [];
  let current: Record<string, { params: string; value: string }[]> | null = null;
  for (const line of unfold(text)) {
    if (line === "BEGIN:VEVENT") current = {};
    else if (line === "END:VEVENT" && current) {
      const get = (k: string) => current![k]?.[0];
      const startRaw = get("DTSTART");
      const start = startRaw && icsDate(startRaw.value, startRaw.params, zone);
      if (start) {
        const endRaw = get("DTEND");
        const endParsed = endRaw && icsDate(endRaw.value, endRaw.params, zone);
        let end = endParsed || start;
        // All-day events end on the following day in ICS (exclusive).
        if (!start.timed && endParsed && !endParsed.timed && endParsed.value > start.value)
          end = { ...endParsed, value: shift(endParsed.value, -1) };
        let rule: Recurrence | null = null;
        const rrule = get("RRULE")?.value;
        if (rrule) {
          const parts = Object.fromEntries(rrule.split(";").map((p) => p.split("=")));
          const freq = String(parts.FREQ || "").toLowerCase();
          const until = parts.UNTIL ? `${parts.UNTIL.slice(0, 4)}-${parts.UNTIL.slice(4, 6)}-${parts.UNTIL.slice(6, 8)}` : undefined;
          const parsed = recurrenceSchema.safeParse({
            freq,
            interval: Number(parts.INTERVAL || 1),
            ...(until ? { until } : parts.COUNT ? { count: Math.max(2, Number(parts.COUNT)) } : {}),
          });
          rule = parsed.success ? parsed.data : null;
        }
        const exclude = (current.EXDATE || []).flatMap((e) =>
          e.value.split(",").map((v) => `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`),
        );
        const attendees = (current.ATTENDEE || [])
          .map((a) => ({
            email: a.value.replace(/^mailto:/i, "").trim().toLowerCase(),
            name: icsText(/(?:^|;)CN=("([^"]*)"|[^;]*)/i.exec(a.params)?.[2] ?? /(?:^|;)CN=([^;]*)/i.exec(a.params)?.[1] ?? ""),
          }))
          .filter((a) => /^[^@\s]+@[^@\s]+$/.test(a.email))
          .slice(0, 100);
        events.push({
          title: icsText(get("SUMMARY")?.value || "") || "Termin",
          start: start.value,
          end: end.value,
          timed: start.timed,
          startMs: start.ms,
          endMs: end.ms,
          rule,
          exclude,
          uid: (get("UID")?.value || "").trim().slice(0, 300),
          attendees,
        });
      }
      current = null;
    } else if (current) {
      const colon = line.indexOf(":");
      if (colon < 0) continue;
      const [name, ...params] = line.slice(0, colon).split(";");
      const key = name.toUpperCase();
      (current[key] ||= []).push({ params: params.join(";"), value: line.slice(colon + 1) });
    }
    if (events.length >= 5000) break;
  }
  return events;
}
export function icsEventsOn(events: IcsEvent[], date: string, zone: string): DayEvent[] {
  const out: DayEvent[] = [];
  for (const event of events) {
    const range = { ...event };
    let hit = covers(range, date, zone);
    if (!hit && event.rule) {
      const first = event.timed ? zonedDay(event.startMs, zone) : event.start;
      const length = event.timed
        ? 0
        : Temporal.PlainDate.from(event.start).until(event.end, { largestUnit: "days" }).days;
      hit =
        first < date &&
        occurrenceDates(first, event.rule, shift(date, -length), date, 50).some(
          (d) => d <= date && shift(d, length) >= date && !event.exclude.includes(d),
        );
    }
    if (hit)
      out.push({
        title: event.title,
        start: event.start,
        end: event.end,
        timed: event.timed,
        source: "Kalender",
        calendar: true,
        ...(!!event.uid && { uid: event.uid }),
        ...(!!event.attendees.length && { attendees: event.attendees }),
      });
  }
  return out.slice(0, 100);
}
export async function calendarEvents(journalId: string, date: string, zone: string) {
  const { icsUrl: url, options } = await journalSettings(journalId);
  if (!url || options.eventsOff.includes(EVENTS_ICS)) return [];
  let cached = icsCache.get(url);
  if (!cached || cached.at < Date.now() - 30 * 60_000) {
    const fetched = await safeFetch(url, {
      maxBytes: 3_000_000,
      timeout: 8000,
      accept: "text/calendar, text/plain;q=0.8",
    });
    const body = fetched.data.toString("utf8");
    if (!body.includes("BEGIN:VCALENDAR"))
      throw new HttpError(502, "Die Adresse liefert keinen Kalender.", { service: "calendar-feed", host: url });
    cached = { at: Date.now(), events: parseIcs(body, validZone(zone) ? zone : "UTC") };
    icsCache.set(url, cached);
    if (icsCache.size > 200) icsCache.delete(icsCache.keys().next().value!);
  }
  return icsEventsOn(cached.events, date, validZone(zone) ? zone : "UTC");
}

// "Verbindung testen" of "Kalender verbinden" (modules/calendar/ui/calendar-wizard.tsx,
// POST /api/calendar-sync/ics-test): loads an iCal link once, as the
// journal's day bar would, and says how many events it holds – nothing is
// stored but the cache the day bar reads. Each test asks a server of the
// person's choice: not for the demo, at most 30 an hour.
export async function testIcsCalendar(user: Identity, input: { url: z.input<typeof icsUrlSchema> }, fetcher: typeof safeFetch = safeFetch) {
  if (user.demo || user.apiScope) throw new HttpError(403, "Kalender lassen sich nur im Browser verbinden.");
  const raw = z.object({ url: icsUrlSchema }).parse(input).url;
  if (!raw) throw new HttpError(400, "Gib die Adresse des Kalenders ein.");
  const { allow } = await import("@/modules/platform/action-limits");
  if (!allow(`ics-test:${user.id}`, 30, 60 * 60_000)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
  const url = raw.replace(/^webcal:/i, "https:");
  const fetched = await fetcher(url, { maxBytes: 3_000_000, timeout: 8000, accept: "text/calendar, text/plain;q=0.8" });
  const body = fetched.data.toString("utf8");
  if (!body.includes("BEGIN:VCALENDAR")) throw new HttpError(400, "Die Adresse liefert keinen Kalender.");
  const events = parseIcs(body, "UTC");
  icsCache.set(url, { at: Date.now(), events });
  if (icsCache.size > 200) icsCache.delete(icsCache.keys().next().value!);
  return { url, events: events.length };
}
