// Coloured mentions of records (#1066): a database may name one select
// property (a status, a category …) in its settings ("Erwähnungen färben
// nach …", `settings.mentionColor`, lib/database-settings-schema.ts); every
// mention of one of its records – the page-link chip in documents, the
// @ mention in comments and chat messages – then shows the colour of the
// record's option (#242/#868, lib/option-colors.ts) instead of the plain
// look. The colour reaches the browser with the record's icon
// (lib/link-targets.ts, GET /api/link-targets), only when the reader may
// read the record and the property. Client-safe.
import { isTagField } from "./page-properties";
import { isOptionColor, legacyOptionColor, OPTION_COLORS, optionColor, type OptionColor } from "./option-colors";
import type { DatabaseSettings } from "./database-settings-schema";
import type { Field } from "./types";

// The properties mentions can be coloured by: selects with options of
// their own (a status is one). Multi-selects have no one colour; the
// title property is never a select.
export const mentionColorCandidates = (fields: readonly Field[]): Field[] =>
  fields.filter((f) => f.type === "select" && !isTagField(f));

// The property the database's mentions are coloured by, or undefined:
// none chosen, or the chosen one is gone or no longer a select.
export function mentionColorField(fields: readonly Field[], settings: Pick<DatabaseSettings, "mentionColor"> | null | undefined): Field | undefined {
  const id = settings?.mentionColor;
  return id ? mentionColorCandidates(fields).find((f) => f.id === id) : undefined;
}

// The colour a record's mention shows for the value of that property: the
// option's own colour, else the colour a fixed word always had (Done green
// …); nothing for an empty value, an unknown option or an option shown
// grey only because it has no colour.
export function mentionColorOf(field: Pick<Field, "options" | "optionColors">, value: unknown): OptionColor | undefined {
  if (typeof value !== "string" || !value || !(field.options || []).includes(value)) return undefined;
  const own = optionColor(field, value);
  if (own) return own;
  const legacy = legacyOptionColor(value);
  return legacy === "gray" ? undefined : legacy;
}

// The class names a coloured mention carries (app/option-colors.css):
// `mention-colored` and the option palette's `opt-<colour>`.
export const MENTION_COLOR_CLASSES = ["mention-colored", ...OPTION_COLORS.map((c) => `opt-${c}`)];
// Puts a mention's colour on an element (editor chips, read-only links):
// the classes and data-mention-color, or removes them for null.
export function applyMentionColor(element: Element, color: string | null | undefined) {
  const shown = isOptionColor(color) ? color : null;
  if ((element.getAttribute("data-mention-color") || null) === shown) return;
  element.classList.remove(...MENTION_COLOR_CLASSES);
  if (shown) {
    element.classList.add("mention-colored", `opt-${shown}`);
    element.setAttribute("data-mention-color", shown);
  } else element.removeAttribute("data-mention-color");
}
// The same for React elements: the class names to add ("" for none).
export const mentionColorClass = (color: string | null | undefined) => (isOptionColor(color) ? ` mention-colored opt-${color}` : "");
