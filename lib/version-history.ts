import { rowRoleResolver } from "./row-access";
import { hiddenFieldsFor, stripCells } from "./field-access";
import { withoutHiddenRules } from "./field-required";
import { all, one, run, transaction, nowText, daysAgoText } from "./db";
import { instanceSettings } from "./instance-settings";
import { HttpError } from "./auth";
import { requirePage } from "./permissions";
import { requireUnlocked } from "./journal-extras";
import { ensureRowDocument, requireRow } from "./row-documents";
import { expireTrash } from "./trash";
import { expireTemplateDrafts } from "./template-drafts";
import { pruneNotifications } from "./notification-retention";
import { pruneSearchVisits } from "./search-visits";
import {
  compareDocuments,
  htmlBlocks,
  type BlockChange,
  type DiffLimit,
} from "./text-diff";
import { namedTitle } from "./cell-label";
import type { Field, Identity } from "./types";
import { leaderDuty } from "./cluster/leader";
import { workersPaused } from "./instance-read-only";
import { versionHtml, type StoredVersionContent } from "./version-payload";
import { labelsFor } from "./link-labels-server";

// Text blocks of stored document HTML, one entry per paragraph-like element.
export const htmlParagraphs = (html: string) =>
  htmlBlocks(html).map((block) => block.text);

// The comparison of two document versions, block by block with word-level
// changes and the number of words that came and went. `changes` is null
// when the documents are too large (`limit` "size") or differ in too many
// places ("edits") to compare.
export type DocumentChanges = {
  kind: "document";
  changes: BlockChange[] | null;
  words: { added: number; removed: number } | null;
  limit?: DiffLimit;
};
function documentChanges(before: string, after: string): DocumentChanges {
  const result = compareDocuments(before, after);
  return typeof result === "string"
    ? { kind: "document", changes: null, words: null, limit: result }
    : { kind: "document", changes: result.changes, words: result.words };
}

type DatabaseState = {
  database: { fields: Field[] };
  rows: { id: string; cells: Record<string, unknown> }[];
};
export type DatabaseChanges = {
  fields: { added: string[]; removed: string[]; renamed: string[] };
  rows: {
    added: string[];
    removed: string[];
    changed: { title: string; fields: string[] }[];
  };
};
function databaseChanges(before: DatabaseState, after: DatabaseState, members: { id: string; name: string }[]) {
  const oldFields = new Map(before.database.fields.map((f) => [f.id, f]));
  const newFields = new Map(after.database.fields.map((f) => [f.id, f]));
  const title = (row: { cells: Record<string, unknown> }) =>
    namedTitle(row.cells, after.database.fields, { members }) ||
    namedTitle(row.cells, before.database.fields, { members }) ||
    "Ohne Titel";
  const oldRows = new Map(before.rows.map((r) => [r.id, r]));
  const newRows = new Map(after.rows.map((r) => [r.id, r]));
  const changes: DatabaseChanges = {
    fields: {
      added: after.database.fields
        .filter((f) => !oldFields.has(f.id))
        .map((f) => f.name),
      removed: before.database.fields
        .filter((f) => !newFields.has(f.id))
        .map((f) => f.name),
      renamed: after.database.fields
        .filter(
          (f) => oldFields.has(f.id) && oldFields.get(f.id)!.name !== f.name,
        )
        .map((f) => `${oldFields.get(f.id)!.name} → ${f.name}`),
    },
    rows: {
      added: after.rows.filter((r) => !oldRows.has(r.id)).map(title),
      removed: before.rows.filter((r) => !newRows.has(r.id)).map(title),
      changed: [],
    },
  };
  for (const row of after.rows) {
    const old = oldRows.get(row.id);
    if (!old) continue;
    const fields = after.database.fields
      .filter(
        (f) =>
          JSON.stringify(old.cells[f.id] ?? null) !==
          JSON.stringify(row.cells[f.id] ?? null),
      )
      .map((f) => f.name);
    if (fields.length) changes.rows.changed.push({ title: title(row), fields });
  }
  return changes;
}

// Changes from a saved version to the current state of the page, or to
// another saved version (`against`).
export async function snapshotChanges(
  user: Identity,
  pageId: string,
  snapshotId: string,
  against?: string,
): Promise<DocumentChanges | { kind: "database"; changes: DatabaseChanges }> {
  const page = await requirePage(user, pageId);
  await requireUnlocked(user, page);
  const load = async (sid: string) => {
    const found = await one<StoredVersionContent>(
      "SELECT html,html_gzip FROM snapshots WHERE id=? AND page_id=?",
      sid,
      page.id,
    );
    if (!found) throw new HttpError(404, "Version nicht gefunden.");
    return versionHtml(found);
  };
  const before = await load(snapshotId);
  if (page.kind === "database") {
    // Records hidden by their permissions stay out of the comparison.
    const visible = await rowRoleResolver(user, page);
    // Properties hidden from this person (now or in that version) as well.
    const hiddenNow = await hiddenFieldsFor(user, page);
    const withoutHidden = async (state: DatabaseState): Promise<DatabaseState> => {
      const hidden = new Set([...hiddenNow, ...await hiddenFieldsFor(user, page, state.database.fields)]);
      return hidden.size
        ? {
            database: { ...state.database, fields: withoutHiddenRules(state.database.fields, hidden).filter((f) => !hidden.has(f.id)) },
            rows: state.rows.map((r) => ({ ...r, cells: stripCells(r.cells, hidden) })),
          }
        : state;
    };
    const parse = async (html: string): Promise<DatabaseState> => {
      const parsed = JSON.parse(html || "{}") as Partial<DatabaseState>;
      return await withoutHidden({
        database: parsed.database || { fields: [] },
        rows: (parsed.rows || []).filter((r) => visible(r)),
      });
    };
    const current = async (): Promise<DatabaseState> => ({
      database: {
        fields: JSON.parse(
          (await one<{ fields: string }>(
            "SELECT fields FROM databases WHERE page_id=?",
            page.id,
          ))!.fields,
        ),
      },
      rows: (await all<{
        id: string;
        cells: string;
        access: string;
        created_by: string;
      }>(
        "SELECT id,cells,access,created_by FROM rows WHERE page_id=? ORDER BY position",
        page.id,
      ))
        .filter((r) => visible(r))
        .map((r) => ({ id: r.id, cells: JSON.parse(r.cells) })),
    });
    return {
      kind: "database",
      changes: databaseChanges(
        await parse(before),
        against ? (await parse(await load(against))) : (await withoutHidden(await current())),
        await all<{ id: string; name: string }>("SELECT u.id,u.name FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=?", page.workspace_id),
      ),
    };
  }
  const after = against
    ? (await load(against))
    : (await one<{ html: string }>(
        "SELECT html FROM documents WHERE page_id=?",
        page.id,
      ))?.html || "";
  return documentChanges(await labelsFor(user, before), await labelsFor(user, after));
}
// Same comparison for record documents.
export async function rowSnapshotChanges(
  user: Identity,
  pageId: string,
  rowId: string,
  snapshotId: string,
  against?: string,
): Promise<DocumentChanges> {
  const { row } = await requireRow(user, pageId, rowId);
  const load = async (sid: string) => {
    const found = await one<{ html: string }>(
      "SELECT html FROM row_snapshots WHERE id=? AND row_id=?",
      sid,
      row.id,
    );
    if (!found) throw new HttpError(404, "Version nicht gefunden.");
    return found.html;
  };
  const after = against ? (await load(against)) : (await ensureRowDocument(row)).html;
  return documentChanges(await labelsFor(user, await load(snapshotId)), await labelsFor(user, after));
}

// Retention: manual versions stay. Automatic versions are thinned to one per
// page and day after a week and removed after the retention period
// (FLOWPLAN_SNAPSHOT_RETENTION_DAYS, default 180, 0 keeps everything).
export async function retentionDays() {
  const stored = (await instanceSettings()).retentionDays;
  if (stored !== null) return stored;
  const raw = process.env.FLOWPLAN_SNAPSHOT_RETENTION_DAYS;
  const value = raw === undefined || raw === "" ? 180 : Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : 180;
}
export async function pruneSnapshots(days?: number) {
  if (days === undefined) days = await retentionDays();
  let removed = 0;
  await transaction(async () => {
    for (const [table, owner] of [
      ["snapshots", "page_id"],
      ["row_snapshots", "row_id"],
    ] as const) {
      removed += Number(
        (await run(
          `DELETE FROM ${table} WHERE kind='auto' AND created_at<? AND seq NOT IN (
             SELECT max(seq) FROM ${table} WHERE kind='auto' AND created_at<?
             GROUP BY ${owner}, substr(created_at,1,10))`, nowText(Date.now() - 604_800_000), nowText(Date.now() - 604_800_000),
        )).changes,
      );
      if (days > 0)
        removed += Number(
          (await run(
            `DELETE FROM ${table} WHERE kind='auto' AND created_at<?`,
            daysAgoText(days),
          )).changes,
        );
    }
  });
  return removed;
}
const runtime = globalThis as typeof globalThis & {
  flowplanRetentionTimer?: ReturnType<typeof setInterval>;
};
export async function startRetentionWorker() {
  if (runtime.flowplanRetentionTimer) return;
  const tick = () => leaderDuty("retention", async () => {
    // Cluster mode: the leader only (lib/cluster/leader.ts).
    if (await workersPaused()) return;
    try {
      await pruneSnapshots();
      // The records' activity (#1091): as long as the versions.
      await (await import("./row-activity")).pruneRowActivity(await retentionDays());
      // What completions did, for taking them back (lib/completion-undo.ts).
      await (await import("./completion-undo")).pruneCompletionNotes();
      // Requester addresses of solved records, the review list of inbound
      // addresses and their sender counts (#1093, lib/requester-mail.ts).
      const requesters = await import("./requester-mail");
      await requesters.clearSolvedRequesters();
      await requesters.pruneInboundReview();
      // Pages, spaces, records and templates after the trash period (#123).
      await expireTrash();
      await (await import("./row-trash-head")).keepMissingTrashHeads();
      // Earlier versions of files, too many or too old (#1659).
      await (await import("./file-versions")).pruneFileVersions();
      // Drafts of template contents left alone (#461, lib/template-drafts.ts).
      await expireTemplateDrafts();
      // Old notifications (lib/notification-retention.ts).
      await pruneNotifications();
      // The quick search's visit history (#243).
      await pruneSearchVisits();
      // Chat messages past their workspace's retention (#951, lib/chat.ts).
      await (await import("./chat")).pruneChatMessages();
      // Call recordings past the instance's retention (#954).
      await (await import("./calls/recording")).pruneCallRecordings();
    } catch (error) {
      console.error("Snapshot retention failed", error);
    }
  });
  runtime.flowplanRetentionTimer = setInterval(tick, 6 * 3600 * 1000);
  runtime.flowplanRetentionTimer.unref();
  await tick();
}
