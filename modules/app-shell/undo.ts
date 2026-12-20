// "Rückgängig" for destructive and bulk changes: for a command that went
// through, the commands that take it back (the existing restore and inverse
// actions), and the words of the toast that offers them
// (modules/ui/ui/toast.tsx). Pure, so the tests check every inverse.
//
// The inverse commands are built when "Undo" is pressed, from the state at
// that moment (after the reload that followed the change): records carry
// their new version then. A change someone else made to the same values in
// between makes the server refuse the undo instead of overwriting it.
import { cellText } from "@/modules/shared/cell-text";
import { z } from "zod";
import { storedObject } from "@/modules/shared/stored-object";
import { isEmptyValue } from "@/modules/database-model/empty-value";
import { tr } from "@/modules/i18n/locale-tag";
import { subtree, type Command, type PageLike } from "./optimistic-commands";
import { scheduleFields } from "@/modules/database-model/database-timeline";
import type { Bootstrap, Page, Row } from "@/modules/shared/types";

export type UndoState = { boot: Bootstrap; data: PageLike | null };
export type UndoPlan = {
  // "„Notizen“ in den Papierkorb gelegt" – the toast adds "Rückgängig".
  message: string;
  // Built when undo is chosen; run one after the other.
  commands: (now: UndoState) => Command[];
  // The page that was open and is gone: it opens again after undoing.
  reopen?: string;
  // The notice after undoing, when it is not plain "Rückgängig gemacht".
  done?: (now: UndoState) => string | undefined;
};

const title = (page?: Pick<Page, "title">) => page?.title?.trim() || tr("Ohne Titel", "Untitled");
const str = z.string().optional().catch(undefined).parse;

// Where a page sits in the tree, as a page.move that puts it back there.
// Tags and properties a move into another space mapped or copied go back
// to the same-named ones of the space it returns to (#136, "auto").
export function placeOf(pages: Page[], pageId: string): Command | null {
  const page = pages.find((p) => p.id === pageId);
  if (!page) return null;
  const siblings = pages.filter(
    (p) =>
      p.space_id === page.space_id &&
      (p.parent_id ?? null) === (page.parent_id ?? null) &&
      (p.parent_row_id ?? null) === (page.parent_row_id ?? null) &&
      !p.deleted_at,
  );
  const at = siblings.findIndex((p) => p.id === pageId);
  const before = siblings[at - 1],
    after = siblings[at + 1];
  if (before) return { action: "page.move", pageId, targetId: before.id, placement: "after", meta: "auto" };
  if (after) return { action: "page.move", pageId, targetId: after.id, placement: "before", meta: "auto" };
  // Alone below a record (#231): back below it.
  if (page.parent_id && page.parent_row_id)
    return { action: "page.move", pageId, targetId: page.parent_id, placement: "inside", parentRowId: page.parent_row_id, meta: "auto" };
  return { action: "page.move", pageId, parentId: page.parent_id ?? null, spaceId: page.space_id, meta: "auto" };
}

// The selected pages without those inside another selected one (restoring
// a page restores what is below it).
function topmost(pages: Page[], ids: string[]) {
  const below = new Set(ids.flatMap((id) => [...subtree(pages, id)].filter((x) => x !== id)));
  return ids.filter((id) => !below.has(id));
}

// A record's version when it is made (rows.version's default).
const COPY_VERSION = 1;
const rowsLabel = (n: number) => (n === 1 ? tr("1 Eintrag", "1 record") : tr(`${n} Einträge`, `${n} records`));
const pagesLabel = (n: number) => (n === 1 ? tr("1 Seite", "1 page") : tr(`${n} Seiten`, `${n} pages`));

export function undoFor<Answer>(b: Command, before: UndoState, openPageId?: string | null, result?: Answer): UndoPlan | null {
  const pageId = str(b.pageId);
  const pages = before.boot.pages;
  const data = before.data && before.data.page.id === pageId ? before.data : null;
  const rowTitle = (rowId: string) => {
    const field = data?.database?.fields[0]?.id || "title";
    return cellText(data?.rows?.find((r) => r.id === rowId)?.cells[field]).trim();
  };
  switch (b.action) {
    case "page.delete": {
      if (!pageId) return null;
      return {
        message: tr(`„${title(pages.find((p) => p.id === pageId))}“ in den Papierkorb gelegt`, `“${title(pages.find((p) => p.id === pageId))}” moved to the trash`),
        commands: () => [{ action: "page.restore", pageId }],
        ...(!!openPageId && subtree(pages, pageId).has(openPageId) && { reopen: openPageId }),
      };
    }
    // Archived (#806): back with "Rückgängig".
    case "page.archive": {
      if (!pageId) return null;
      return {
        message: tr(`„${title(pages.find((p) => p.id === pageId))}“ archiviert`, `“${title(pages.find((p) => p.id === pageId))}” archived`),
        commands: () => [{ action: "page.unarchive", pageId }],
      };
    }
    case "page.move": {
      if (!pageId) return null;
      // Into another workspace: the page is no longer here to move back.
      if (b.spaceId && !before.boot.spaces.some((s) => s.id === b.spaceId)) return null;
      const back = placeOf(pages, pageId);
      if (!back) return null;
      return {
        message: tr(`„${title(pages.find((p) => p.id === pageId))}“ verschoben`, `“${title(pages.find((p) => p.id === pageId))}” moved`),
        commands: () => [back],
      };
    }
    case "pages.bulk": {
      const ids = Array.isArray(b.pageIds) ? b.pageIds.filter((x): x is string => typeof x === "string") : [];
      if (!ids.length) return null;
      if (b.operation === "delete")
        return {
          message: tr(`${pagesLabel(ids.length)} in den Papierkorb gelegt`, `${pagesLabel(ids.length)} moved to the trash`),
          commands: () => topmost(pages, ids).map((id) => ({ action: "page.restore", pageId: id })),
          ...(!!openPageId && ids.some((id) => subtree(pages, id).has(openPageId)) && { reopen: openPageId }),
        };
      if (b.operation === "archive") {
        const archived = new Set(pages.filter((p) => p.archived_at).map((p) => p.id));
        const roots = topmost(pages, ids).filter((id) => !archived.has(id));
        if (!roots.length) return null;
        return {
          message: tr(`${pagesLabel(roots.length)} archiviert`, `${pagesLabel(roots.length)} archived`),
          commands: () => roots.map((id) => ({ action: "page.unarchive", pageId: id })),
        };
      }
      if (b.operation === "move") {
        const backs = ids.map((id) => placeOf(pages, id)).filter((c): c is Command => !!c);
        if (!backs.length) return null;
        return {
          message: tr(`${pagesLabel(ids.length)} verschoben`, `${pagesLabel(ids.length)} moved`),
          commands: () => backs,
        };
      }
      return null;
    }
    // The tasks of a document moved into a database (#420): the task lists
    // back into the document, the new records into the trash – one step.
    case "page.tasksToDatabase": {
      const done = z.object({ databaseId: z.unknown().optional(), rowIds: z.unknown().optional(), restore: z.unknown().optional() }).safeParse(result).data;
      const databaseId = str(done?.databaseId);
      const rowIds = Array.isArray(done?.rowIds) ? done.rowIds.filter((x): x is string => typeof x === "string") : [];
      if (!pageId || !databaseId || !rowIds.length) return null;
      const name = title(pages.find((p) => p.id === databaseId));
      const n = rowIds.length;
      return {
        message: n === 1 ? tr(`1 Aufgabe nach „${name}“ verschoben`, `1 task moved to “${name}”`) : tr(`${n} Aufgaben nach „${name}“ verschoben`, `${n} tasks moved to “${name}”`),
        commands: () => [{ action: "page.tasksToDatabase.undo", pageId, databaseId, rowIds, restore: Array.isArray(done?.restore) ? done.restore : [] }],
      };
    }
    case "row.delete": {
      const rowId = str(b.rowId);
      if (!pageId || !rowId) return null;
      const name = rowTitle(rowId);
      return {
        message: name
          ? tr(`„${name}“ in den Papierkorb gelegt`, `“${name}” moved to the trash`)
          : tr("Eintrag in den Papierkorb gelegt", "Record moved to the trash"),
        commands: () => [{ action: "row.trash.restore", trashId: rowId }],
      };
    }
    case "rows.bulk": {
      const ids = (Array.isArray(b.rows) ? b.rows : [])
        .map((r) => str(((z.object({ id: z.unknown().optional() }).safeParse(r).data ?? {}))?.id))
        .filter((x): x is string => !!x);
      if (!pageId || !ids.length) return null;
      if (b.operation === "delete")
        return {
          message: tr(`${rowsLabel(ids.length)} in den Papierkorb gelegt`, `${rowsLabel(ids.length)} moved to the trash`),
          commands: () => ids.map((id) => ({ action: "row.trash.restore", trashId: id })),
        };
      // Duplicated: the copies go to the trash on the version they were
      // made with (1), never one read later, and with the fingerprint of
      // their text then, so a copy someone changed since stays: a loaded
      // one with a new version is left out and named in the notice; one not
      // loaded, or with its text changed, makes the server refuse the whole
      // undo (409, nothing removed).
      if (b.operation === "duplicate") {
        const done = z
          .object({ ids: z.array(z.string()), copies: z.array(z.object({ id: z.string(), document: z.string() })).optional() })
          .safeParse(result).data;
        if (!done?.ids.length) return null;
        const copies = done.ids;
        const documents = new Map((done.copies ?? []).map((copy) => [copy.id, copy.document]));
        const changedSince = (now: UndoState) => {
          const rows = now.data?.page.id === pageId ? now.data.rows : undefined;
          return copies.filter((id) => (rows?.find((r) => r.id === id)?.version ?? COPY_VERSION) !== COPY_VERSION);
        };
        return {
          message: tr(`${rowsLabel(copies.length)} dupliziert`, `${rowsLabel(copies.length)} duplicated`),
          commands: (now) => {
            const kept = changedSince(now);
            const free = copies.filter((id) => !kept.includes(id));
            const rows = free.map((id) => {
              const document = documents.get(id);
              return { id, version: COPY_VERSION, ...(document !== undefined && { document }) };
            });
            return rows.length ? [{ action: "rows.bulk", pageId, operation: "delete", rows }] : [];
          },
          done: (now) => {
            const kept = changedSince(now).length;
            if (!kept) return undefined;
            return kept === copies.length
              ? tr(`Nicht rückgängig gemacht: ${rowsLabel(kept)} seitdem geändert.`, `Not undone: ${rowsLabel(kept)} changed since.`)
              : tr(`Rückgängig gemacht. ${rowsLabel(kept)} seitdem geändert und behalten.`, `Undone. ${rowsLabel(kept)} changed since and kept.`);
          },
        };
      }
      const changed = storedObject.safeParse(b.cells).data;
      if (b.operation === "update" && changed && data?.rows) {
        const fieldIds = Object.keys(changed);
        const old = new Map(
          data.rows
            .filter((r) => ids.includes(r.id))
            .map((r) => [r.id, { version: r.version, cells: Object.fromEntries(fieldIds.map((f) => [f, r.cells[f] ?? null])) }]),
        );
        return {
          message: tr(`${rowsLabel(ids.length)} geändert`, `${rowsLabel(ids.length)} changed`),
          commands: (now) =>
            [...old].map(([rowId, previous]) => ({
              action: "row.update",
              pageId,
              rowId,
              version: versionAfter(now, pageId, rowId, previous.version, changed),
              cells: previous.cells,
            })),
        };
      }
      return null;
    }
    case "row.update": {
      // A date (or another value) removed from a record.
      const rowId = str(b.rowId);
      const changed = storedObject.safeParse(b.cells).data;
      if (!pageId || !rowId || !data?.rows || !data.database || !changed) return null;
      const row = data.rows.find((r) => r.id === rowId);
      if (!row) return null;
      const cleared = Object.entries(changed).filter(([fieldId, value]) => {
        const field = data.database!.fields.find((f) => f.id === fieldId);
        return field?.type === "date" && isEmptyValue(value) && !isEmptyValue(row.cells[fieldId]);
      });
      if (!cleared.length) return null;
      const field = data.database.fields.find((f) => f.id === cleared[0][0])!;
      return {
        message: tr(`Datum „${field.name}“ entfernt`, `Date “${field.name}” removed`),
        commands: (now) => [
          {
            action: "row.update",
            pageId,
            rowId,
            version: versionAfter(now, pageId, rowId, row.version, changed),
            cells: Object.fromEntries(cleared.map(([fieldId]) => [fieldId, row.cells[fieldId]])),
          },
        ],
      };
    }
    case "row.template.apply": {
      // A record template applied by hand: the text as it was before (the
      // version the command stored) and the properties it filled.
      const rowId = str(b.rowId),
        snapshotId = str(b.snapshotId);
      if (!pageId || !rowId || !snapshotId) return null;
      const row = data?.rows?.find((r) => r.id === rowId);
      const name = rowTitle(rowId);
      return {
        message: name ? tr(`Vorlage auf „${name}“ angewendet`, `Template applied to “${name}”`) : tr("Vorlage angewendet", "Template applied"),
        commands: (now) => {
          const after = now.data?.page.id === pageId ? now.data.rows?.find((r) => r.id === rowId) : undefined;
          const filled = row && after ? Object.keys(after.cells).filter((key) => isEmptyValue(row.cells[key]) && !isEmptyValue(after.cells[key])) : [];
          const emptied = <T>(value: T) => (Array.isArray(value) ? [] : z.string().safeParse(value).success ? "" : z.boolean().safeParse(value).success ? false : null);
          return [
            { action: "row.snapshot.restore", pageId, rowId, snapshotId },
            ...(row && after && filled.length
              ? [
                  {
                    action: "row.update",
                    pageId,
                    rowId,
                    version: after.version,
                    cells: Object.fromEntries(filled.map((key) => [key, row.cells[key] ?? emptied(after.cells[key])])),
                  },
                ]
              : []),
          ];
        },
      };
    }
    // An item of the capture inbox sorted (#940, modules/capture/inbox-sort.ts): back
    // into the inbox – a record moved into a database with the same move,
    // a page made of it with "page.toRecord" (the reverse of record.toPage).
    // A new title or text stays; its old state is a version of the record.
    case "inbox.apply": {
      const done = (z.object({ kind: z.unknown().optional(), pageId: z.unknown().optional(), rowId: z.unknown().optional(), inboxId: z.unknown().optional() }).safeParse((result || {})).data ?? {});
      const inbox = str(done.inboxId),
        moved = str(done.pageId);
      if (!inbox || !moved) return null;
      if (done.kind === "database" && str(done.rowId))
        return {
          message: tr("Eintrag einsortiert", "Item sorted"),
          commands: () => [{ action: "rows.transfer", pageId: moved, rowIds: [str(done.rowId)], targetPageId: inbox, mode: "move" }],
        };
      if (done.kind === "page")
        return {
          message: tr("Eintrag einsortiert", "Item sorted"),
          commands: () => [{ action: "page.toRecord", pageId: moved, databaseId: inbox }],
        };
      return null;
    }
    case "row.move": {
      // A record dragged into another column or group.
      const rowId = str(b.rowId);
      const group = z.object({ from: z.string().optional(), to: z.string().optional() }).safeParse(b.group).data;
      if (!pageId || !rowId || !data?.rows || !group || group.from === group.to) return null;
      const row = data.rows.find((r) => r.id === rowId);
      if (!row) return null;
      const name = rowTitle(rowId);
      return {
        message: name ? tr(`„${name}“ verschoben`, `“${name}” moved`) : tr("Eintrag verschoben", "Record moved"),
        commands: (now) => {
          const current = now.data?.page.id === pageId ? now.data.rows?.find((r) => r.id === rowId) : undefined;
          if (!current) return [];
          const changed = Object.keys(current.cells).filter(
            (key) => JSON.stringify(current.cells[key]) !== JSON.stringify(row.cells[key]),
          );
          const previous = Object.fromEntries(
            [...new Set([...changed, ...Object.keys(row.cells).filter((key) => !(key in current.cells))])].map((key) => [
              key,
              row.cells[key] ?? null,
            ]),
          );
          return Object.keys(previous).length
            ? [{ action: "row.update", pageId, rowId, version: current.version, cells: previous }]
            : [];
        },
      };
    }
    case "database.update": {
      // A property removed: the definition comes back, its values from the
      // version the server kept before dropping them (`restoreValues`,
      // modules/databases/removed-field-values.ts).
      if (!pageId || !data?.database || !Array.isArray(b.fields) || b.relation) return null;
      const kept = new Set((z.array(z.object({ id: z.string() })).parse(b.fields)).map((f) => f.id));
      const removed = data.database.fields.filter((f) => !kept.has(f.id));
      if (!removed.length) return null;
      const { fields, views } = data.database;
      return {
        message:
          removed.length === 1
            ? tr(`Eigenschaft „${removed[0].name}“ entfernt`, `Property “${removed[0].name}” removed`)
            : tr(`${removed.length} Eigenschaften entfernt`, `${removed.length} properties removed`),
        commands: (now) => [
          {
            action: "database.update",
            pageId,
            version: now.data?.page.id === pageId && now.data.database ? now.data.database.version : data.database!.version + 1,
            fields,
            views,
            restoreValues: true,
          },
        ],
      };
    }
    case "row.schedule":
      if ((z.object({ operation: z.unknown().optional() }).safeParse(b.change).data)?.operation === "clear") return unschedulePlan(b, data);
    // falls through
    case "timeline.cascade": {
      // Records moved along in a timeline (#395): one undo puts every
      // moved record back, the one dragged included.
      const moved = Number((z.object({ moved: z.unknown().optional() }).safeParse(result).data)?.moved) || 0;
      // A conflict resolved by its button counts the record it moved.
      const count = moved + (b.action === "row.schedule" && b.resolve === true ? 1 : 0);
      const viewId = str(b.viewId);
      const view = data?.database?.views.find((v) => v.id === viewId);
      if (!pageId || !viewId || !count || !data?.rows || !data.database || view?.type !== "timeline") return null;
      const { start, end } = scheduleFields(data.database.fields, view);
      if (!start) return null;
      const old = new Map(data.rows.map((r) => [r.id, r.cells]));
      return {
        message:
          count === 1
            ? tr("1 abhängiger Eintrag verschoben", "1 dependent record moved")
            : tr(`${count} abhängige Einträge verschoben`, `${count} dependent records moved`),
        commands: (now) => {
          const rows = now.data?.page.id === pageId ? now.data.rows || [] : [];
          const date = (cells: Row["cells"] | undefined, id?: string) => {
            const v = id ? cells?.[id] : undefined;
            return str(v) ?? null;
          };
          const back = rows
            .filter((r) => old.has(r.id))
            .filter((r) => date(r.cells, start.id) !== date(old.get(r.id), start.id) || (!!end && date(r.cells, end.id) !== date(old.get(r.id), end.id)))
            .map((r) => ({ rowId: r.id, rowVersion: r.version, start: date(old.get(r.id), start.id), end: end ? date(old.get(r.id), end.id) : null }));
          return back.length ? [{ action: "timeline.restore", pageId, viewId, rows: back }] : [];
        },
      };
    }
    case "timeline.unlink": {
      const viewId = str(b.viewId),
        from = str(b.from),
        to = str(b.to);
      if (!pageId || !viewId || !from || !to || !(z.object({ removed: z.unknown().optional() }).safeParse(result).data)?.removed) return null;
      return {
        message: tr("Abhängigkeit entfernt", "Dependency removed"),
        commands: (now) => [
          {
            action: "timeline.link",
            pageId,
            viewId,
            version: now.data?.page.id === pageId && now.data.database ? now.data.database.version : b.version,
            from,
            to,
          },
        ],
      };
    }
    case "comment.resolve": {
      const commentId = str(b.commentId);
      if (!pageId || !b.resolved || commentId === undefined) return null;
      return {
        message: tr("Kommentar erledigt", "Comment resolved"),
        commands: () => [{ action: "comment.resolve", pageId, commentId, resolved: false }],
      };
    }
    default:
      return null;
  }
}

// The version to undo on: the record's current one while the changed
// values are still what this change set (an automation may have touched
// other properties since), else the one right after the change – then a
// later edit by someone else makes the server refuse the undo.
function versionAfter(now: UndoState, pageId: string, rowId: string, before: number, expected: Row["cells"]) {
  const row = now.data?.page.id === pageId ? now.data.rows?.find((r) => r.id === rowId) : undefined;
  const same = row && Object.entries(expected).every(([key, value]) => JSON.stringify(row.cells[key] ?? null) === JSON.stringify(value ?? null));
  return same ? row.version : before + 1;
}

// A record unscheduled in a timeline or calendar (#970): its start and end
// back exactly as they were – times and an empty end included.
function unschedulePlan(b: Command, data: PageLike | null): UndoPlan | null {
  const pageId = str(b.pageId),
    viewId = str(b.viewId),
    rowId = str(b.rowId);
  const view = data?.database?.views.find((v) => v.id === viewId);
  const row = data?.rows?.find((r) => r.id === rowId);
  if (!pageId || !viewId || !rowId || !row || !data?.database || !view || (view.type !== "timeline" && view.type !== "calendar")) return null;
  const { start, end } = scheduleFields(data.database.fields, view);
  if (!start) return null;
  const value = (id?: string) => {
    const v = id ? row.cells[id] : undefined;
    return str(v) ?? null;
  };
  const was = { start: value(start.id), end: end ? value(end.id) : null };
  // Nothing was scheduled: nothing to take back.
  if (!was.start && !was.end) return null;
  const name = cellText(row.cells[data.database.fields[0]?.id || "title"]).trim() || tr("Ohne Titel", "Untitled");
  const cleared = { [start.id]: "", ...(!!end && { [end.id]: "" }) };
  return {
    message: tr(`Termin von „${name}“ entfernt`, `“${name}” unscheduled`),
    commands: (now) => [
      {
        action: "timeline.restore",
        pageId,
        viewId,
        rows: [{ rowId, rowVersion: versionAfter(now, pageId, rowId, row.version, cleared), start: was.start, end: was.end }],
      },
    ],
  };
}
