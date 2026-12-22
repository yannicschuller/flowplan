// A property's value as one line of plain text, the way tables, boards and
// galleries show it – for places that can only take text, like the labels
// beside a timeline bar: people by name (not their ids), related records
// by title, sprints and files by name, dates and numbers formatted, a
// checked checkbox as "✓ <property>". Client-safe.
import { cellText } from "./cell-text";
import { formatDuration } from "./durations";
import { isEmptyValue } from "./empty-value";
import { formatFieldDate, formatFieldNumber, formatTimestamp, isTimestampType, displayText } from "./field-format";
import { fileLabel, fileUrls } from "./file-cells";
import { isFormattedText, toPlain } from "./inline-markdown";
import { personIds } from "./person-values";
import type { Field } from "./types";
import type { ClockHours } from "./clock-pref";
import { SLA_STATE_TEXT } from "./sla-schema";

export type CellLabelContext = {
  // All properties of the database (which text properties are formatted).
  fields?: readonly Pick<Field, "id" | "type">[];
  members?: readonly { id: string; name: string }[];
  // Records of related databases by database id.
  related?: Readonly<Record<string, readonly { id: string; cells: Record<string, unknown> }[]>>;
  sprints?: readonly { id: string; name: string }[];
  files?: readonly { url: string; name: string }[];
  zone?: string;
  // The reader's clock where the caller knows it (server-rendered pages,
  // #1276); otherwise this page's.
  hours?: ClockHours;
  t?: (de: string, en: string) => string;
};

export function cellLabel(field: Field, value: unknown, ctx: CellLabelContext = {}): string {
  const t = ctx.t || ((_de: string, en: string) => en);
  if (isEmptyValue(value, field.type)) return "";
  let text: string;
  if (isFormattedText(field, (ctx.fields || []) as Pick<Field, "id">[])) text = toPlain(cellText(value));
  else
    switch (field.type) {
      case "person":
      case "created_by":
      case "updated_by":
        text = personIds(value)
          .map((id) => ctx.members?.find((m) => m.id === id)?.name || "")
          .filter(Boolean)
          .join(", ");
        break;
      case "relation":
        text = (Array.isArray(value) ? value : [value])
          .filter((id): id is string => typeof id === "string" && !!id)
          .map((id) => {
            const target = ctx.related?.[field.relationPage || ""]?.find((r) => r.id === id);
            return target ? cellText(target.cells.title) || t("Ohne Titel", "Untitled") : t("Nicht verfügbar", "Not available");
          })
          .join(", ");
        break;
      case "sprint":
        text = ctx.sprints?.find((s) => s.id === value)?.name || "";
        break;
      case "files": {
        const names = new Map((ctx.files || []).map((f) => [f.url, f.name]));
        text = fileUrls(value)
          .map((url) => fileLabel(url, names))
          .join(", ");
        break;
      }
      case "checkbox":
        text = value === true ? `✓ ${field.name}` : "";
        break;
      case "date":
      case "last_contact":
      case "next_step":
        text = typeof value === "string" ? formatFieldDate(value, field, ctx.zone, ctx.hours) : "";
        break;
      case "number":
        text = typeof value === "number" ? formatFieldNumber(value, field) : cellText(value);
        break;
      case "progress":
        text = typeof value === "number" ? `${Math.round(value * 100)} %` : "";
        break;
      case "time":
        text = typeof value === "number" && value > 0 ? formatDuration(value) : "";
        break;
      // SLA tracking (#1264): the state's name.
      case "sla":
        text = typeof value === "string" && Object.hasOwn(SLA_STATE_TEXT, value) ? t(...SLA_STATE_TEXT[value as keyof typeof SLA_STATE_TEXT]) : "";
        break;
      default:
        text = isTimestampType(field.type) ? formatTimestamp(value, field, ctx.zone, ctx.hours) : Array.isArray(value) ? value.map((v) => cellText(v)).join(", ") : displayText(field, value, ctx.zone, ctx.hours);
    }
  return text.replace(/\s+/g, " ").trim();
}
