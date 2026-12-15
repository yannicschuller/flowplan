"use client";
// Parts the setup wizards of the settings share ("SSO / Verzeichnis
// einrichten", "Backup-Ziel einrichten", "Eigene Domain einrichten" – on the
// step dialog, modules/ui/ui/step-dialog.tsx): choice tiles, a value with a
// copy button, a block of lines to copy (shown masked where it holds a
// secret, copied as it is), a note in a tone, and the summary list.
// No inline styles (strict CSP): app/setup-wizards.css.
import { useId, type ReactNode } from "react";
import { CheckCircle, Circle, Copy, Info, Warning, XCircle, type Icon } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { showToast } from "@/modules/ui/ui/toast";

async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    showToast({ text: done });
  } catch {
    /* the value stays selectable */
  }
}

export type Tile<V extends string> = { value: V; label: string; description?: string; icon: Icon };
// Radio tiles (the feature assistant's look, app/feature-assistant.css).
export function SetupTiles<V extends string>({ legend, tiles, value, onChange }: { legend: string; tiles: Tile<V>[]; value: V; onChange: (value: V) => void }) {
  const name = useId();
  return (
    <fieldset className="setup-tiles-group m-[0] p-[0] [border:0] min-w-[0]">
      <legend className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">{legend}</legend>
      <div className="assistant-tiles display-grid gap-fixed-10 setup-tiles" data-count={tiles.length}>
        {tiles.map((tile) => {
          const on = tile.value === value;
          const Glyph = tile.icon;
          return (
            <label key={tile.value} className="assistant-tile relative gap-fixed-10 setup-tile" data-checked={on || undefined} data-value={tile.value}>
              <input type="radio" name={name} value={tile.value} checked={on} onChange={() => onChange(tile.value)} />
              <Glyph size={24} weight={on ? "fill" : "duotone"} aria-hidden />
              <span className="wizard-tile-text display-grid gap-fixed-2 min-w-[0]">
                <span>{tile.label}</span>
                {tile.description && <small>{tile.description}</small>}
              </span>
              <span className="assistant-tile-check flex" aria-hidden>
                {on ? <CheckCircle size={20} weight="fill" /> : <Circle size={20} />}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

// One value to copy: its label, the value as code, a copy button.
export function CopyValue({ label, value, copyLabel }: { label: string; value: string; copyLabel?: string }) {
  const t = useT();
  return (
    <div className="setup-copy display-grid items-center gap-[theme(--spacing-fixed-4)_theme(--spacing-fixed-10)]">
      <span className="setup-copy-label text-secondary-text [font-size:var(--text-sm-plus)]">{label}</span>
      <code className="setup-copy-value min-w-[0] wrap-anywhere [font-family:var(--font-mono)] [font-size:var(--text-sm)] [background:none] text-foreground">{value}</code>
      <button type="button" className="icon-button" aria-label={copyLabel ?? t(`${label} kopieren`, `Copy ${label}`)} title={t("Kopieren", "Copy")} onClick={async () => { await copyText(value, t("Kopiert.", "Copied.")); }}>
        <Copy size={16} />
      </button>
    </div>
  );
}

// Lines to copy (commands, environment variables): `shown` is what the page
// shows, `copied` what the button copies (with the secrets).
export function CopyBlock({ label, shown, copied, copyLabel }: { label: string; shown: string; copied?: string; copyLabel: string }) {
  const t = useT();
  return (
    <div className="setup-block display-grid gap-fixed-6 min-w-[0]">
      <div className="setup-block-head flex items-center justify-between gap-fixed-10 [font-weight:550] [font-size:var(--text-md)]">
        <span>{label}</span>
        <button type="button" className="button compact" onClick={async () => { await copyText(copied ?? shown, t("Kopiert.", "Copied.")); }}>
          <Copy size={14} aria-hidden /> {copyLabel}
        </button>
      </div>
      <pre className="setup-block-text m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--code-inline-bg)] text-(--code-inline-fg) [font-family:var(--font-mono)] [font-size:var(--text-sm)] [line-height:1.55] whitespace-pre-wrap wrap-anywhere" tabIndex={0} role="region" aria-label={label}>
        {shown}
      </pre>
    </div>
  );
}

const NOTE_ICONS = { info: Info, ok: CheckCircle, warn: Warning, error: XCircle } satisfies Record<string, Icon>;
// A note in a tone (info, ok, warn, error); errors and warnings are read out.
export function SetupNote({ tone, title, children }: { tone: "info" | "ok" | "warn" | "error"; title?: string; children?: ReactNode }) {
  const Glyph = NOTE_ICONS[tone];
  return (
    <div className="setup-note display-grid grid-cols-[auto_minmax(0,_1fr)] gap-fixed-10 p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [font-size:var(--text-sm-plus)] [line-height:1.45]" data-tone={tone} role={tone === "error" || tone === "warn" ? "alert" : "status"}>
      <Glyph size={18} weight="fill" aria-hidden />
      <div>
        {title && <strong>{title}</strong>}
        {children}
      </div>
    </div>
  );
}

// The summary: rows of what is set up, each with its state.
export type SummaryRow = { label: string; value: ReactNode; state?: "ok" | "skip" | "warn" | "todo" };
export function SetupSummary({ rows }: { rows: SummaryRow[] }) {
  return (
    <dl className="setup-summary display-grid m-[0] overflow-hidden">
      {rows.map((row) => (
        <div key={row.label} data-state={row.state}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
