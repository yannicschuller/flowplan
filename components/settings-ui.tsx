"use client";
// Building blocks for the settings and the administration
// (docs/settings-architecture.md): a card of rows with the label and its
// explanation on the left and the control on the right (stacked on phones),
// fixed control widths, a switch, a number with its unit, a usage bar,
// status badges, the inline saving state, a danger zone, an empty state and
// a table that becomes a list on phones. Panels use these instead of their
// own layout CSS.
import type { ReactNode } from "react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { CheckCircle, CircleNotch, WarningCircle } from "@phosphor-icons/react";
import { DONE_MS, type ConfirmState } from "@/lib/confirmation";
import { LoadState } from "./load-state";
import { ConfirmButton } from "./confirm-button";
import { useT } from "./i18n";
import type { SettingsLevel } from "@/lib/settings-level";
import { LevelDot, LevelHidden, LevelScope, useLevelGate } from "./settings-level";
import { useLeaveGuard } from "./use-leave-guard";

// A card: a titled group of setting rows. `id` makes it a target of the
// search and of addresses like #settings/account/passkeys. In Settings the
// card has a level (#294, components/settings-level.tsx): its own `level`,
// else the one of the registry entry with its id, else the section's; above
// the person's level it is left out, and its rows take its level. Every
// card heading in Settings shows its level's mark, also an inherited one.
export function SettingGroup({
  title,
  description,
  children,
  actions,
  id,
  tone,
  level,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  id?: string;
  tone?: "danger";
  level?: SettingsLevel;
}) {
  const gate = useLevelGate(id, level);
  if (gate.hidden) return null;
  return (
    <section className={`setting-group${tone === "danger" ? " danger-zone" : ""}`} id={id} aria-labelledby={id ? `${id}-title` : undefined}>
      <header>
        <div className={gate.level ? "setting-group-title" : undefined}>
          {gate.level && <LevelDot level={gate.level} />}
          <h2 id={id ? `${id}-title` : undefined}>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {actions && <div className="setting-group-actions">{actions}</div>}
      </header>
      <div className="setting-rows">
        <LevelScope level={gate.level}>{children}</LevelScope>
      </div>
    </section>
  );
}

// The red card at the end of a section for what cannot be undone.
export function DangerZone({ title, description, children, id }: { title?: string; description?: ReactNode; children: ReactNode; id?: string }) {
  const t = useT();
  return (
    <SettingGroup tone="danger" id={id} title={title || t("Gefahrenzone", "Danger zone")} description={description}>
      {children}
    </SettingGroup>
  );
}

// One setting: label and explanation left, control right. With `id` the
// label belongs to the control of that id; `wide` puts the control under
// the text (text areas, lists). `anchor` gives the row itself an id: a
// target of the search and of #settings/<section>/<anchor>. In Settings
// the row has a level (#294): its own `level`, else the registry entry's
// with its anchor (then it shows the level's mark), else its card's; above
// the person's level it is left out.
export function SettingRow({
  label,
  description,
  children,
  id,
  wide = false,
  anchor,
  level,
}: {
  label: string;
  description?: ReactNode;
  children: ReactNode;
  id?: string;
  wide?: boolean;
  anchor?: string;
  level?: SettingsLevel;
}) {
  const gate = useLevelGate(anchor, level);
  if (gate.hidden) return <LevelHidden />;
  return (
    <div className={`setting-row${wide ? " wide" : ""}`} id={anchor}>
      <div className="setting-text">
        {gate.own && gate.level && <LevelDot level={gate.level} />}
        {id ? <label htmlFor={id}>{label}</label> : <span className="setting-label">{label}</span>}
        {description && <small>{description}</small>}
      </div>
      <div className="setting-control">{children}</div>
    </div>
  );
}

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

// A switch row: the whole text is the switch's label.
export function SwitchRow({
  label,
  description,
  checked,
  onChange,
  disabled,
  describedBy,
  anchor,
  level,
}: {
  label: string;
  description?: ReactNode;
  checked: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
  describedBy?: string;
  anchor?: string;
  level?: SettingsLevel;
}) {
  return (
    <SettingRow label={label} description={description} anchor={anchor} level={level}>
      <Switch checked={checked} onChange={onChange} label={label} disabled={disabled} describedBy={describedBy} />
    </SettingRow>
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
    <span className="number-field">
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
    <div className={`usage-meter ${level}`}>
      <div className="usage-meter-text">
        <span>{label}</span>
        <strong>{limit > 0 ? `${format(used)} / ${format(limit)}` : `${format(used)} · ∞`}</strong>
      </div>
      {limit > 0 && (
        <div className="usage-meter-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(used, limit)}>
          <span style={{ width: `${Math.max(share * 100, used > 0 ? 2 : 0)}%` }} />
        </div>
      )}
    </div>
  );
}

// "Unsaved changes" with save and discard, shown only when something changed;
// leaving the section while it shows asks first.
export function SaveBar({ dirty, busy, onDiscard, saveLabel, discardLabel, message }: { dirty: boolean; busy?: boolean; onDiscard: () => void; saveLabel: string; discardLabel: string; message: string }) {
  const t = useT();
  useLeaveGuard(dirty && !busy);
  // Saved: the bar stays for the moment its button confirms it (#1844).
  const [saved, setSaved] = useState(false);
  const saving = useRef(false);
  useLayoutEffect(() => {
    if (busy) {
      if (dirty) saving.current = true;
      return;
    }
    const worked = saving.current && !dirty;
    saving.current = false;
    if (worked) setSaved(true);
  }, [busy, dirty]);
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), DONE_MS);
    return () => clearTimeout(timer);
  }, [saved]);
  if (!dirty && !saved && !(busy && saving.current)) return null;
  return (
    <div className="save-bar" role="region" aria-label={dirty ? message : t("Gespeichert", "Saved")}>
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
export function SaveActions({ dirty, status, onDiscard, onSave, className = "admin-text-actions" }: { dirty: boolean; status: SaveStatus; onDiscard: () => void; onSave: () => void; className?: string }) {
  const t = useT();
  useLeaveGuard(dirty && status.state !== "saving");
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
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const run = useCallback(async <T,>(fn: () => Promise<T>) => {
    clearTimeout(timer.current);
    setStatus({ state: "saving" });
    try {
      const result = await fn();
      setStatus({ state: "saved" });
      timer.current = setTimeout(() => setStatus({ state: "idle" }), shown);
      return result;
    } catch (e) {
      setStatus({ state: "error", error: (e as Error).message });
      return undefined;
    }
  }, [shown]);
  return [status, run];
}
export const useSaveButton = () => useSaveState(DONE_MS);
export function SaveState({ status, errorOnly }: { status: SaveStatus; errorOnly?: boolean }) {
  const t = useT();
  if (errorOnly && status.state !== "error") return null;
  return (
    <span className={`save-state ${status.state}`} role="status" aria-live="polite">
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

// Inside a group of settings until its content is there: loading, or what
// failed with "Erneut versuchen" (`error` from components/use-load.ts).
export function GroupLoading({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const t = useT();
  return (
    <LoadState size="sm" error={error} onRetry={onRetry}>
      <p className="setting-note settings-loading" role="status">
        {t("Wird geladen …", "Loading …")}
      </p>
    </LoadState>
  );
}

// Nothing there yet: an icon, one sentence and, if it helps, the action.
export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="settings-empty">
      {icon && <span className="settings-empty-icon" aria-hidden>{icon}</span>}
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
  const t = useT();
  if (!rows.length && empty) return <>{empty}</>;
  return (
    <table className="responsive-table" aria-label={label}>
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.key} scope="col" className={c.align === "end" ? "end" : undefined}>
              {c.header || <span className="sr-only">{t("Aktionen", "Actions")}</span>}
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
