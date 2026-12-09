"use client";
// Parts the setup wizards of the settings share ("SSO / Verzeichnis
// einrichten", "Backup-Ziel einrichten", "Eigene Domain einrichten" – on the
// step dialog, components/step-dialog.tsx): choice tiles, a value with a
// copy button, a block of lines to copy (shown masked where it holds a
// secret, copied as it is), a note in a tone, and the summary list.
// No inline styles (strict CSP): app/setup-wizards.css.
import { useId, type ReactNode } from "react";
import { CheckCircle, Circle, Copy, Info, Warning, XCircle, type Icon } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { showToast } from "./toast";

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
    <fieldset className="setup-tiles-group">
      <legend className="wizard-hint">{legend}</legend>
      <div className="assistant-tiles setup-tiles" data-count={tiles.length}>
        {tiles.map((tile) => {
          const on = tile.value === value;
          const Glyph = tile.icon;
          return (
            <label key={tile.value} className="assistant-tile setup-tile" data-checked={on || undefined} data-value={tile.value}>
              <input type="radio" name={name} value={tile.value} checked={on} onChange={() => onChange(tile.value)} />
              <Glyph size={24} weight={on ? "fill" : "duotone"} aria-hidden />
              <span className="wizard-tile-text">
                <span>{tile.label}</span>
                {tile.description && <small>{tile.description}</small>}
              </span>
              <span className="assistant-tile-check" aria-hidden>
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
    <div className="setup-copy">
      <span className="setup-copy-label">{label}</span>
      <code className="setup-copy-value">{value}</code>
      <button type="button" className="icon-button" aria-label={copyLabel ?? t(`${label} kopieren`, `Copy ${label}`)} title={t("Kopieren", "Copy")} onClick={() => void copyText(value, t("Kopiert.", "Copied."))}>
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
    <div className="setup-block">
      <div className="setup-block-head">
        <span>{label}</span>
        <button type="button" className="button compact" onClick={() => void copyText(copied ?? shown, t("Kopiert.", "Copied."))}>
          <Copy size={14} aria-hidden /> {copyLabel}
        </button>
      </div>
      <pre className="setup-block-text" tabIndex={0} aria-label={label}>
        {shown}
      </pre>
    </div>
  );
}

const NOTE_ICONS: Record<string, Icon> = { info: Info, ok: CheckCircle, warn: Warning, error: XCircle };
// A note in a tone (info, ok, warn, error); errors and warnings are read out.
export function SetupNote({ tone, title, children }: { tone: "info" | "ok" | "warn" | "error"; title?: string; children?: ReactNode }) {
  const Glyph = NOTE_ICONS[tone];
  return (
    <div className="setup-note" data-tone={tone} role={tone === "error" || tone === "warn" ? "alert" : "status"}>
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
    <dl className="setup-summary">
      {rows.map((row) => (
        <div key={row.label} data-state={row.state}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
