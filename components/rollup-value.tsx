import { useT } from "./i18n";
import { LOCALE_TAG, tr } from "@/lib/locale-tag";
import type { Field } from "@/lib/types";
import { cellText } from "@/lib/database";
import { percentAggregate } from "@/lib/rollups";
import { formatFieldNumber, ratingMax } from "@/lib/field-format";
import { browserZone, hasOffset, isTimed, validDateValue } from "@/lib/date-values";
import { formatDateValueHere } from "@/lib/clock-date";
const errors: Record<string, string> = {
  "#ACCESS": tr("Kein Zugriff auf die verknüpfte Datenbank", "No access to the linked database"),
  "#PROPERTY": tr("Verknüpfte Eigenschaft fehlt", "Linked property missing"),
  "#RELATION": tr("Relation fehlt", "Relation missing"),
  "#CYCLE": tr("Zirkuläre Berechnung", "Circular calculation"),
  "#LIMIT": tr("Berechnung zu komplex", "Calculation too complex"),
};
export function RollupValue({
  field,
  value,
}: {
  field: Field;
  value: unknown;
}) {
  const t = useT();
  if (typeof value === "string" && errors[value])
    return (
      <span className="rollup-error" title={errors[value]}>
        {errors[value]}
      </span>
    );
  if (value === null || value === undefined)
    return <span className="muted">—</span>;
  // Earliest/latest Created or Edited time (#129) and other instants read
  // in the viewer's time zone.
  if (typeof value === "string" && validDateValue(value) && isTimed(value) && hasOffset(value))
    return <span>{formatDateValueHere(value, browserZone())}</span>;
  if (typeof value !== "number") return <span>{cellText(value) || "—"}</span>;
  // Number properties use the same bar/ring display with their own format.
  const percent = field.type === "rollup" && percentAggregate(field.aggregate);
  const label =
    field.type === "number"
      ? formatFieldNumber(value, field)
      : new Intl.NumberFormat(LOCALE_TAG, {
          maximumFractionDigits: 2,
          ...(percent ? { style: "percent" as const } : {}),
        }).format(value);
  if (!field.rollupDisplay || field.rollupDisplay === "number")
    return <span>{label}</span>;
  if (field.rollupDisplay === "rating") {
    const max = ratingMax(field),
      stars = Math.max(0, Math.min(max, Math.round(value)));
    return (
      <span
        className="rating-value"
        role="img"
        aria-label={t(`${stars} von ${max} Sternen`, `${stars} of ${max} stars`)}
      >
        {Array.from({ length: max }, (_, i) => (
          <span key={i} className={i < stars ? "on" : ""} aria-hidden="true">
            ★
          </span>
        ))}
      </span>
    );
  }
  const max = percent ? 1 : field.rollupMax || 100,
    progress = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <span className={`rollup-progress rollup-${field.rollupDisplay}`}>
      <span
        role="progressbar"
        aria-label={field.name}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={Math.max(0, Math.min(max, value))}
        aria-valuetext={label}
      >
        {field.rollupDisplay === "ring" ? (
          <svg viewBox="0 0 36 36" aria-hidden="true">
            <circle className="rollup-track" cx="18" cy="18" r="15.9" />
            <circle
              className="rollup-fill"
              cx="18"
              cy="18"
              r="15.9"
              strokeDasharray={`${progress} 100`}
            />
          </svg>
        ) : (
          <span style={{ width: `${progress}%` }} />
        )}
      </span>
      <span>{label}</span>
    </span>
  );
}
