import { isCellNumber, isCellText } from "@/modules/database-model/empty-value";
import { useT } from "@/modules/i18n/ui/i18n";
import { LOCALE_TAG, tr } from "@/modules/i18n/locale-tag";
import type { Field } from "@/modules/shared/types";
import { cellText } from "@/modules/database-model/database";
import { percentAggregate } from "@/modules/database-model/rollups";
import { formatFieldNumber, ratingMax } from "@/modules/database-model/field-format";
import { formatDateValue, hasOffset, isTimed, validDateValue } from "@/modules/shared/date-values";
const errors = {
  "#ACCESS": tr("Kein Zugriff auf die verknüpfte Datenbank", "No access to the linked database"),
  "#PROPERTY": tr("Verknüpfte Eigenschaft fehlt", "Linked property missing"),
  "#RELATION": tr("Relation fehlt", "Relation missing"),
  "#CYCLE": tr("Zirkuläre Berechnung", "Circular calculation"),
  "#LIMIT": tr("Berechnung zu komplex", "Calculation too complex"),
};
function rollupError(messages: Readonly<Record<string, string>>, value: string) {
  return messages[value];
}
export function RollupValue({
  field,
  value,
}: {
  field: Field;
  value: unknown;
}) {
  const t = useT();
  const error = isCellText(value) && rollupError(errors, value);
  if (error)
    return (
      <span className="rollup-error" title={error}>
        {error}
      </span>
    );
  if (value === null || value === undefined)
    return <span className="muted">—</span>;
  // Earliest/latest Created or Edited time (#129) and other instants read
  // in the viewer's time zone.
  if (isCellText(value) && validDateValue(value) && isTimed(value) && hasOffset(value))
    return <span>{formatDateValue(value)}</span>;
  if (!isCellNumber(value)) return <span>{cellText(value) || "—"}</span>;
  // Number properties use the same bar/ring display with their own format.
  const percent = field.type === "rollup" && percentAggregate(field.aggregate);
  const label =
    field.type === "number"
      ? formatFieldNumber(value, field)
      : new Intl.NumberFormat(LOCALE_TAG, {
          maximumFractionDigits: 2,
          ...(percent && { style: "percent" as const }),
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
