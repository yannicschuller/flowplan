"use client";
// Building blocks for the settings and the administration
// (docs/settings-architecture.md): a card of rows with the label and its
// explanation on the left and the control on the right (stacked on phones),
// fixed control widths, a switch, a number with its unit, a usage bar,
// status badges, the inline saving state, a danger zone, an empty state and
// a table that becomes a list on phones. Panels use these instead of their
// own layout CSS.
import type { ReactNode } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import type { SettingsLevel } from "@/modules/settings-kit/settings-level";
import { LevelDot, LevelHidden, LevelScope, useLevelGate } from "./settings-level";
import { Switch } from "@/modules/ui/ui/form-primitives";
import { Select } from "@/modules/ui/ui/select";
import { useSettingsDialog } from "./settings-frame";

// A card: a titled group of setting rows. `id` makes it a target of the
// search and of addresses like #settings/account/passkeys. In Settings the
// card has a level (#294, modules/settings-kit/ui/settings-level.tsx): its own `level`,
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
  // The settings dialog shows no level marks (Notion-style flat sections).
  const dialog = useSettingsDialog();
  const marked = !!gate.level && !dialog;
  if (gate.hidden) return null;
  return (
    <section className={`setting-group${tone === "danger" ? " danger-zone" : ""}`} id={id} aria-labelledby={id ? `${id}-title` : undefined}>
      <header>
        <div className={marked ? "setting-group-title display-grid grid-cols-[auto_minmax(0,_1fr)] items-center gap-x-fixed-8" : undefined}>
          {marked && gate.level && <LevelDot level={gate.level} />}
          <h2 id={id ? `${id}-title` : undefined}>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {actions && <div className="setting-group-actions flex flex-wrap gap-fixed-8">{actions}</div>}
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
  icon,
}: {
  label: string;
  description?: ReactNode;
  children: ReactNode;
  id?: string;
  wide?: boolean;
  anchor?: string;
  level?: SettingsLevel;
  // A tile in front of the text (a connected app), 32px.
  icon?: ReactNode;
}) {
  const gate = useLevelGate(anchor, level);
  const marked = !useSettingsDialog();
  if (gate.hidden) return <LevelHidden />;
  const text = (
    <div className="setting-text display-grid min-w-[0]">
      {marked && gate.own && gate.level && <LevelDot level={gate.level} />}
      {id ? <label htmlFor={id}>{label}</label> : <span className="setting-label">{label}</span>}
      {description && <small>{description}</small>}
    </div>
  );
  return (
    <div className={`setting-row${wide ? " wide" : ""}`} id={anchor}>
      {icon ? (
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-hover text-secondary-text" aria-hidden>
            {icon}
          </span>
          {text}
        </div>
      ) : (
        text
      )}
      <div className="setting-control min-w-[0]">{children}</div>
    </div>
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

// A choice of a few values as a dropdown pill in a row's control (the dialog
// styles it quiet, app/settings-screen.css). `name` and `label`: as the radio
// group it replaces had them, for forms and screen readers.
export function PillSelect<Value extends string>({
  name,
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  name: string;
  label: string;
  value: Value;
  options: readonly (readonly [Value, string])[];
  onChange: (value: Value) => void;
  disabled?: boolean;
}) {
  return (
    <Select
      className="settings-pill"
      name={name}
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(event) => {
        const next = options.find(([candidate]) => candidate === event.target.value);
        if (next) onChange(next[0]);
      }}
    >
      {options.map(([option, text]) => (
        <option key={option} value={option}>
          {text}
        </option>
      ))}
    </Select>
  );
}
