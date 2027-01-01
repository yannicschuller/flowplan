"use client";
// "Journal einrichten → Übersicht" (#2015): which parts the journal's own
// page shows and what each day shows in its list. Every switch saves at once.
import { useT } from "./i18n";
import { SettingsBlock, SettingsGroup, SettingsSection, SettingsToggle } from "./settings-dialog";
import type { Tracker } from "./journal-parts";
import { MAX_LIST_PROPERTIES, shows, type ListPart, type OverviewOptions, type OverviewPart } from "@/lib/journal-overview";
import type { PagePropertyDef } from "@/lib/page-properties";

export function JournalOverviewPanel({
  options,
  trackers,
  properties,
  busy,
  onChange,
}: {
  options: OverviewOptions;
  trackers: Tracker[];
  // The page properties of the journal's space.
  properties: PagePropertyDef[];
  busy: boolean;
  onChange: (change: OverviewOptions) => void;
}) {
  const t = useT();
  const parts: [OverviewPart, string, string][] = [
    ["showStreak", t("Serie", "Streak"), t("Tage in Folge und die längste Serie", "Days in a row and the longest streak")],
    ["showCounts", t("Einträge und Wörter", "Entries and words"), t("Wie viel im Journal steht", "How much the journal holds")],
    ["showHeatmap", t("Heatmap", "Heatmap"), t("Deine Tage als Kästchen, ab dem ersten Eintrag", "Your days as squares, from the first entry on")],
    ["showMemories", t("An diesem Tag", "On this day"), t("Einträge von früher, etwa von vor einem Jahr", "Earlier entries, such as from a year ago")],
    ["showTrends", t("Letzte 30 Tage", "Last 30 days"), t("Der Verlauf jedes Trackers", "The course of every tracker")],
  ];
  const list: [ListPart, string][] = [
    ["listExcerpt", t("Auszug", "Excerpt")],
    ["listPlace", t("Ort", "Place")],
    ["listMood", t("Stimmung", "Mood")],
    ["listPhoto", t("Foto", "Photo")],
  ];
  // The first mood tracker has its own switch.
  const mood = trackers.find((tracker) => tracker.kind === "mood");
  const others = trackers.filter((tracker) => tracker !== mood);
  const chosenTrackers = (options.listTrackers ?? []).filter((id) => others.some((tracker) => tracker.id === id));
  const chosen = (options.listProperties ?? []).filter((id) => properties.some((p) => p.id === id));
  // In the order of the list, not of the clicks.
  const toggled = (all: { id: string }[], ids: string[], id: string, on: boolean) => all.map((x) => x.id).filter((x) => (x === id ? on : ids.includes(x)));
  const choice = (id: string, name: string, kind: string, on: boolean, change: (on: boolean) => void, full = false) => (
    <li key={id}>
      <label className="js-source">
        <input type="checkbox" checked={on} disabled={busy || (full && !on)} onChange={(e) => change(e.target.checked)} />
        <span>
          <strong>{name}</strong>
          <small className="muted">{kind}</small>
        </span>
      </label>
    </li>
  );
  return (
    <SettingsSection title={t("Übersicht", "Overview")} hint={t("Was die Seite des Journals zeigt. „Heute“ und die Tage stehen immer da.", "What the journal's page shows. “Today” and the days are always there.")}>
      <SettingsGroup labelled title={t("Über den Tagen", "Above the days")}>
        {parts.map(([part, label, hint]) => (
          <SettingsToggle key={part} role="switch" label={label} hint={hint} checked={shows(options, part)} onChange={(on) => onChange({ [part]: on })} />
        ))}
      </SettingsGroup>
      <SettingsGroup labelled title={t("Jeder Tag in der Liste", "Each day in the list")}>
        {list.map(([part, label]) => (
          <SettingsToggle key={part} role="switch" label={label} checked={shows(options, part)} onChange={(on) => onChange({ [part]: on })} />
        ))}
      </SettingsGroup>
      <SettingsGroup labelled title={t("Dazu in der Liste", "Also in the list")}>
        <SettingsBlock>
          {others.length || properties.length ? (
            <ul className="js-sources-list js-list-properties">
              {others.map((tracker) => choice(`t:${tracker.id}`, tracker.name, t("Tracker", "Tracker"), chosenTrackers.includes(tracker.id), (on) => onChange({ listTrackers: toggled(others, chosenTrackers, tracker.id, on) })))}
              {properties.map((p) =>
                choice(p.id, p.name, t("Eigenschaft", "Property"), chosen.includes(p.id), (on) => onChange({ listProperties: toggled(properties, chosen, p.id, on) }), chosen.length >= MAX_LIST_PROPERTIES),
              )}
            </ul>
          ) : (
            <small className="muted">
              {t("Weitere Tracker und die Eigenschaften, die du einem Tag gibst, kannst du hier auswählen.", "You can choose further trackers and the properties you give a day here.")}
            </small>
          )}
        </SettingsBlock>
      </SettingsGroup>
    </SettingsSection>
  );
}
