// What a page opening returns (pageData): split out of modules/api/api.ts so
// that databases/linked-databases.ts, which shows a linked database with the
// source's own answer, needs no import of the command API.
import { feedFolds } from "@/modules/databases/user-feed-folds";
import { encryptedPageData, isEncryptedPage } from "@/modules/auth/e2ee-server";
import { database, rows } from "@/modules/databases/database-row";
import { whiteboardData } from "@/modules/whiteboards/whiteboard";
import { personalFilters } from "@/modules/databases/personal-filters-read";
import { propertiesCollapsed, recordPropertiesCollapsed, recordRelatedCollapsed } from "@/modules/document-model/page-view-prefs";
import { syncedUsage } from "@/modules/documents/synced-blocks";
import { textBacklinks } from "@/modules/document-model/text-backlinks";
import { notePresence, pagePresence } from "@/modules/document-model/page-presence";
import { hiddenFileIds } from "@/modules/databases/row-files";
import { dayEntry, journalAppUnlock, journalDayDetails, journalLockPasskey, journalPinDigits, mayResetJournalLock, journalOf, journalSettings } from "@/modules/journal/journal-extras";
import { pageLock, journalUnlock } from "@/modules/page-locks/page-locks";
import { openProtection, protectedLockInfo } from "@/modules/page-locks/protected-pages";
import { contactsPageData } from "@/modules/contacts/contacts";
import { deviceCalendarPageData } from "@/modules/record-access/device-calendar-records";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { readOnlyFieldIds } from "@/modules/record-access/field-access";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { pageImages, pageFiles } from "@/modules/document-model/page-covers";
import { appRows, presentRows } from "@/modules/databases/row-delta";
import { formSettings } from "@/modules/forms/forms";
import { withBlockedAnswers } from "@/modules/forms/form-protection";
import { publicationSettings } from "@/modules/publishing/publication";
import { shareLinksFor } from "@/modules/publishing/share-links";
import { creatableRelations, relatedForView } from "@/modules/database-model/related-data";
import { relationPairs } from "@/modules/database-model/relation-sync";
import { rowTemplates } from "@/modules/databases/row-documents";
import { all, one } from "@/modules/platform/db";
import { and, desc, eq, isNull } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { commentReactionsTable } from "@/modules/platform/db-schema/comment-reactions";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { groupsTable } from "@/modules/platform/db-schema/groups";
import { snapshotsTable } from "@/modules/platform/db-schema/snapshots";
import { usersTable } from "@/modules/platform/db-schema/users";
import { upgradePageChips } from "@/modules/document-model/page-chip-upgrade";
import { htmlState } from "@/modules/document-model/document-server";
import { isGuest, requirePage, pageRole } from "@/modules/workspaces/permissions";
import type { Identity, Page } from "@/modules/shared/types";
import { richCommentSchema } from "@/modules/document-model/comment-content";
import { commentPresenter } from "@/modules/document-model/comment-extras";
import { listDateReminders } from "@/modules/databases/date-reminders";
import { pageMetaFor } from "@/modules/documents/page-properties-server";
import { dashboardData } from "@/modules/home/dashboard";
import { notebookData } from "@/modules/notebooks/notebook";
import { folderRevision } from "@/modules/folders/folders";
import { templateDraftInfo } from "@/modules/templates/template-drafts";
import { workflowState } from "@/modules/workflows/store";
import { mapAsync } from "@/modules/shared/each-async";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import { mayRemoveComments } from "@/modules/databases/comment-lock-server";
import { commentsLockedBy } from "@/modules/databases/comment-lock";
import { registerPageDataReader, type PageRowsOptions } from "@/modules/platform/page-data-reader";

// `renew`: an opening (not a refresh) – it keeps the space of a protected
// page unlocked for another 15 minutes (#950).
// `rows` (databases): the app's records – "slim" (modules/databases/row-delta.ts), with
// `rowsSince` only what changed since that cursor; "window": above the
// threshold none at all, the view loads them in windows (modules/api/row-window.ts).
// Without it, every visible record in the API's shape.
export type { PageRowsOptions };
type PageOptions = { presence?: boolean; renew?: boolean } & PageRowsOptions;
type PageAnswer = Awaited<ReturnType<typeof assemblePageData>>;
export function pageData(user: Identity, pid: string, options?: PageOptions & { rows?: undefined }): Promise<Exclude<PageAnswer, { rowsCursor: string }>>;
export function pageData(user: Identity, pid: string, options?: PageOptions): Promise<PageAnswer>;
export function pageData(user: Identity, pid: string, options: PageOptions = {}) {
  return assemblePageData(user, pid, options);
}
async function assemblePageData(user: Identity, pid: string, options: PageOptions) {
  const data = await pageContent(user, pid, options);
  // Tags and property values (#70); none behind a journal PIN or for
  // encrypted pages.
  if ("locked" in data && data.locked) return data;
  // Open behind its space's protection (#950): opening it keeps the space
  // unlocked for another 15 minutes; the page shows "Sperren".
  const protection = await openProtection(user, data.page, options.renew === true);
  // Inside a journal with a PIN: until when it stays unlocked.
  const pin = await journalUnlock(user, data.page);
  const shielded = { ...(!!protection && { protection }), ...(!!pin && { journalUnlock: pin }) };
  // Whether this person folds the properties of the records (#186), per
  // kind of device, so a record opens in the right state without a jump.
  // Likewise "Verwandte Seiten" below them (null: never chosen, folded).
  const records =
    "database" in data && data.database
      ? {
          personalFilters: await personalFilters(user, data.page.id),
          recordPropertiesCollapsed: await recordPropertiesCollapsed(user, data.page.id),
          recordRelatedCollapsed: await recordRelatedCollapsed(user, data.page.id),
          // The records this person folded in the feed views (#981).
          feedFolds: await feedFolds(user, data.page.id),
        }
      : {};
  const properties = await pageMetaFor(data.page);
  // A draft of a saved page template (#461): which one, for its bar.
  const draft = data.page.template_draft ? { templateDraft: await templateDraftInfo(user, data.page) } : {};
  // Whether this person collapsed the bar (#83; null: the default applies),
  // so the bar opens in the right state without a jump.
  const meta = properties ? { properties, propertiesCollapsed: await propertiesCollapsed(user, data.page.id) } : {};
  return { ...data, ...records, ...draft, ...shielded, ...meta };
}
async function journalLockInfo(user: Identity, journal: Page) {
  return {
    journalId: journal.id,
    // For a lock screen's heading, icon and PIN boxes (K-Note's own shows none of them).
    title: journal.title,
    icon: journal.icon,
    digits: await journalPinDigits(journal.id),
    canReset: await mayResetJournalLock(user, journal),
    passkey: await journalLockPasskey(user, journal),
    appUnlock: await journalAppUnlock(user, journal),
  };
}
async function pageContent(user: Identity, pid: string, options: { presence?: boolean } & PageRowsOptions = {}) {
  const p = await requirePage(user, pid);
  const role = await pageRole(user, p);
  // Behind a journal PIN: only what the lock screen needs.
  // Any page below the journal shows the lock screen of that journal.
  // A protected page (#950) shows the lock screen of its space: the
  // password, or a passkey of the person.
  const lock = await pageLock(user, p);
  const lockedBy = lock?.id;
  if (lock && lockedBy)
    return {
      page: p,
      role,
      // Owners of the workspace may reset the PIN from the lock screen;
      // whoever set it may unlock with their passkey.
      // Whole rows go to permission checks or other modules: raw.
      locked: lock.protectedSpace
        ? { journalId: "", protected: await protectedLockInfo(user, lock.protectedSpace) }
        : await journalLockInfo(user, (await one<Page>("SELECT * FROM pages WHERE id=?", lockedBy))!),
      comments: [],
      snapshots: [],
      present: [],
      backlinks: [],
      images: [],
      shareLinks: [],
      html: "",
      state: null,
      generation: "1",
    };
  // End-to-end encrypted: the content comes as ciphertext through its own
  // log (modules/auth/e2ee-server.ts); here only what the page shell needs.
  if (await isEncryptedPage(p)) return { ...(await encryptedPageData(user, p)) };
  // Pages and records whose text links here.
  const backlinks = await textBacklinks(user, p);
  const hidden = p.kind === "database" ? (await hiddenRowIds(user, p)) : new Set<string>();
  // Formatted comments (#450) as this person sees them: page mentions with
  // the titles they may read, missing files marked (modules/document-model/comment-extras.ts).
  const presentComment = commentPresenter(user, p.workspace_id);
  // "Kommentare nach dem Absenden nicht mehr änderbar" (#1090,
  // modules/databases/comment-lock.ts): a record comment of such a database is `locked`,
  // `removable` for the workspace's owners; a removed one shows only who
  // removed it and when.
  const locking = p.kind === "database" && commentsLockedBy(await databaseSettings(pid));
  let remover: boolean | undefined;
  const guestReader = await isGuest(user, p.workspace_id);
  // Replies to requesters and their answers (#1093, modules/capture/requester-mail.ts):
  // `kind`, an answer's sender (`external.from`, null once cleared) and,
  // when quoted history was stripped, the whole mail (`external.original`).
  // Both are always locked. Answers have no author: the name is the sender.
  // UNION ALL of two tables with literal columns: raw.
  const comments = await mapAsync((await all<{ id: string; row_id: string | null; author_id: string | null; body: string; rich_body: string | null; removed_by: string | null; removed_at: string | null; locked_at: string | null; kind: string | null; external_from: string | null; mail_original: string | null; import_author: string | null; internal: number | null; system: number | null }>(
    `SELECT c.id,c.page_id,c.row_id,c.author_id,c.body,c.rich_body,c.resolved,c.created_at,COALESCE(u.name,c.external_from,'') name,c.version,c.edited_at,c.removed_by,c.removed_at,c.locked_at,c.kind,c.external_from,c.mail_original,c.import_author,c.internal,c.system FROM comments c LEFT JOIN users u ON u.id=c.author_id WHERE page_id=? AND (u.id IS NOT NULL OR c.kind='external_answer')
     UNION ALL SELECT id,page_id,row_id,NULL author_id,body,NULL rich_body,resolved,created_at,name || ' (Gast)' name,1 version,NULL edited_at,NULL removed_by,NULL removed_at,NULL locked_at,NULL kind,NULL external_from,NULL mail_original,NULL import_author,NULL internal,NULL system FROM shared_comments WHERE page_id=? ORDER BY created_at`,
    pid,
    pid,
  ))
    .filter((c) => !c.row_id || !hidden.has(c.row_id))
    // Internal notes of a ticket import (#1285): only for the team, never
    // for the workspace's guests.
    .filter((c) => Number(c.internal) !== 1 || !guestReader), async ({ rich_body, removed_by, removed_at, locked_at, kind, external_from, mail_original, import_author, internal, system, ...c }) => {
      const external = kind === "external_reply" || kind === "external_answer";
      const locked = external || (!!c.author_id && (!!locked_at || (locking && !!c.row_id)));
      // An imported comment (#1263): its original author's name, shown as
      // "Name (importiert)"; `name` stays the member who imported it.
      const extra = {
        ...(external && { kind, ...(kind === "external_answer" && { external: { from: external_from, ...(!!mail_original && !removed_at && { original: mail_original }) } }) }),
        ...(!!import_author && { importedAuthor: import_author }),
        // Notes of a ticket import (#1285): "Intern", or a system line.
        ...(Number(internal) === 1 && { internal: true }),
        ...(Number(system) === 1 && { system: true }),
      };
      if (locked && !removed_at) remover ??= await mayRemoveComments(user, p.workspace_id);
      if (removed_at) return { ...c, ...extra, body: "", content: null, reactions: [], removed: { by: removed_by || "", at: removed_at }, ...(locked && { locked: true }) };
      return {
        ...c,
        ...extra,
        ...(await presentComment(rich_body ? richCommentSchema.parse(JSON.parse(rich_body)) : null, c.body)),
        reactions: await commentReactions(user, c.id),
        ...(locked && { locked: true, ...(remover && { removable: true }) }),
      };
    });
  const snapshots = await orm
    .select({ id: snapshotsTable.id, title: snapshotsTable.title, created_at: snapshotsTable.created_at, kind: snapshotsTable.kind })
    .from(snapshotsTable)
    .where(eq(snapshotsTable.page_id, pid))
    .orderBy(desc(snapshotsTable.created_at), desc(snapshotsTable.seq))
    .limit(50);
  // Who else has the page open (modules/document-model/page-presence.ts: in memory, #383).
  const present = await pagePresence(pid, Date.now(), user.id);
  if (options.presence !== false) await notePresence(pid, user.id);
  if (p.kind === "database") {
    const data = await database(pid);
    // This database's own rows are already in rows (the client adds them);
    // of related databases only what the view needs (#383).
    const { ownRows, ...relations } = await relatedForView(user, p);
    // Each record carries the viewer's role; hidden ones are left out.
    // `content` stays: saving a record document keeps the text there as
    // well, and API callers (and the browser specs) read it. The app's
    // records are slim, a delta or a window (modules/databases/row-delta.ts).
    // Until the client expands them, slim rows are wire data. Only expose their metadata to server callers, never a full Row[].
    const records: Omit<Awaited<ReturnType<typeof appRows>>, "rows"> | { rows: Awaited<ReturnType<typeof presentRows>> } = options.rows
      ? await appRows(user, p, role, { rows: options.rows, rowsSince: options.rowsSince, ownRows, hidden }, () => rows(pid))
      : { rows: await presentRows(user, p, await rows(pid)) };
    return {
      page: p,
      images: await pageImages(pid),
      files: await pageFiles(pid, await hiddenFileIds(user, p)),
      publication: await publicationSettings(pid),
      shareLinks: role === "viewer" ? [] : (await shareLinksFor(user, pid)),
      role,
      comments,
      snapshots,
      present,
      backlinks,
      // Properties hidden from this person are left out (modules/record-access/field-access.ts).
      database: { ...data, fields: await visibleFields(user, p, data.fields) },
      // Visible properties this person may not change.
      readOnlyFields: await readOnlyFieldIds(user, p, data.fields),
      relationPairs: await relationPairs(pid),
      ...records,
      rowTemplates: await rowTemplates(pid),
      // Groups for record permissions.
      groups:
        role === "viewer"
          ? []
          : (await orm.select({ id: groupsTable.id, name: groupsTable.name }).from(groupsTable).where(eq(groupsTable.workspace_id, p.workspace_id)).orderBy(groupsTable.name)),
      reminders: await listDateReminders(user, pid),
      ...relations,
      // Related databases in which this person may create a record from the
      // relation picker (#1517).
      relatedCreate: await creatableRelations(user, p, await visibleFields(user, p, data.fields)),
      form: await withBlockedAnswers(await formSettings(pid), role),
      // Contacts databases: records kept by the LDAP directory (modules/contacts/contacts.ts).
      contacts: await contactsPageData(pid),
      // Device calendars: records the phone's or Mac's calendar keeps (modules/record-access/device-calendar-records.ts).
      deviceCalendar: await deviceCalendarPageData(pid),
    };
  }
  if (p.kind === "dashboard")
    return {
      page: p,
      images: await pageImages(pid),
      publication: await publicationSettings(pid),
      shareLinks: role === "viewer" ? [] : (await shareLinksFor(user, pid)),
      role,
      comments,
      snapshots,
      present,
      backlinks,
      dashboard: await dashboardData(user, p, role),
      html: "",
    };
  // Workflow pages (#168): their state, draft and check (modules/workflows/store.ts);
  // never for guests, never shared or published.
  if (p.kind === "workflow")
    return {
      page: p,
      images: [],
      publication: null,
      shareLinks: [],
      role,
      comments,
      snapshots,
      present,
      backlinks,
      workflow: await workflowState(user, pid),
      html: "",
    };
  // Folders (#1658): their files come a window at a time from
  // GET /api/pages/<id>/folder (modules/folders/folders.ts).
  if (p.kind === "folder")
    return {
      page: p,
      images: await pageImages(pid),
      publication: await publicationSettings(pid),
      shareLinks: role === "viewer" ? [] : (await shareLinksFor(user, pid)),
      role,
      comments,
      snapshots,
      present,
      backlinks,
      folder: { revision: await folderRevision(p) },
      html: "",
    };
  if (p.kind === "notebook")
    return {
      page: p,
      images: await pageImages(pid),
      publication: await publicationSettings(pid),
      shareLinks: role === "viewer" ? [] : (await shareLinksFor(user, pid)),
      role,
      comments,
      snapshots,
      present,
      backlinks,
      notebook: await notebookData(user, p),
      html: "",
    };
  if (p.kind === "whiteboard")
    return {
      page: p,
      images: await pageImages(pid),
      publication: await publicationSettings(pid),
      shareLinks: role === "viewer" ? [] : (await shareLinksFor(user, pid)),
      role,
      comments,
      snapshots,
      present,
      backlinks,
      whiteboard: await whiteboardData(p),
      // Texts on the board, for search and previews.
      html: String(
        (await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, pid)).limit(1))[0]?.html || "",
      ),
    };
  const storedDoc = async () =>
    (await orm.select({ state: documentsTable.state, html: documentsTable.html, generation: documentsTable.generation }).from(documentsTable).where(eq(documentsTable.page_id, pid)).limit(1))[0];
  let doc = await storedDoc();
  // Page links stored as link marks become chips (#466, modules/document-model/page-chip-upgrade.ts).
  if (doc?.state && await upgradePageChips(pid, null, doc.html))
    doc = await storedDoc();
  if (doc && !doc.state) {
    const state = htmlState(doc.html ?? "");
    await orm.update(documentsTable).set({ state }).where(and(eq(documentsTable.page_id, pid), isNull(documentsTable.state)));
    doc = await storedDoc();
  }
  return {
    page: p,
    images: await pageImages(pid),
    publication: await publicationSettings(pid),
    shareLinks: role === "viewer" ? [] : (await shareLinksFor(user, pid)),
    role,
    comments,
    snapshots,
    present,
    backlinks,
    ...(p.kind === "journal" &&
        {
          journal: {
            days: await journalDayDetails(p.id),
            settings: (({ icsUrl, ...rest }) =>
              role === "viewer" ? rest : { ...rest, icsUrl })(
              await journalSettings(p.id),
            ),
          },
        }),
    ...(!!p.synced && { syncedUsage: await syncedUsage(user, p) }),
    ...(!!p.journal_date && !!(await journalOf(p)) &&
        {
          journalDay: {
            journalId: p.parent_id,
            date: p.journal_date,
            trackers: (await journalSettings(p.parent_id!)).trackers,
            options: (await journalSettings(p.parent_id!)).options,
            entry: await dayEntry(p.id),
          },
        }),
    state: doc?.state ? Buffer.from(doc.state).toString("base64") : null,
    html: doc?.html || "",
    generation: doc?.generation || "1",
  };
}
export async function commentReactions(user: Identity, commentId: string) {
  const r = commentReactionsTable;
  const rows = await orm
    .select({ emoji: r.emoji, user_id: r.user_id, name: usersTable.name })
    .from(r)
    .innerJoin(usersTable, eq(usersTable.id, r.user_id))
    .where(eq(r.comment_id, commentId))
    .orderBy(r.created_at);
  const byEmoji = new Map<string, { emoji: string; count: number; mine: boolean; names: string[] }>();
  for (const row of rows) {
    const entry = byEmoji.get(row.emoji) || { emoji: row.emoji, count: 0, mine: false, names: [] };
    entry.count++;
    entry.names.push(row.name);
    if (row.user_id === user.id) entry.mine = true;
    byEmoji.set(row.emoji, entry);
  }
  return [...byEmoji.values()];
}

// Lower modules read a page's answer through modules/platform/page-data-reader.ts.
declare module "@/modules/platform/page-data-reader" {
  interface PageDataSlot {
    read: typeof pageData;
  }
}
registerPageDataReader(pageData);
