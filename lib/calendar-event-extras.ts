// Location and attendees of the events the CalDAV sync writes (#1035): a
// text or URL property of the view's records as the event's LOCATION (both
// ways) and the e-mail addresses of chosen properties as its ATTENDEEs –
// e-mail properties (one or several addresses), people (members by their
// address, only when the person syncing may see members' addresses) and
// relations (the related record's first e-mail property). Set per view next
// to the event text of #844 (view.eventText.location / .attendees); null
// when the view maps neither, so events stay exactly as before.
//
// Only what the person syncing may read goes out; a calendar change comes
// back only into properties they may write. Addresses are never logged.
import { all, one } from "./db";
import { unwritableFieldIds, visibleFields } from "./field-access";
import { readableRecords, schemaReader } from "./related-data";
import { recordTitle } from "./record-title";
import { cellText } from "./cell-text";
import {
  MAX_ATTENDEES,
  attendeeChoices,
  emailOf,
  emailTokens,
  eventExtrasActive,
  eventTextSchema,
  locationChoices,
} from "./calendar-event-text";
import type { Field, Identity, Page, Row, View } from "./types";

export type Guest = { email: string; name: string };
export const MAX_LOCATION = 500;
// A location as both sides compare it: one line, at most 500 characters.
export const placeText = (value: string) => Array.from(value.replace(/\s+/g, " ").trim()).slice(0, MAX_LOCATION).join("").trim();
// A name for CN: one line, at most 100 characters.
const nameText = (value: string) => Array.from(value.replace(/\s+/g, " ").trim()).slice(0, 100).join("").trim();

export type EventExtras = {
  // Whether a location or attendee property is mapped (and readable).
  location: boolean;
  attendees: boolean;
  // The calendar account's own addresses: never an attendee on either side.
  self: string[];
  // The location of a record's event.
  place(row: Pick<Row, "cells">): string;
  // The attendees of a record's event: valid addresses, each once, at most 100.
  guests(row: Pick<Row, "cells">): Guest[];
  // The cells a calendar change brings: the location into its property, new
  // addresses into the first e-mail property, removed ones out of the
  // e-mail properties that hold them. Only properties the person may write.
  writeBack(row: Pick<Row, "cells"> | undefined, remote: { location?: string; guests?: Guest[] }): Record<string, unknown>;
};

const ids = (value: unknown) => (Array.isArray(value) ? value : value ? [value] : []).filter((v): v is string => typeof v === "string");

export async function eventExtras(user: Identity, page: Page, fields: Field[], view: View, self: string[]): Promise<EventExtras | null> {
  const parsed = eventTextSchema.safeParse(view.eventText);
  if (!parsed.success || !eventExtrasActive(parsed.data)) return null;
  const config = parsed.data;
  const readable = new Set((await visibleFields(user, page, fields)).map((f) => f.id));
  const unwritable = await unwritableFieldIds(user, page, fields);
  const locationField = config.location ? locationChoices(fields).find((f) => f.id === config.location && readable.has(f.id)) || null : null;
  const sources = (config.attendees || []).flatMap((fid) => attendeeChoices(fields).filter((f) => f.id === fid && readable.has(f.id)));
  if (!locationField && !sources.length) return null;
  const own = new Set(self.map((s) => s.toLowerCase()));

  // Members by id with their address – only when the person may see the
  // members' addresses: a guest of the workspace sees only their own.
  let members = new Map<string, Guest>();
  if (sources.some((f) => f.type === "person")) {
    const guest = !!(await one("SELECT 1 FROM workspace_guests WHERE workspace_id=? AND user_id=?", page.workspace_id, user.id));
    const rows = await all<{ id: string; name: string; email: string | null }>(
      "SELECT u.id,u.name,u.email FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND u.disabled=0",
      page.workspace_id,
    );
    members = new Map(
      rows
        .filter((m) => !guest || m.id === user.id)
        .flatMap((m) => {
          const email = emailOf(m.email || "");
          return email ? [[m.id, { email, name: nameText(m.name || "") }] as const] : [];
        }),
    );
  }
  // Related records by id: their title and the addresses of their database's
  // first e-mail property (only records and properties the person may read).
  let contacts = new Map<string, Guest[]>();
  if (sources.some((f) => f.type === "relation")) {
    const schemaOf = schemaReader(user, page);
    const names = new Map<string, string>();
    for (const target of new Set(sources.flatMap((f) => (f.type === "relation" && f.relationPage ? [f.relationPage] : [])))) {
      const there = await schemaOf(target);
      const schema = there?.fields || [];
      const mail = schema.find((f) => f.type === "email");
      if (!there || !mail) continue;
      for (const r of await readableRecords(user, there.page)) {
        const name = nameText(await recordTitle(schema, r.cells, undefined, { reader: user, names }));
        contacts.set(
          r.id,
          emailTokens(r.cells[mail.id]).flatMap((token) => {
            const email = emailOf(token);
            return email ? [{ email, name }] : [];
          }),
        );
      }
    }
  }

  const guests = (row: Pick<Row, "cells">) => {
    const out = new Map<string, Guest>();
    const add = (g: Guest) => {
      if (out.size >= MAX_ATTENDEES || own.has(g.email)) return;
      const known = out.get(g.email);
      if (!known) out.set(g.email, g);
      else if (!known.name && g.name) known.name = g.name;
    };
    for (const field of sources) {
      const value = row.cells[field.id];
      if (field.type === "email")
        for (const token of emailTokens(value)) {
          const email = emailOf(token);
          if (email) add({ email, name: "" });
        }
      else if (field.type === "person")
        for (const mid of ids(value)) {
          const m = members.get(mid);
          if (m) add({ ...m });
        }
      else for (const rid of ids(value)) for (const g of contacts.get(rid) || []) add({ ...g });
    }
    return [...out.values()];
  };
  const place = (row: Pick<Row, "cells">) => (locationField ? placeText(cellText(row.cells[locationField.id])) : "");
  const mailFields = sources.filter((f) => f.type === "email" && !unwritable.has(f.id));

  return {
    location: !!locationField,
    attendees: sources.length > 0,
    self: [...own],
    place,
    guests,
    writeBack(row, remote) {
      const cells = row?.cells || {};
      const patch: Record<string, unknown> = {};
      if (locationField && !unwritable.has(locationField.id) && remote.location !== undefined && place({ cells }) !== remote.location)
        patch[locationField.id] = remote.location;
      if (sources.length && remote.guests) {
        const wanted = new Set(remote.guests.map((g) => g.email).filter((e) => !own.has(e)));
        const before = new Set(guests({ cells }).map((g) => g.email));
        const same = before.size === wanted.size && [...before].every((e) => wanted.has(e));
        if (!same && mailFields.length) {
          // Removed there: out of the e-mail properties – only addresses that
          // went out (not those beyond the limit, not invalid text).
          const next = new Map(
            mailFields.map((f) => [f.id, emailTokens(cells[f.id]).filter((token) => {
              const email = emailOf(token);
              return !email || !before.has(email) || wanted.has(email);
            })]),
          );
          const after = new Set(guests({ cells: { ...cells, ...Object.fromEntries([...next].map(([k, v]) => [k, v.join(", ")])) } }).map((g) => g.email));
          // Added there: into the first e-mail property, up to the limit.
          const first = next.get(mailFields[0].id)!;
          for (const email of wanted) {
            if (after.size >= MAX_ATTENDEES) break;
            if (!after.has(email)) {
              first.push(email);
              after.add(email);
            }
          }
          for (const f of mailFields) {
            const tokens = next.get(f.id)!;
            if (tokens.join("\n") !== emailTokens(cells[f.id]).join("\n")) patch[f.id] = tokens.join(", ");
          }
        }
      }
      return patch;
    },
  };
}
