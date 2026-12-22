// A property's value as one line of plain text, the way tables, boards and
// galleries show it – for places that can only take text, like the labels
// beside a timeline bar: people by name (not their ids), related records
// by title, sprints and files by name, dates and numbers formatted, a
// checked checkbox as "✓ <property>". Client-safe.
import { cellText } from "@/modules/shared/cell-text";
import { formatDuration } from "@/modules/shared/durations";
import { isCellNumber, isCellText, isEmptyValue } from "./empty-value";
import { formatFieldDate, formatFieldNumber, formatTimestamp, isTimestampType, displayText } from "./field-format";
import { fileLabel, fileUrls } from "./file-cells";
import { isFormattedText, toPlain } from "@/modules/shared/inline-markdown";
import { personIds } from "./person-values";
import type { Field, Row } from "@/modules/shared/types";
import type { ClockHours } from "@/modules/shared/clock-pref";
import { SLA_STATE_TEXT, slaStateOf } from "@/modules/shared/sla-schema";

export type CellLabelContext = {
  // All properties of the database (which text properties are formatted).
  fields?: readonly Pick<Field, "id" | "type">[];
  members?: readonly { id: string; name: string }[];
  // Records of related databases by database id.
  related?: Readonly<Record<string, readonly { id: string; cells: Row["cells"] }[]>>;
  sprints?: readonly { id: string; name: string }[];
  files?: readonly { url: string; name: string }[];
  zone?: string;
  // The reader's clock where the caller knows it (server-rendered pages,
  // #1276); otherwise this page's.
  hours?: ClockHours;
  t?: (de: string, en: string) => string;
};

export function cellLabel(field: Field, value: Row["cells"][string], ctx: CellLabelContext = {}): string {
  const t = ctx.t || ((_de: string, en: string) => en);
  if (isEmptyValue(value, field.type)) return "";
  let text: string;
  const title = ctx.fields?.[0];
  if (isFormattedText(field, title ? [title] : [])) text = toPlain(cellText(value));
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
          .filter((id): id is string => isCellText(id) && !!id)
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
        text = isCellText(value) ? formatFieldDate(value, field, ctx.zone, ctx.hours) : "";
        break;
      case "number":
        text = isCellNumber(value) ? formatFieldNumber(value, field) : cellText(value);
        break;
      case "progress":
        text = isCellNumber(value) ? `${Math.round(value * 100)} %` : "";
        break;
      case "time":
        text = isCellNumber(value) && value > 0 ? formatDuration(value) : "";
        break;
      // SLA tracking (#1264): the state's name.
      case "sla": {
        const state = slaStateOf(value);
        text = state ? t(...SLA_STATE_TEXT[state]) : "";
        break;
      }
      default:
        text = isTimestampType(field.type) ? formatTimestamp(value, field, ctx.zone, ctx.hours) : Array.isArray(value) ? value.map((v) => cellText(v)).join(", ") : displayText(field, value, ctx.zone, ctx.hours);
    }
  return text.replace(/\s+/g, " ").trim();
}
