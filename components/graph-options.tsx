"use client";
// What the graph shows (#1956, components/page-graph.tsx): "Zeigen" with the
// spaces and databases to choose from, and the switches of its bar. On phones
// all of it is one bottom sheet.
import { useState } from "react";
import { FunnelSimple } from "@phosphor-icons/react";
import { childSpaces, rootSpaces } from "@/lib/subspace-tree";
import { ChipPopover } from "./chip-popover";
import { useT } from "./i18n";
import { Select } from "./select";
import { Modal, SHEET_MEDIA } from "./ui";
import { Button } from "./ui-kit";
import { useMedia } from "./use-media";

// Journal days: left out, one dot per journal and month, or each day.
export type DaysMode = "hide" | "month" | "show";
export type ChosenPlaces = { spaces: string[]; databases: string[] };
// The places the server offers: only what this person may see.
export type GraphPlaces = {
  spaces: { id: string; name: string; icon: string; parentId: string | null }[];
  databases: { id: string; title: string; icon: string; spaceId: string | null }[];
};
export type GraphSettings = { parents: boolean; orphans: boolean; days: DaysMode; relations: boolean; linked: boolean };
// As many as a request takes (lib/page-graph.ts GRAPH_MAX_PLACES).
const MAX_CHOSEN = 50;
// From this many on, a field finds a place by its name.
const SEARCH_FROM = 9;

const without = (list: string[], id: string) => list.filter((x) => x !== id);

export function GraphOptions({
  places,
  chosen,
  onChoose,
  settings,
  onChange,
}: {
  places: GraphPlaces | null;
  chosen: ChosenPlaces;
  onChoose: (next: ChosenPlaces) => void;
  settings: GraphSettings;
  onChange: (patch: Partial<GraphSettings>) => void;
}) {
  const t = useT();
  const phone = useMedia(SHEET_MEDIA);
  const [open, setOpen] = useState(false);
  const names = [
    ...(places?.spaces.filter((s) => chosen.spaces.includes(s.id)).map((s) => s.name) ?? []),
    ...(places?.databases.filter((d) => chosen.databases.includes(d.id)).map((d) => d.title) ?? []),
  ];
  const summary = !names.length ? t("Alles", "Everything") : names.length === 1 ? names[0] : t(`${names.length} ausgewählt`, `${names.length} selected`);
  const label = t(`Zeigen: ${summary}`, `Show: ${summary}`);
  const title = t("Zeigen", "Show");
  const list = <PlaceList places={places} chosen={chosen} onChoose={onChoose} active={names.length > 0} linked={settings.linked} onLinked={(linked) => onChange({ linked })} />;
  const switches = (
    <>
      <label className="graph-option">
        <input type="checkbox" checked={settings.relations} onChange={(e) => onChange({ relations: e.target.checked })} />
        {t("Relationen verbinden", "Connect relations")}
      </label>
      <label className="graph-option">
        <input type="checkbox" checked={settings.parents} onChange={(e) => onChange({ parents: e.target.checked })} />
        {t("Unterseiten verbinden", "Connect sub-pages")}
      </label>
      <label className="graph-option">
        <input type="checkbox" checked={settings.orphans} onChange={(e) => onChange({ orphans: e.target.checked })} />
        {t("Seiten ohne Verbindung", "Pages without connections")}
      </label>
      <label className="graph-option graph-days">
        {t("Journaltage", "Journal days")}
        <Select aria-label={t("Journaltage im Graph", "Journal days in the graph")} value={settings.days} onChange={(e) => onChange({ days: e.target.value as DaysMode })}>
          <option value="hide">{t("ausblenden", "hide")}</option>
          <option value="month">{t("je Monat ein Punkt", "one dot per month")}</option>
          <option value="show">{t("einzeln zeigen", "show each day")}</option>
        </Select>
      </label>
    </>
  );
  if (phone)
    return (
      <>
        <button type="button" className={`toolbar-chip graph-show${names.length ? " active" : ""}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
          <FunnelSimple size={14} aria-hidden />
          <span className="toolbar-chip-text">{label}</span>
        </button>
        <Modal open={open} title={title} className="graph-sheet" onClose={() => setOpen(false)}>
          <div className="graph-sheet-switches">{switches}</div>
          {list}
        </Modal>
      </>
    );
  return (
    <>
      <ChipPopover icon={<FunnelSimple size={14} aria-hidden />} label={label} active={names.length > 0} panelLabel={title} className="graph-show" open={open} onOpenChange={setOpen}>
        {list}
      </ChipPopover>
      {switches}
    </>
  );
}

function PlaceList({
  places,
  chosen,
  onChoose,
  active,
  linked,
  onLinked,
}: {
  places: GraphPlaces | null;
  chosen: ChosenPlaces;
  onChoose: (next: ChosenPlaces) => void;
  active: boolean;
  linked: boolean;
  onLinked: (on: boolean) => void;
}) {
  const t = useT();
  const [search, setSearch] = useState("");
  if (!places) return <p className="muted">{t("Wird geladen …", "Loading …")}</p>;
  const spaces = places.spaces.map((s) => ({ ...s, parent_id: s.parentId }));
  const needle = search.trim().toLocaleLowerCase();
  const matches = (name: string) => !needle || name.toLocaleLowerCase().includes(needle);
  // The spaces as in the sidebar; one in a chosen space is chosen with it.
  const tree: { id: string; name: string; depth: number; above: boolean }[] = [];
  const below = new Map<string, string[]>();
  const add = (list: typeof spaces, depth: number, above: boolean): string[] =>
    list.flatMap((s) => {
      tree.push({ id: s.id, name: s.name, depth, above });
      const inside = add(childSpaces(spaces, s.id), depth + 1, above || chosen.spaces.includes(s.id));
      below.set(s.id, inside);
      return [s.id, ...inside];
    });
  add(rootSpaces(spaces), 0, false);
  const spaceNames = new Map(spaces.map((s) => [s.id, s.name]));
  const databases = [...places.databases].sort((a, b) => a.title.localeCompare(b.title));
  const shownSpaces = tree.filter((s) => matches(s.name)),
    shownDatabases = databases.filter((d) => matches(d.title));
  const toggleSpace = (id: string, on: boolean) => {
    const inside = new Set(below.get(id));
    onChoose({ ...chosen, spaces: on ? [...chosen.spaces.filter((x) => !inside.has(x)), id] : without(chosen.spaces, id) });
  };
  const toggleDatabase = (id: string, on: boolean) => onChoose({ ...chosen, databases: on ? [...chosen.databases, id] : without(chosen.databases, id) });
  return (
    <div className="graph-places">
      {tree.length + databases.length >= SEARCH_FROM && (
        <input type="search" aria-label={t("Bereich oder Datenbank suchen", "Search for a space or database")} placeholder={t("Suchen …", "Search …")} value={search} onChange={(e) => setSearch(e.target.value)} />
      )}
      <label className="graph-option">
        <input type="checkbox" checked={linked && active} disabled={!active} onChange={(e) => onLinked(e.target.checked)} />
        {t("Direkt Verlinktes mitzeigen", "Include what is directly linked")}
      </label>
      {shownSpaces.length > 0 && (
        <div role="group" aria-label={t("Bereiche", "Spaces")}>
          <span className="graph-places-title" aria-hidden>{t("Bereiche", "Spaces")}</span>
          {shownSpaces.map((s) => (
            <label key={s.id} className="graph-option" data-depth={(!needle && Math.min(s.depth, 3)) || undefined}>
              <input
                type="checkbox"
                checked={s.above || chosen.spaces.includes(s.id)}
                disabled={s.above || (!chosen.spaces.includes(s.id) && chosen.spaces.length >= MAX_CHOSEN)}
                onChange={(e) => toggleSpace(s.id, e.target.checked)}
              />
              <span>{s.name}</span>
            </label>
          ))}
        </div>
      )}
      {shownDatabases.length > 0 && (
        <div role="group" aria-label={t("Datenbanken", "Databases")}>
          <span className="graph-places-title" aria-hidden>{t("Datenbanken", "Databases")}</span>
          {shownDatabases.map((d) => (
            <label key={d.id} className="graph-option">
              <input
                type="checkbox"
                checked={chosen.databases.includes(d.id)}
                disabled={!chosen.databases.includes(d.id) && chosen.databases.length >= MAX_CHOSEN}
                onChange={(e) => toggleDatabase(d.id, e.target.checked)}
              />
              <span>
                {d.title}
                {d.spaceId && <small> {spaceNames.get(d.spaceId)}</small>}
              </span>
            </label>
          ))}
        </div>
      )}
      {!shownSpaces.length && !shownDatabases.length && <p className="muted">{t("Nichts gefunden.", "Nothing found.")}</p>}
      <Button size="sm" disabled={!active} onClick={() => onChoose({ spaces: [], databases: [] })}>
        {t("Alles anzeigen", "Show everything")}
      </Button>
    </div>
  );
}
