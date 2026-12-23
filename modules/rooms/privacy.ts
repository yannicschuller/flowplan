// What a booking may say about itself in the room (#1472,
// docs/specs/displays.md §1 "Privacy in a room"): title and organizer only
// when its organizer switched that on – and never of an event in an
// end-to-end encrypted space, behind a journal PIN or a page protection, or
// of a record only some may see. Worked out on every read, from the event as
// it is now; everything that leaves a room (state, room plan, events) goes
// through here.
import { one } from "@/modules/platform/db";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { pageShielded } from "@/modules/workspaces/page-locks";
import { cellText } from "@/modules/shared/cell-text";
import { translate, type Locale } from "@/modules/i18n/i18n";
import type { Field, Row } from "@/modules/shared/types";
import type { BookingRow, SlotRow } from "./store";

type Shown = { title: string; organizer?: string };
async function hidden(pageIds: (string | null | undefined)[]) {
  for (const id of new Set(pageIds)) {
    if (!id) continue;
    const page = await one<{ space_id: string }>("SELECT space_id FROM pages WHERE id=?", id);
    if (page && ((await isEncryptedPage(page)) || (await pageShielded(id)))) return true;
  }
  return false;
}
// Title and organizer, or null: private.
export async function shownDetails(b: BookingRow, lang: Locale, slot: Pick<SlotRow, "title" | "organizer"> | null = null): Promise<Shown | null> {
  // From an external calendar: kept only when the administrators let the
  // room show it, never of a private event (modules/rooms/external.ts).
  if (b.external) return slot?.title ? { title: slot.title, ...(!!slot.organizer && { organizer: slot.organizer }) } : null;
  if (!b.show_details || b.display_id) return null;
  let title: string;
  if (b.meeting_id) {
    const m = await one<{ title: string; space_id: string | null; page_id: string | null; db_page_id: string | null }>("SELECT title,space_id,page_id,db_page_id FROM sched_meetings WHERE id=?", b.meeting_id);
    if (!m || (m.space_id && (await isEncryptedPage({ space_id: m.space_id }))) || (await hidden([m.page_id, m.db_page_id]))) return null;
    title = m.title;
  } else {
    const r = b.row_id
      ? await one<{ page_id: string; cells: string; access: string | null; fields: string }>("SELECT r.page_id,r.cells,r.access,d.fields FROM rows r JOIN databases d ON d.page_id=r.page_id WHERE r.id=?", b.row_id)
      : undefined;
    if (!r || r.access === "private" || (await hidden([r.page_id]))) return null;
    const fields: Field[] = JSON.parse(r.fields);
    const cells: Row["cells"] = JSON.parse(r.cells);
    title = cellText(cells[fields[0]?.id || "title"]);
  }
  const organizer = b.organizer_id ? (await one<{ name: string }>("SELECT name FROM users WHERE id=?", b.organizer_id))?.name : undefined;
  return { title: title.replace(/\s+/g, " ").trim().slice(0, 200) || translate(lang)("Ohne Titel", "Untitled"), ...(!!organizer && { organizer }) };
}
