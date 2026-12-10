// What a calendar event carries besides the record's title (#844): chosen
// properties of the record in the event's title ("[POST] Deliverable",
// "#POST Deliverable" or "Deliverable (POST)") and as lines of its
// description ("Status: In Arbeit"), set per calendar or timeline view
// (view.eventText). The same text goes out on all three ways a view reaches
// a calendar: the subscription (lib/calendar-feed.ts), the CalDAV server
// (lib/caldav.ts) and the two-way sync (lib/calendar-sync.ts). What comes
// back from a calendar loses exactly what was added here, so the record's
// title never collects the prefix and its document never the lines.
//
// Client-safe (the view settings show a preview); the values a reader may
// see are gathered on the server (lib/calendar-event-context.ts).
import { z } from "zod";
import { cellLabel, type CellLabelContext } from "./cell-label";
import { cellText } from "./cell-text";
import { isEmptyValue } from "./empty-value";
import type { Field } from "./types";

// Properties that may give attendees at most, and attendees per event at most.
export const ATTENDEE_SOURCES = 5;
export const MAX_ATTENDEES = 100;
export const eventTextStyles = ["brackets", "hash", "suffix"] as const;
export type EventTextStyle = (typeof eventTextStyles)[number];
const fieldIds = z
  .array(z.string().min(1).max(500))
  .max(10)
  .refine((ids) => new Set(ids).size === ids.length);
export const eventTextSchema = z.object({
  // Properties in the event's title, in this order, and how they are put there.
  title: fieldIds.optional(),
  style: z.enum(eventTextStyles).optional(),
  // Properties as lines of the description, in this order.
  description: fieldIds.optional(),
  // The record's text (shortened) in the description of the subscription and
  // of CalDAV; the two-way sync carries it anyway.
  text: z.boolean().optional(),
  // CalDAV sync only (#1035): a text or URL property as the event's
  // location (both ways), and properties whose e-mail addresses become the
  // event's attendees (off unless chosen; the calendar server may send
  // invitations to them).
  location: z.string().min(1).max(500).optional(),
  attendees: fieldIds.max(ATTENDEE_SOURCES).optional(),
});
export type EventTextConfig = z.infer<typeof eventTextSchema>;

// The values in a title at most (with "…"), a description line at most, the
// record's text in a subscribed or CalDAV event at most.
export const MAX_AFFIX = 120;
export const MAX_LINE = 300;
export const MAX_TEXT = 2000;

// Whether a view adds anything; without it events are exactly as before.
export const eventTextActive = (config: EventTextConfig | undefined | null): config is EventTextConfig =>
  !!(config && (config.title?.length || config.description?.length || config.text));

// Properties that can go into an event: all but the title itself.
export const eventTextChoices = (fields: readonly Field[]) => fields.slice(1);

// The location of a synced event: a text or URL property (#1035).
export const locationChoices = (fields: readonly Field[]) => eventTextChoices(fields).filter((f) => f.type === "text" || f.type === "url");
// Attendees: e-mail properties, people (members by their address) and
// relations (the related record's first e-mail property).
export const attendeeChoices = (fields: readonly Field[]) =>
  eventTextChoices(fields).filter((f) => f.type === "email" || f.type === "person" || f.type === "relation");
// Whether a view maps anything onto location or attendees (CalDAV sync).
export const eventExtrasActive = (config: EventTextConfig | undefined | null): config is EventTextConfig =>
  !!(config && (config.location || config.attendees?.length));

// A plain e-mail address (RFC 5321-ish: no quotes, comments or IP
// literals), at most 254 characters. What passes needs no escaping in an
// iCalendar mailto: value.
const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
export const validEmail = (value: string) => value.length <= 254 && EMAIL.test(value) && !value.startsWith(".") && !value.includes("..");
// The entries of an e-mail cell: one or several addresses, separated by
// commas, semicolons or line breaks.
export function emailTokens(value: unknown): string[] {
  if (typeof value !== "string") return [];
  return value
    .split(/[,;\r\n]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}
// The address of an entry ("a@b", "mailto:a@b", "Name <a@b>"), lower-case;
// null when it is none.
export function emailOf(entry: string): string | null {
  const inner = /<([^<>]*)>\s*$/.exec(entry)?.[1] ?? entry;
  const bare = inner.trim().replace(/^mailto:/i, "").trim().toLowerCase();
  return validEmail(bare) ? bare : null;
}

// The chosen properties that exist and that the reader may see, in order.
export function eventTextFields(config: EventTextConfig, fields: readonly Field[], readable?: ReadonlySet<string>) {
  const byId = new Map(eventTextChoices(fields).map((f) => [f.id, f]));
  const pick = (ids: string[] | undefined) =>
    (ids || []).flatMap((id) => {
      const field = byId.get(id);
      return field && (!readable || readable.has(id)) ? [field] : [];
    });
  return { title: pick(config.title), description: pick(config.description) };
}

const LIST_TYPES = new Set<Field["type"]>(["multiselect", "person", "created_by", "updated_by", "relation", "files", "aliases"]);
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
// Cut to `max` characters (whole code points) with "…".
export function cut(s: string, max: number) {
  const chars = Array.from(s);
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join("").trimEnd()}…`;
}

// The values of a cell as plain text, one per entry of a list (tags, people,
// related records); empty ones are left out, and so are related records
// the reader cannot see.
export function eventValues(field: Field, value: unknown, ctx: CellLabelContext = {}): string[] {
  if (isEmptyValue(value, field.type)) return [];
  if (field.type === "checklist" && Array.isArray(value)) {
    const items = value.filter((item) => item && typeof item === "object") as { done?: boolean }[];
    return items.length ? [`${items.filter((item) => item.done).length}/${items.length}`] : [];
  }
  if (field.type === "relation" && ctx.related) {
    const known = new Set((ctx.related[field.relationPage || ""] || []).map((r) => r.id));
    value = (Array.isArray(value) ? value : [value]).filter((id) => typeof id === "string" && known.has(id));
  }
  const entries = LIST_TYPES.has(field.type) ? (Array.isArray(value) ? value : [value]) : [value];
  return entries
    .map((entry) => {
      const arg = LIST_TYPES.has(field.type) ? [entry] : entry;
      try {
        return oneLine(cellLabel(field, arg, ctx));
      } catch {
        return oneLine(cellText(entry));
      }
    })
    .filter(Boolean);
}

export type TitleAffix = { prefix: string; suffix: string };
export const NO_AFFIX: TitleAffix = { prefix: "", suffix: "" };
// What the chosen properties add to the title, in the view's style.
export function titleAffix(style: EventTextStyle | undefined, values: string[]): TitleAffix {
  if (!values.length) return NO_AFFIX;
  if (style === "hash") return { prefix: `${cut(values.map((v) => `#${v}`).join(" "), MAX_AFFIX)} `, suffix: "" };
  const inner = cut(values.join(", "), MAX_AFFIX);
  return style === "suffix" ? { prefix: "", suffix: ` (${inner})` } : { prefix: `[${inner}] `, suffix: "" };
}
export const eventTitle = (base: string, affix: TitleAffix) => `${affix.prefix}${base}${affix.suffix}`;
// The title a calendar sends back without what titleAffix added; a title
// that no longer carries exactly that is taken as it is (renamed there).
export function stripEventTitle(incoming: string, affix: TitleAffix) {
  const { prefix, suffix } = affix;
  if (!prefix && !suffix) return incoming;
  const text = incoming.trim();
  if (text === `${prefix}${suffix}`.trim()) return "";
  if (text.length >= prefix.length + suffix.length && text.startsWith(prefix) && text.endsWith(suffix))
    return text.slice(prefix.length, text.length - suffix.length).trim();
  return incoming;
}

// "Status: In Arbeit" per chosen property with a value.
export function descriptionLines(fields: readonly Field[], valuesOf: (field: Field) => string[]) {
  return fields.flatMap((field) => {
    const values = valuesOf(field);
    return values.length ? [cut(`${oneLine(field.name)}: ${values.join(", ")}`, MAX_LINE)] : [];
  });
}
// The description of a subscribed or CalDAV event: the property lines, the
// record's text, the link (alone, as before, when nothing is chosen).
export function linkDescription(lines: string[], text: string, link: string) {
  return [lines.join("\n"), text, link].filter(Boolean).join("\n\n");
}
// The description the sync writes before its link: the property lines,
// then the record's text (whole; it only goes to the calendar, #979).
export const syncDescription = (lines: string[], text: string) => [lines.join("\n"), text].filter(Boolean).join("\n\n");

/* Plain text (shared with lib/calendar-sync.ts) */

export function normalizeText(text: string) {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
export function htmlToText(html: string) {
  return normalizeText(
    html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|h[1-6]|tr|blockquote|pre)>/gi, "\n")
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&"),
  );
}
// The record's document (stored as HTML, older records as text) as plain text.
export const documentText = (content: string | null | undefined) => {
  const source = content || "";
  return source.startsWith("<") ? htmlToText(source) : normalizeText(source);
};
