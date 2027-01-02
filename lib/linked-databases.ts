import { scheduleRow } from "./row-schedule";
import { validateCalculations } from "./database-summary";
import * as Y from "yjs";
import { z } from "zod";
import { one, run, nowText } from "./db";
import { requirePage, pageRole } from "./permissions";
import { HttpError } from "./auth";
import { htmlState, stateHtml } from "./document-server";
import {
  availableLinkedViews,
  linkedViewsSchema,
  parseLinkedAttributes,
} from "./linked-views";
import { pageData, database, command } from "./api";
import { checkedMutation } from "./client-cells";
import { moveRow, validateViewRowOrders } from "./row-order-server";
import { transformFilterGroup } from "./database-filters";
import { ensureRowDocument, requireRow } from "./row-documents";
import { requireUnlocked } from "./journal-extras";
import type { Identity, Filter, View } from "./types";
import { documentChanged } from "./document-live";
import { pagesChanged } from "./workspace-live";
import { afterTransaction } from "./db-driver/context";
import { contentTag } from "./etag";
import { personalFilters } from "./personal-filters-server";
import type { ThisRecord } from "./this-record";
// The host is a page document or, with `rowId`, a record document.
async function hostDocument(
  user: Identity,
  hostId: string,
  rowId: string | undefined,
  write: boolean,
) {
  if (rowId) {
    const { page, row } = await requireRow(user, hostId, rowId, write);
    return { host: page, rowId: row.id, stored: await ensureRowDocument(row) };
  }
  const host = await requirePage(user, hostId, write);
  await requireUnlocked(user, host);
  if (host.kind !== "document")
    throw new HttpError(400, "Einbettung benötigt ein Dokument.");
  if (write && host.locked)
    throw new HttpError(409, "Das Dokument ist schreibgeschützt.");
  const stored = await one<{
    state: Uint8Array | null;
    html: string;
    generation: string;
  }>("SELECT * FROM documents WHERE page_id=?", hostId);
  if (!stored) throw new HttpError(404, "Dokument fehlt.");
  return { host, rowId: undefined, stored };
}
async function open(
  user: Identity,
  hostId: string,
  blockId: string,
  write = false,
  rowId?: string,
) {
  const { host, stored, rowId: hostRow } = await hostDocument(user, hostId, rowId, write);
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, stored.state || htmlState(stored.html));
    const matches: Y.XmlElement[] = [];
    const visit = (parent: Y.XmlFragment) => {
      for (const child of parent.toArray())
        if (child instanceof Y.XmlElement) {
          if (
            child.nodeName === "linkedDatabase" &&
            child.getAttribute("id") === blockId
          )
            matches.push(child);
          visit(child);
        }
    };
    visit(doc.getXmlFragment("default"));
    if (matches.length !== 1)
      throw new HttpError(
        409,
        "Die Einbettung fehlt oder wurde verändert. Bitte das Dokument neu laden.",
      );
    const node = matches[0],
      attrs = parseLinkedAttributes(node.getAttributes());
    const source = await requirePage(user, attrs.source);
    if (source.kind !== "database" || source.workspace_id !== host.workspace_id)
      throw new HttpError(403, "Datenquelle nicht verfügbar.");
    // A source below a journal behind a PIN stays closed here as well.
    await requireUnlocked(user, source);
    return {
      host,
      rowId: hostRow,
      source,
      doc,
      node,
      attrs,
      generation: stored.generation,
    };
  } catch (error) {
    doc.destroy();
    throw error;
  }
}
export async function linkedDatabaseData(
  user: Identity,
  hostId: string,
  blockId: string,
  rowId?: string,
) {
  const context = await open(user, hostId, blockId, false, rowId);
  try {
    const source = await pageData(user, context.source.id);
    if (!("database" in source)) throw new HttpError(400, "Keine Datenbank.");
    return {
      ...source,
      sourceVersion: source.database.version,
      hostRole: await pageRole(user, context.host),
      hostLocked: !!context.host.locked,
      // This person's own filters on the embed's views (#1347), kept with
      // the host – not those of the source's own views.
      personalFilters: await personalFilters(user, context.host.id, context.attrs.views.map((v) => v.id)),
      // "Relation = this record" (#649, lib/this-record.ts): the record
      // whose content holds the view, read above with the reader's rights.
      ...(context.rowId
        ? { thisRecord: { database: context.host.id, row: context.rowId } satisfies ThisRecord }
        : {}),
      database: {
        ...source.database,
        version: context.attrs.version,
        views: availableLinkedViews(
          context.attrs.views,
          source.database.fields,
          source.rows,
        ),
      },
    };
  } finally {
    context.doc.destroy();
  }
}
// The views of a linked database and the fields of its source, read with the
// reader's rights (personal filters, #1347: lib/personal-filters-server.ts).
export async function linkedViewsFor(user: Identity, hostId: string, blockId: string, rowId?: string) {
  const context = await open(user, hostId, blockId, false, rowId);
  try {
    return { host: context.host, views: context.attrs.views, fields: (await database(context.source.id)).fields };
  } finally {
    context.doc.destroy();
  }
}
async function writeViews(context: Awaited<ReturnType<typeof open>>, views: View[]) {
  context.doc.transact(() => {
    context.node.setAttribute("views", JSON.stringify(views));
    context.node.setAttribute("version", String(context.attrs.version + 1));
  });
  const state = Y.encodeStateAsUpdate(context.doc),
    html = stateHtml(context.doc);
  if (context.rowId) {
    await run(
      "UPDATE row_documents SET state=?,html=?,updated_at=? WHERE row_id=?",
      state,
      html, nowText(),
      context.rowId,
    );
    await run(
      "UPDATE rows SET content=?,updated_at=? WHERE id=?",
      html, nowText(),
      context.rowId,
    );
  } else
    await run(
      "UPDATE documents SET state=?,html=?,updated_at=? WHERE page_id=?",
      state,
      html, nowText(),
      context.host.id,
    );
  await run(
    "UPDATE pages SET updated_at=? WHERE id=?", nowText(),
    context.host.id,
  );
  documentChanged(context.host.id, context.rowId);
}
// Runs inside the command transaction. Any failed source mutation also rolls back the merged document update.
export async function mutateLinkedDatabase(
  user: Identity,
  input: Record<string, unknown>,
) {
  const hostId = z.string().uuid().parse(input.pageId),
    blockId = z.string().uuid().parse(input.blockId),
    rowId = z
      .string()
      .uuid()
      .optional()
      .parse(input.rowId ?? undefined);
  const mutation = z
    .object({ action: z.string() })
    .passthrough()
    .parse(input.mutation);
  const host = await requirePage(user, hostId);
  const hostWritable = (await pageRole(user, host)) !== "viewer" && !host.locked;
  if (hostWritable && input.update)
    await command(
      user,
      {
        action: rowId ? "row.document.sync" : "document.sync",
        pageId: hostId,
        rowId,
        generation: input.generation,
        update: input.update,
      },
      true,
    );
  const context = await open(
    user,
    hostId,
    blockId,
    ["database.update", "row.move"].includes(mutation.action),
    rowId,
  );
  try {
    if (input.generation !== context.generation)
      throw new HttpError(
        409,
        "Die Dokumentversion wurde geändert. Bitte neu laden.",
      );
    let result: unknown = { ok: true };
    const d = await database(context.source.id);
    if (
      ["database.update", "row.move", "row.schedule"].includes(mutation.action)
    ) {
      if (input.sourceVersion !== d.version)
        throw new HttpError(
          409,
          "Die Datenquelle wurde geändert. Bitte die Ansicht aktualisieren.",
        );
      if (mutation.version !== context.attrs.version)
        throw new HttpError(
          409,
          "Diese Einbettung wurde geändert. Bitte die Ansicht aktualisieren.",
        );
    }
    if (mutation.action === "database.update") {
      if (JSON.stringify(mutation.fields) !== JSON.stringify(d.fields))
        throw new HttpError(
          400,
          "Eigenschaften bitte in der Quelldatenbank ändern.",
        );
      const views = linkedViewsSchema.parse(mutation.views);
      // A Flowlet's view needs a view of the database itself to bind to
      // (#1318): not in a linked one.
      if (views.some((v) => v.type === "flowlet" && context.attrs.views.find((old) => old.id === v.id)?.type !== "flowlet"))
        throw new HttpError(400, "Flowlet-Ansichten gibt es nur in der Datenbank selbst.");
      const fields = new Set(d.fields.map((f) => f.id));
      const check = (condition: Filter) => {
        if (!fields.has(condition.field))
          throw new HttpError(
            400,
            "Filter verweist auf eine unbekannte Eigenschaft.",
          );
        return condition;
      };
      for (const view of views) {
        try {
          if (view.calculations)
            view.calculations = validateCalculations(
              view.calculations,
              d.fields,
            );
        } catch (error) {
          throw new HttpError(400, (error as Error).message);
        }
        view.filters.forEach(check);
        if (view.filterGroup) transformFilterGroup(view.filterGroup, check);
        if (
          view.gallery?.cover === "field" &&
          !d.fields.some(
            (f) => f.id === view.gallery!.fieldId && f.type === "files",
          )
        )
          throw new HttpError(
            400,
            "Galerie verweist auf eine unbekannte Bildeigenschaft.",
          );
      }
      await validateViewRowOrders(context.source.id, views);
      await writeViews(context, views);
    } else if (mutation.action === "row.schedule") {
      result = await scheduleRow(user, context.source.id, mutation, {
        fields: d.fields,
        views: context.attrs.views,
        version: context.attrs.version,
      });
    } else if (mutation.action === "row.move") {
      result = await moveRow(user, context.source.id, mutation, {
        fields: d.fields,
        views: context.attrs.views,
        version: context.attrs.version,
        save: async (views) => await writeViews(context, views),
      });
    } else {
      const actions = [
        "rows.bulk",
        "row.create",
        "row.update",
        "row.button",
        "row.delete",
        // What a record's own dialog offers (#1838): icon and cover,
        // repeating, reminders and the star.
        "row.appearance",
        "row.recurrence",
        "row.repeat",
        "row.detachOccurrence",
        "reminder.set",
        "favorite.row",
        "rows.import",
        "rows.import.match",
        "rows.import.relations",
        "row.template.save",
        "row.template.default",
        "row.template.delete",
        "row.template.apply",
        "row.snapshot",
        "row.snapshot.restore",
        "comment.create",
        "comment.resolve",
        "comment.edit",
        "comment.delete",
        "comment.remove",
        "form.update",
        "form.submit",
      ];
      if (!actions.includes(mutation.action))
        throw new HttpError(
          400,
          "Diese Aktion ist in einer Einbettung nicht verfügbar.",
        );
      // An import here fills the source's properties; new ones are made in
      // the source database (#779).
      // So are ticket numbers taken from the file (#1087).
      if (
        mutation.action === "rows.import" &&
        ((mutation.newFields !== undefined && mutation.newFields !== null) || (mutation.ticketFloor !== undefined && mutation.ticketFloor !== null))
      )
        throw new HttpError(400, "Eigenschaften bitte in der Quelldatenbank ändern.");
      result = await command(user, { ...(await checkedMutation(user, context.source, d.fields, mutation)), pageId: context.source.id }, true);
    }
    // Whoever shows the source, itself or embedded elsewhere, loads it again
    // once this is committed: the live signal of this command names the host.
    if (mutation.action !== "database.update") afterTransaction(() => pagesChanged([context.source.id]));
    // The record's version after it, as every other change of one record
    // answers (lib/api.ts command()): its next change carries it.
    if (mutation.action === "row.move" || mutation.action === "row.schedule") {
      const changed = await one<{ version: number }>("SELECT version FROM rows WHERE id=?", String(mutation.rowId));
      if (changed) result = { ...(result as object), rowVersion: changed.version };
    }
    const stored = rowId
      ? (await one<{ state: Uint8Array }>(
          "SELECT state FROM row_documents WHERE row_id=?",
          rowId,
        ))
      : (await one<{ state: Uint8Array }>(
          "SELECT state FROM documents WHERE page_id=?",
          hostId,
        ));
    const data = await linkedDatabaseData(user, hostId, blockId, rowId);
    return {
      result,
      state: Buffer.from(
        stored?.state || Y.encodeStateAsUpdate(context.doc),
      ).toString("base64"),
      data,
      // The ETag the same data has as an answer of its own
      // (lib/linked-answer.ts): the refresh after this command is a 304.
      tag: contentTag(JSON.stringify(data)),
    };
  } finally {
    context.doc.destroy();
  }
}
