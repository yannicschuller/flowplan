import type { ComponentPropsWithRef } from "react";

type DatePartProps = Omit<ComponentPropsWithRef<"input">, "type" | "value"> & {
  type: "date" | "time" | "datetime-local";
  value: string;
};

// The native input owns editing, validation, the picker and the accessible name.
// Its value is already calendar-local. Re-parsing it as a Date would shift it.
export function DatePart({ value, type, ...props }: DatePartProps) {
  const invalid = props["aria-invalid"];
  return (
    <span className="date-part">
      <input {...props} type={type} value={value} />
      {value && (!invalid || invalid === "false") && (
        <span className="date-display pointer-events-none self-center z-1 min-w-[0] px-[theme(--spacing-fixed-10)_theme(--spacing-fixed-28)] whitespace-nowrap overflow-hidden text-ellipsis [font-variant-numeric:tabular-nums]" aria-hidden>
          {type === "datetime-local" ? value.replace("T", " ") : value}
        </span>
      )}
    </span>
  );
}
