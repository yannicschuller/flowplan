"use client";
// Form and status primitives that panels in settings and elsewhere share:
// fixed control widths, a switch, a number with its unit, a usage bar,
// status badges, the inline saving state, an empty state and a table that
// becomes a list on phones. The level-aware cards and rows that hold them
// are in modules/settings-kit/ui/settings-ui.tsx.
import { errorMessage } from "@/modules/platform/error-message";
import type { ReactNode } from "react";
import { useCallback, useId, useState } from "react";
import { useSubscription } from "./effects";
import { CheckCircle, CircleNotch, WarningCircle } from "@phosphor-icons/react";
import { DONE_MS, type ConfirmState } from "@/modules/ui/confirmation";
import { ConfirmButton } from "./confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";

// The three widths a control in a row may have; on phones every control
// takes the full width. Use as className on inputs and selects.
export const CONTROL = { sm: "control-sm", md: "control-md", lg: "control-lg" } as const;

// A switch for one setting; the row's label names it.
// `describedBy`: the id of a note about it, e.g. why it is disabled.
export function Switch({ checked, onChange, label, disabled, describedBy }: { checked: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean; describedBy?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} aria-describedby={describedBy} className="switch" disabled={disabled} onClick={() => onChange(!checked)}>
      <span aria-hidden />
    </button>
  );
}

// A number with its unit; empty means "not set" (null).
export function NumberField({
  value,
  onChange,
  unit,
  placeholder,
  min = 0,
  max,
  label,
  required = false,
  id,
}: {
  value: number | null | undefined;
  onChange: (value: number | null) => void;
  unit?: string;
  placeholder?: string;
  min?: number;
  max?: number;
  label: string;
  required?: boolean;
  id?: string;
}) {
  const own = useId();
  return (
    <span className="number-field inline-flex items-center [background:var(--bg)] overflow-hidden">
      <input
        id={id || own}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        required={required}
        aria-label={label}
        placeholder={placeholder}
        value={value ?? ""}
        onChange={(e) => {
          const raw = e.target.value.trim();
          if (raw === "") return onChange(null);
          const n = Math.round(Number(raw));
          if (Number.isFinite(n)) onChange(Math.min(max ?? n, Math.max(min, n)));
        }}
      />
      {unit && <span aria-hidden>{unit}</span>}
    </span>
  );
}

// How much of a limit is used: "120 MB of 500 MB".
export function UsageMeter({ used, limit, label, format }: { used: number; limit: number; label: string; format: (n: number) => string }) {
  const share = limit > 0 ? Math.min(1, used / limit) : 0;
  const level = share >= 0.95 ? "full" : share >= 0.8 ? "high" : "";
  return (
    <div className={`usage-meter display-grid gap-fixed-6 min-w-[0] ${level}`}>
      <div className="usage-meter-text flex justify-between gap-fixed-12 text-secondary-text [font-size:var(--text-md)]">
        <span>{label}</span>
        <strong>{limit > 0 ? `${format(used)} / ${format(limit)}` : `${format(used)} · ∞`}</strong>
      </div>
      {limit > 0 && (
        <div className="usage-meter-bar h-fixed-6 rounded-[theme(--spacing-fixed-999)] [background:var(--hover)] overflow-hidden" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(used, limit)}>
          <span style={{ width: `${Math.max(share * 100, used > 0 ? 2 : 0)}%` }} />
        </div>
      )}
    </div>
  );
}

// "Unsaved changes" with save and discard, shown only when something changed.
export function SaveBar({ dirty, busy, onDiscard, saveLabel, discardLabel, message }: { dirty: boolean; busy?: boolean; onDiscard: () => void; saveLabel: string; discardLabel: string; message: string }) {
  const t = useT();
  // Saved: the bar stays for the moment its button confirms it (#1844).
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  if (busy && dirty && !saving) setSaving(true);
  if (!busy && saving) {
    setSaving(false);
    if (!dirty) setSaved(true);
  }
  useSubscription(() => {
    if (!saved) return () => {};
    const timer = setTimeout(() => setSaved(false), DONE_MS);
    return () => clearTimeout(timer);
  }, [saved]);
  if (!dirty && !saved && !(busy && saving)) return null;
  return (
    <div className="save-bar position-sticky z-20 bottom-fixed-16 flex items-center gap-fixed-10 mt-fixed-8 p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)_theme(--spacing-fixed-10)_theme(--spacing-fixed-18)] [background:var(--bg)] shadow-raised" role="region" aria-label={dirty ? message : t("Gespeichert", "Saved")}>
      <span>{dirty && message}</span>
      {dirty && (
        <button type="button" className="button" onClick={onDiscard} disabled={busy}>
          {discardLabel}
        </button>
      )}
      <ConfirmButton type={dirty ? "submit" : "button"} className="button primary" disabled={busy} state={busy ? "busy" : saved ? "done" : "idle"} done={t("Gespeichert", "Saved")}>
        {saveLabel}
      </ConfirmButton>
    </div>
  );
}

// "Verwerfen" and "Speichern" under one field, once it changed; the save
// button stays for the moment it confirms. `status` from useSaveButton().
export function SaveActions({
  dirty,
  status,
  onDiscard,
  onSave,
  className = "admin-text-actions flex flex-wrap items-center justify-end gap-fixed-8",
}: {
  dirty: boolean;
  status: SaveStatus;
  onDiscard: () => void;
  onSave: () => void;
  className?: string;
}) {
  const t = useT();
  if (!dirty && status.state === "idle") return null;
  return (
    <span className={className}>
      <SaveState status={status} errorOnly />
      {dirty && (
        <button type="button" className="button" onClick={onDiscard} disabled={status.state === "saving"}>
          {t("Verwerfen", "Discard")}
        </button>
      )}
      {(dirty || status.state !== "error") && (
        <ConfirmButton className="button primary" state={confirmOf(status)} done={t("Gespeichert", "Saved")} onClick={() => dirty && onSave()} disabled={status.state === "saving"}>
          {t("Speichern", "Save")}
        </ConfirmButton>
      )}
    </span>
  );
}

// ok · warn · error · off · info. The dot and the text carry the meaning
// together, never the colour alone.
export type Tone = "ok" | "warn" | "error" | "off" | "info";
export function StatusBadge({ tone, children, title }: { tone: Tone; children: ReactNode; title?: string }) {
  return (
    <span className={`status-badge ${tone}`} title={title}>
      {children}
    </span>
  );
}

// The saving state of a setting that saves on change, shown next to it:
// "Speichert …", "Gespeichert", or the error. `useSaveState().run(fn)`
// wraps the request; the "saved" note fades after a few seconds. Where a
// save button triggers it, the button confirms by itself (#1844): with
// `useSaveButton()`, ConfirmButton's `state={confirmOf(status)}` and
// `<SaveState status={status} errorOnly />` for what failed.
export type SaveStatus = { state: "idle" | "saving" | "saved" | "error"; error?: string };
export const confirmOf = (status: SaveStatus): ConfirmState => (status.state === "saving" ? "busy" : status.state === "saved" ? "done" : "idle");
export function useSaveState(shown = 3000): [SaveStatus, <T>(fn: () => Promise<T>) => Promise<T | undefined>] {
  const [status, setStatus] = useState<SaveStatus>({ state: "idle" });
  useSubscription(() => {
    if (status.state !== "saved") return () => {};
    const timer = setTimeout(() => setStatus({ state: "idle" }), shown);
    return () => clearTimeout(timer);
  }, [status, shown]);
  const run = useCallback(async <T,>(fn: () => Promise<T>) => {
    setStatus({ state: "saving" });
    try {
      const result = await fn();
      setStatus({ state: "saved" });
      return result;
    } catch (e) {
      setStatus({ state: "error", error: (errorMessage(e) ?? "") });
      return undefined;
    }
  }, []);
  return [status, run];
}
export const useSaveButton = () => useSaveState(DONE_MS);
export function SaveState({ status, errorOnly }: { status: SaveStatus; errorOnly?: boolean }) {
  const t = useT();
  if (errorOnly && status.state !== "error") return null;
  return (
    <span className={`save-state gap-fixed-6 min-h-fixed-20 ${status.state}`} role="status" aria-live="polite">
      {status.state === "saving" && (
        <>
          <CircleNotch size={14} aria-hidden className="spin" />
          {t("Speichert …", "Saving …")}
        </>
      )}
      {status.state === "saved" && (
        <>
          <CheckCircle size={14} aria-hidden />
          {t("Gespeichert", "Saved")}
        </>
      )}
      {status.state === "error" && (
        <>
          <WarningCircle size={14} aria-hidden />
          {status.error || t("Nicht gespeichert", "Not saved")}
        </>
      )}
    </span>
  );
}

// Nothing there yet: an icon, one sentence and, if it helps, the action.
export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="settings-empty flex items-center gap-fixed-12 text-secondary-text">
      {icon && <span className="settings-empty-icon display-grid place-items-center shrink-0 w-fixed-36 h-fixed-36 rounded-[theme(--spacing-fixed-10)] [background:var(--surface)]" aria-hidden>{icon}</span>}
      <div>
        <strong>{title}</strong>
        {children && <p>{children}</p>}
      </div>
      {action}
    </div>
  );
}

// A table on wide screens, a list of cards on phones: the `primary` column
// is the card's title, the others follow with their header as label.
export type Column<T> = { key: string; header: string; render: (row: T) => ReactNode; align?: "end"; primary?: boolean; hideOnPhone?: boolean };
export function ResponsiveTable<T>({ label, columns, rows, rowKey, empty }: { label: string; columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string; empty?: ReactNode }) {
  if (!rows.length && empty) return <>{empty}</>;
  return (
    <table className="responsive-table" aria-label={label}>
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.key} scope="col" className={c.align === "end" ? "end" : undefined}>
              {c.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={rowKey(row)}>
            {columns.map((c) => (
              <td key={c.key} data-label={c.primary ? undefined : c.header} className={[c.primary ? "primary" : "", c.align === "end" ? "end" : "", c.hideOnPhone ? "hide-phone" : ""].filter(Boolean).join(" ") || undefined}>
                {c.render(row)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
