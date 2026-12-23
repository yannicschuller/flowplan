// The announcements of a display: a database view's newest records as
// notices, apart from ./records.ts because a notice shows its record's page
// (./documents.ts), which shows records itself.
import { one } from "@/modules/platform/db";
import { isCellText } from "@/modules/database-model/empty-value";
import { fileUrls } from "@/modules/shared/file-cells";
import { isTimed, Temporal, validDateValue, instantOf } from "@/modules/shared/date-values";
import { PLAIN_VIEW, splitViewSource } from "@/modules/shared/image-view";
import { documentBlocks } from "./documents";
import { cell, line, millis, opaqueId, people, recordTitle } from "./format";
import { filePicture } from "./picture";
import { RECORD_LIMITS, records, wholeRecords, type Source } from "./records";
import type { Reader } from "./access";
import type { Field, Row } from "@/modules/shared/types";
import type { Announcement } from "../types";

// The newest records of a view as notices: by the view's date property
// (else its first visible one), a record without a date by when it was
// created. The text is the record's page, else its first text property.
const CREATED = "display:created";
export async function announcements(source: Source): Promise<{ items: Announcement[] }> {
  const { reader, cells, page, shown, fields } = source;
  const dateField = fields.find((f) => f.id === source.view.dateField && f.type === "date") ?? shown.find((f) => f.type === "date");
  const created: Field = { id: CREATED, name: "", type: "created_at" };
  const at = (row: Row) => {
    const value = dateField ? row.cells[dateField.id] : null;
    if (validDateValue(value)) {
      try {
        return isTimed(value) ? instantOf(value, cells.zone).epochMilliseconds : Temporal.PlainDate.from(value.slice(0, 10)).toZonedDateTime(cells.zone).epochMilliseconds;
      } catch {}
    }
    return millis(row.cells[CREATED] ?? row.created_at);
  };
  const { rows } = await records({ ...source, all: [...source.all, created] }, { cells: [...(dateField ? [dateField.id] : []), CREATED] });
  // Days first: the exact moment only of those that may be among the newest
  // (within a day, whatever the time zone).
  const days = rows
    .map((row) => {
      const value = dateField ? row.cells[dateField.id] : null;
      return { row, day: String(isCellText(value) && value ? value : row.cells[CREATED]).slice(0, 10) };
    })
    .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  const last = days[RECORD_LIMITS.announcements - 1]?.day ?? "";
  const from = validDateValue(last) ? Temporal.PlainDate.from(last).subtract({ days: 2 }).toString() : "";
  const newest = days
    .filter(({ day }) => day >= from)
    .map(({ row }) => ({ id: row.id, at: at(row) }))
    .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id))
    .slice(0, RECORD_LIMITS.announcements);
  const whole = await wholeRecords(source, newest.map((n) => n.id));
  const textField = shown.slice(1).find((f) => f.type === "text");
  const personField = shown.find((f) => f.type === "person" || f.type === "created_by");
  const items: Announcement[] = [];
  for (const { id, at } of newest) {
    const row = whole.get(id);
    if (!row) continue;
    const stored = (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", row.id))?.html ?? row.content ?? "";
    const source = { pageId: page.id, rowId: row.id };
    let blocks = stored.trimStart().startsWith("<") ? await documentBlocks(stored, reader, { source, maxBlocks: RECORD_LIMITS.announcementBlocks, maxText: RECORD_LIMITS.announcementText }) : [];
    if (!blocks.length) {
      const text = stored.trim() || (textField ? (cell(textField, row.cells[textField.id], cells, RECORD_LIMITS.announcementText)?.text ?? "") : "");
      if (text) blocks = [{ type: "paragraph", spans: [{ text: line(text, RECORD_LIMITS.announcementText) }] }];
    }
    // The first picture leads: the record's cover, one in its text, a file.
    let imageUrl = (await uploaded(reader, String(row.cover || ""), page.id))?.imageUrl;
    if (!imageUrl) {
      const first = blocks.find((block) => block.type === "image");
      if (first) {
        imageUrl = first.imageUrl;
        blocks = blocks.filter((block) => block !== first);
      }
    }
    if (!imageUrl)
      for (const url of shown.filter((f) => f.type === "files").flatMap((f) => fileUrls(row.cells[f.id])).slice(0, 5))
        if ((imageUrl = (await uploaded(reader, url, page.id))?.imageUrl)) break;
    const author = (personField && people(personField.type === "person" ? row.cells[personField.id] : row.created_by, cells.members)[0]) || cells.members.get(row.created_by);
    items.push({ id: opaqueId("row", row.id), title: recordTitle(fields, row, cells), blocks, ...(!!imageUrl && { imageUrl }), ...(!!author && { author }), at });
  }
  return { items };
}
async function uploaded(reader: Reader, address: string, source: string) {
  if (!address.startsWith("/api/files/")) return null;
  const { src, view } = splitViewSource(address);
  return await filePicture(reader, src, view ?? PLAIN_VIEW, source);
}
