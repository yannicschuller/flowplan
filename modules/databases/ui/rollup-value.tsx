import { isCellNumber, isCellText } from "@/modules/database-model/empty-value";
import { useT } from "@/modules/i18n/ui/i18n";
import type { Field } from "@/modules/shared/types";
import { cellLabel, ROLLUP_ERROR_TEXT, type CellLabelContext } from "@/modules/database-model/cell-label";
import { percentAggregate } from "@/modules/database-model/rollups";
import { formatFieldNumber, ratingMax, rollupValueText } from "@/modules/database-model/field-format";
export function RollupValue({
  field,
  value,
  names,
}: {
  field: Field;
  value: unknown;
  // The names behind the ids a rollup lists (people, records, files).
  names?: CellLabelContext;
}) {
  const t = useT();
  if (isCellText(value) && Object.hasOwn(ROLLUP_ERROR_TEXT, value))
    return (
      <span className="rollup-error" title={t(...ROLLUP_ERROR_TEXT[value])}>
        {t(...ROLLUP_ERROR_TEXT[value])}
      </span>
    );
  if (value === null || value === undefined)
    return <span className="muted">—</span>;
  // Earliest/latest date like a date property (#1643), listed values each as
  // their own property shows them.
  if (!isCellNumber(value)) return <span>{cellLabel(field, value, { ...names, t }) || "—"}</span>;
  // Number properties use the same bar/ring display with their own format.
  const percent = field.type === "rollup" && percentAggregate(field.aggregate);
  const label = field.type === "number" ? formatFieldNumber(value, field) : rollupValueText(field, value);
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
        aria-valuetext={label ?? undefined}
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
