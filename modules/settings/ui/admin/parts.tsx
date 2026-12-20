"use client";
// Pieces the administration's sections share: the status line at the top of
// a section, and rows that save one instance setting (modules/instance/instance-settings.ts)
// as soon as it changes, with the saving state next to the control. A form
// sends only its own fields; the others keep their stored values.
import { ApiError } from "@/modules/ui/ui/ui";
import { adminRequestError } from "../admin-directory";
import { useId, useRef, useState, type ReactNode } from "react";
import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import type { InstanceSettings } from "@/modules/instance/instance-settings";
import { docsLanguage } from "@/modules/i18n/i18n";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { PAGE_SIZES, pageList } from "@/modules/admin/admin-pager";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { SaveState, Switch, useSaveState } from "@/modules/ui/ui/form-primitives";
import { useAdmin } from "../admin-context";

export { AdminStatus, FixLink, type StatusItem } from "@/modules/settings-kit/ui/admin-status";

// Docs pages (docs.flowplan.org) in the reader's language, with the
// heading's anchor: German, or the English text (also under /fr and /zh,
// which show English pages with a note, #367).
export function useDocs() {
  const lang = docsLanguage(useLocale());
  return (page: string, anchorDe?: string, anchorEn?: string) => `https://docs.flowplan.org/${lang}/${page}${anchorDe ? `#${lang === "de" ? anchorDe : anchorEn || anchorDe}` : ""}`;
}

export function useAdminAction(onError: (message: string) => void) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const run = async (action: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      onError(adminRequestError(error, t));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return [busy, run] as const;
}

export function useAdminSave(secret?: string) {
  const t = useT();
  const [status, run] = useSaveState();
  const pending = useRef(false);
  const save = async <T,>(write: () => Promise<T>) => {
    if (pending.current) return;
    pending.current = true;
    return run(async () => {
      try {
        return await write();
      } catch (error) {
        const message = adminRequestError(error, t, t("Nicht gespeichert", "Not saved"));
        const privateDetail = error instanceof ApiError && ((secret && message.includes(secret)) || /https?:\/\/|\S+@\S+|(?:password|secret|token)\s*[:=]/i.test(message));
        throw new Error(privateDetail ? t("Nicht gespeichert", "Not saved") : message);
      } finally {
        pending.current = false;
      }
    });
  };
  return [status, save] as const;
}

// Saves a part of the instance settings, then reloads /api/admin.
export function useInstanceSettings() {
  const { data, mutate, load } = useAdmin();
  const save = async (patch: Partial<InstanceSettings>) => {
    await mutate({ action: "admin.settings", settings: patch });
    await load();
    return true;
  };
  return { settings: data?.settings ?? null, save };
}

export function useSettingDraft<T extends boolean | string>(stored: T, source: T | number | null = stored) {
  const [previous, setPrevious] = useState(source);
  const [draft, setDraft] = useState(stored);
  if (!Object.is(previous, source)) {
    setPrevious(source);
    setDraft(stored);
  }
  return [draft, setDraft] as const;
}

type Key<V> = {
  [K in keyof InstanceSettings]-?: InstanceSettings[K] extends V ? K : never;
}[keyof InstanceSettings];

// A switch for one instance setting; settings that are not a boolean pass
// `checked` and `patch` (backupInterval: "hourly" ↔ on).
export function InstanceSwitch({
  field,
  label,
  description,
  disabled,
  checked,
  patch,
}: {
  field: keyof InstanceSettings;
  label: string;
  description?: ReactNode;
  disabled?: boolean;
  checked?: boolean;
  patch?: (on: boolean) => Partial<InstanceSettings>;
}) {
  const { settings, save } = useInstanceSettings();
  const [status, run] = useAdminSave();
  const stored = checked ?? !!settings?.[field];
  const [shown, setShown] = useSettingDraft(stored);
  return (
    <SettingRow label={label} description={description}>
      <SaveState status={status} />
      <Switch
        checked={shown}
        label={label}
        disabled={disabled || status.state === "saving"}
        onChange={async (on) => {
          setShown(on);
          if ((await run(() => save(patch ? patch(on) : { [field]: on }))) === undefined) setShown(stored);
        }}
      />
    </SettingRow>
  );
}

// A choice for one instance setting.
export function InstanceSelect<K extends keyof InstanceSettings>({
  field,
  label,
  description,
  options,
  standard,
  parse = (value) => value,
}: {
  field: K;
  label: string;
  description?: ReactNode;
  options: { value: string; label: string }[];
  // A first choice that clears the stored value: the environment's default
  // (null in modules/instance/instance-settings.ts), labelled with what that is.
  standard?: string;
  // The stored value of a choice (numbers, true/false).
  parse?: (value: string) => string | number | boolean;
}) {
  const id = useId();
  const { settings, save } = useInstanceSettings();
  const [status, run] = useAdminSave();
  const stored = settings?.[field];
  const choices = standard === undefined ? options : [{ value: "", label: standard }, ...options];
  return (
    <SettingRow id={id} label={label} description={description}>
      <SaveState status={status} />
      <Select
        id={id}
        className="control-md"
        value={stored === null || stored === undefined ? (standard === undefined ? options[0].value : "") : String(stored)}
        disabled={status.state === "saving"}
        onChange={(e) => run(() => save({ [field]: e.target.value === "" && standard !== undefined ? null : parse(e.target.value) }))}
      >
        {choices.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    </SettingRow>
  );
}

// A number for one instance setting, saved when the field is left (or with
// Enter). Empty means "not set" unless `required`; out-of-range values are
// brought into range when saving, not while typing.
export function InstanceNumber({
  field,
  label,
  description,
  unit,
  min = 0,
  max,
  placeholder,
  fallback,
}: {
  field: Key<number | null | undefined>;
  label: string;
  description?: ReactNode;
  unit?: string;
  min?: number;
  max?: number;
  placeholder?: string;
  // Used when the field is required and left empty.
  fallback?: number;
}) {
  const id = useId();
  const { settings, save } = useInstanceSettings();
  const [status, run] = useAdminSave();
  const stored = settings?.[field] ?? null;
  return (
    <SettingRow id={id} label={label} description={description}>
      <SaveState status={status} />
      <NumberInput id={id} value={stored} disabled={status.state === "saving"} unit={unit} min={min} max={max} placeholder={placeholder} fallback={fallback} onCommit={(value) => run(() => save({ [field]: value }))} />
    </SettingRow>
  );
}

// A number field that reports its value when it is left: empty → null (or
// the fallback), otherwise clamped to min…max.
export function NumberInput({
  id,
  value,
  unit,
  min = 0,
  max,
  placeholder,
  fallback,
  label,
  disabled,
  onCommit,
}: {
  id?: string;
  value: number | null;
  unit?: string;
  min?: number;
  max?: number;
  placeholder?: string;
  fallback?: number;
  // Without a row label (e.g. in a table).
  label?: string;
  disabled?: boolean;
  onCommit: (value: number | null) => void;
}) {
  const [raw, setRaw] = useSettingDraft(value === null ? "" : String(value), value);
  const commit = () => {
    if (disabled) return;
    const text = raw.trim();
    let next: number | null = text === "" ? (fallback ?? null) : Math.round(Number(text));
    if (next !== null && !Number.isFinite(next)) next = value;
    if (next !== null) next = Math.min(max ?? next, Math.max(min, next));
    setRaw(next === null ? "" : String(next));
    if (next !== value) onCommit(next);
  };
  return (
    <span className="number-field inline-flex items-center [background:var(--bg)] overflow-hidden">
      <input
        id={id}
        type="number"
        disabled={disabled}
        inputMode="numeric"
        min={min}
        max={max}
        aria-label={label}
        placeholder={placeholder}
        value={raw}
        onChange={(e) => setRaw(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
      />
      {unit && <span aria-hidden>{unit}</span>}
    </span>
  );
}

// A text for one instance setting: "Speichern" appears once it changed
// (Enter in a single-line field saves too).
export function InstanceText({
  field,
  label,
  description,
  placeholder,
  maxLength,
  multiline = false,
}: {
  field: "name" | "announcement" | "moreLimitsUrl" | "contentReportsContact" | "mailClientGoogleId" | "mailClientMicrosoftId";
  label: string;
  description?: ReactNode;
  placeholder?: string;
  maxLength: number;
  multiline?: boolean;
}) {
  const t = useT();
  const id = useId();
  const { settings, save } = useInstanceSettings();
  const [status, run] = useAdminSave();
  const stored = settings?.[field] ?? "";
  const [draft, setDraft] = useSettingDraft(stored);
  const dirty = draft !== stored;
  const submit = () => run(() => save({ [field]: draft.trim() }));
  const props = {
    id,
    maxLength,
    placeholder,
    value: draft,
    readOnly: status.state === "saving",
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
  };
  return (
    <SettingRow wide={multiline} id={id} label={label} description={description}>
      <div className={`admin-text-setting flex-wrap items-center gap-fixed-8 w-full${multiline ? " multiline" : ""}`}>
        {multiline ? (
          <textarea rows={3} {...props} />
        ) : (
          <input
            className="control-lg"
            {...props}
            onKeyDown={(e) => {
              if (e.key === "Enter" && dirty && status.state !== "saving") {
                e.preventDefault();
                return submit();
              }
            }}
          />
        )}
        {(dirty || status.state !== "idle") && (
          <span className="admin-text-actions flex flex-wrap items-center justify-end gap-fixed-8">
            {dirty && (
              <>
                <button type="button" className="button" onClick={() => setDraft(stored)} disabled={status.state === "saving"}>
                  {t("Verwerfen", "Discard")}
                </button>
                <button type="button" className="button primary" onClick={submit} disabled={status.state === "saving"}>
                  {t("Speichern", "Save")}
                </button>
              </>
            )}
            <SaveState status={status} />
          </span>
        )}
      </div>
    </SettingRow>
  );
}

// The pager of the administration's tables (users, workspaces – #738):
// "1–25 von 112", the pages and the page size. Pages count from 1.
export function Pager({
  total,
  first,
  shown,
  page,
  pages,
  perPage,
  onPage,
  onPerPage,
  label,
}: {
  total: number;
  first: number;
  shown: number;
  page: number;
  pages: number;
  perPage: number;
  onPage: (p: number) => void;
  onPerPage: (n: number) => void;
  // The name of the page navigation ("Seiten" when left out).
  label?: string;
}) {
  const t = useT();
  const from = (first + 1).toLocaleString(LOCALE_TAG),
    to = (first + shown).toLocaleString(LOCALE_TAG),
    all = total.toLocaleString(LOCALE_TAG);
  return (
    <footer className="ux-pager flex flex-wrap items-center gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] [border-top:theme(--spacing-fixed-1)_solid_var(--border)] [font-size:var(--text-md)] [font-variant-numeric:tabular-nums]">
      <span className="ux-pager-count muted" aria-live="polite">
        {t(`${from}–${to} von ${all}`, `${from}–${to} of ${all}`)}
      </span>
      {pages > 1 && (
        <nav className="ux-pages flex items-center gap-fixed-2" aria-label={label || t("Seiten", "Pages")}>
          <button type="button" className="icon-button" aria-label={t("Vorherige Seite", "Previous page")} disabled={page <= 1} onClick={() => onPage(page - 1)}>
            <CaretLeft size={14} aria-hidden className="ux-flip" />
          </button>
          {pageList(page, pages).map((p, i) =>
            p === null ? (
              <span key={`gap${i}`} className="ux-page-gap min-w-fixed-20 text-muted-foreground text-center" aria-hidden>
                …
              </span>
            ) : (
              <button
                key={p}
                type="button"
                className={`ux-page p-[0_theme(--spacing-fixed-6)]${p === page ? " on" : ""}`}
                aria-current={p === page ? "page" : undefined}
                aria-label={t(`Seite ${p}`, `Page ${p}`)}
                onClick={() => onPage(p)}
              >
                {p}
              </button>
            ),
          )}
          <button type="button" className="icon-button" aria-label={t("Nächste Seite", "Next page")} disabled={page >= pages} onClick={() => onPage(page + 1)}>
            <CaretRight size={14} aria-hidden className="ux-flip" />
          </button>
        </nav>
      )}
      <Select className="ux-per-page" aria-label={t("Einträge pro Seite", "Rows per page")} value={String(perPage)} onChange={(e) => onPerPage(Number(e.target.value))}>
        {PAGE_SIZES.map((n) => (
          <option key={n} value={n}>
            {t(`${n} pro Seite`, `${n} per page`)}
          </option>
        ))}
      </Select>
    </footer>
  );
}
