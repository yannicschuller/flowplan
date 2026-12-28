"use client";
// What the chosen chart shows and how: every change is there at once, for
// everybody (ops.ts, "chart"), and can be undone one by one.
import { useMemo, useState, type ComponentProps } from "react";
import { Trash } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { Button } from "@/modules/ui/ui/ui-kit";
import { asKind, blockOf, guess, MOST_SERIES, seriesCount, seriesOf, type Block, type Grouping } from "./chart-form";
import { Cells } from "./chart-data";
import { useCharts, useChosen } from "./chart-layer";
import { foreignText, kindName } from "./chart-names";
import { isRound, LEGENDS } from "./chart-xml";
import { COLORS, plain } from "./charts";
import type { Kind, Source, Spec } from "./op";
import { areasOf, chosenOf, Field, Panel, shortName, Tick } from "./panel";
import { quoted } from "./refs";
import { ColourButton } from "./toolbar";
import type { SheetView } from "./view";

const KINDS: Kind[] = ["column", "bar", "line", "area", "pie", "doughnut", "scatter"];
const GROUPINGS: Grouping[] = ["", "stacked", "percent"];
// Colours one by one only for as many as somebody would choose.
const PICKED = 12;

// A text that counts once it is written, not with every letter.
function Text({ value, onDone, ...rest }: { value: string; onDone: (text: string) => void } & Omit<ComponentProps<"input">, "value">) {
  const [draft, setDraft] = useState<{ of: string; text: string } | null>(null);
  // Somebody else changed it meanwhile: theirs.
  const text = draft?.of === value ? draft.text : value;
  const done = () => {
    setDraft(null);
    if (text !== value) onDone(text);
  };
  return <input type="text" {...rest} value={text} onChange={(event) => setDraft({ of: value, text: event.target.value })} onBlur={done} onKeyDown={(event) => event.key === "Enter" && (event.preventDefault(), done())} />;
}

export function ChartPanel({ view, close }: { view: SheetView; close: () => void }) {
  const t = useT(),
    { charts, version } = useCharts(view),
    chosen = useChosen(view);
  // It stays with its chart while cells are chosen for it.
  const [of, setOf] = useState({ s: view.sheet, id: chosen });
  if (chosen && (chosen !== of.id || view.sheet !== of.s)) setOf({ s: view.sheet, id: chosen });
  const chart = view.sheet === of.s ? charts.find((one) => one.id === of.id) : undefined;
  const title = t("Diagramm", "Chart");
  if (!chart)
    return (
      <Panel title={title} close={close}>
        <p className="sheet-panel-text">{t("Wähle ein Diagramm in diesem Blatt, um es zu bearbeiten.", "Choose a chart in this sheet to edit it.")}</p>
      </Panel>
    );
  const remove = () => {
    view.run([{ k: "chart", s: of.s, id: chart.id, gone: true }]);
    view.pick(null);
    close();
  };
  return (
    <Panel
      title={title}
      close={close}
      foot={
        <>
          <Button variant="ghost" icon={<Trash />} onClick={remove}>
            {t("Löschen", "Delete")}
          </Button>
          <Button variant="primary" onClick={close}>
            {t("Fertig", "Done")}
          </Button>
        </>
      }
    >
      {chart.spec.kind === "other" ? <p className="sheet-panel-text">{foreignText(chart.spec, t)}</p> : <Form key={`${of.s}:${chart.id}`} view={view} version={version} spec={chart.spec} kind={chart.spec.kind} set={(spec) => view.run([{ k: "chart", s: of.s, id: chart.id, spec: plain(spec) }])} />}
    </Panel>
  );
}

function Form({ view, version, spec, kind, set }: { view: SheetView; version: string; spec: Spec; kind: Kind; set: (spec: Spec) => void }) {
  // The compiler would keep what is read from the workbook: it is always the same object.
  "use no memo";
  const t = useT(),
    round = isRound(kind),
    group: Grouping = spec.group ?? "";
  const { words, names, pieces, block } = useMemo(() => {
    const cells = new Cells(view.book, false),
      names = spec.series.slice(0, PICKED).map((one) => cells.text(one.name)),
      all = isRound(spec.kind) ? cells.chart({ ...spec, series: spec.series.slice(0, 1) }).series[0] : undefined;
    const words = (one: Source | undefined) => (one ? cells.text(one) || (one.f === undefined && one.text === undefined && spec.series.length === 1 ? names[0] : "") : "");
    return { version, words: { title: words(spec.title), x: words(spec.x?.title), y: words(spec.y?.title) }, names, pieces: all ? all.val.texts.slice(0, PICKED).map((_, i) => all.cat?.texts[i] || String(i + 1)) : [], block: blockOf(view, spec) };
  }, [view, version, spec]);
  const [wrong, setWrong] = useState("");
  const rangeText = block ? `${block.s === view.sheet ? "" : `${quoted(view.book.name(block.s))}!`}${shortName(block.a)}` : "";
  const fill = (next: Block) => {
    if (seriesCount(next) < 1 || next.a[2] - next.a[0] < (next.heading ? 1 : 0) || next.a[3] - next.a[1] < (next.names ? 1 : 0)) return setWrong(t("In diesem Bereich bleiben keine Werte übrig.", "There are no values left in this range."));
    if (seriesCount(next) > MOST_SERIES) return setWrong(t(`Das wären mehr als ${MOST_SERIES} Datenreihen.`, `That would be more than ${MOST_SERIES} series.`));
    setWrong("");
    set({ ...spec, unnamed: undefined, series: seriesOf(view, next, kind, spec.series) });
  };
  const ranged = (typed: string) => {
    const m = /^(?:(?:'((?:[^']|'')+)'|([^'!]+))!)?(.+)$/.exec(typed.trim()),
      called = (m?.[1]?.replace(/''/g, "'") ?? m?.[2])?.toLowerCase(),
      s = called === undefined ? (block?.s ?? view.sheet) : view.book.sheets().find((one) => one.name.toLowerCase() === called)?.id,
      areas = m && areasOf(m[3]);
    if (!s || areas?.length !== 1) return setWrong(t("Das ist kein Bereich, z. B. A1:C10.", "This is not a range, e.g. A1:C10."));
    const [rows, columns] = view.book.size(s),
      [r1, c1, r2, c2] = areas[0];
    fill({ heading: true, names: c2 > c1, by: "columns", ...block, s, a: [r1, c1, Math.max(r1, Math.min(r2, Math.max(rows, r1))), Math.max(c1, Math.min(c2, Math.max(columns, c1)))] });
  };
  const chosen = () => {
    const found = guess(view);
    if (!found) return setWrong(t("In der Auswahl stehen keine Zahlen.", "There are no numbers in the selection."));
    fill(found.block);
  };
  const labelled = spec.labels ?? spec.series[0]?.labels;
  const axis = (key: "x" | "y", text: string) => set({ ...spec, [key]: { ...spec[key], title: text.trim() ? { text } : undefined } });
  const colours = round ? pieces.map((name, i) => ({ name, value: spec.series[0]?.points?.[i] ?? COLORS[i % COLORS.length] })) : names.map((name, i) => ({ name: name || t(`Reihe ${i + 1}`, `Series ${i + 1}`), value: spec.series[i].color ?? COLORS[i % COLORS.length] }));
  const paint = (i: number, colour: string) => {
    const value = colour || COLORS[i % COLORS.length];
    // Rings have the same colours for the same piece.
    set({ ...spec, series: spec.series.map((one, n) => (round ? { ...one, points: { ...one.points, [i]: value } } : n === i ? { ...one, color: value } : one)) });
  };
  return (
    <form className="sheet-form" onSubmit={(event) => event.preventDefault()}>
      <Field label={t("Art", "Kind")}>
        <Select value={kind} onChange={(event) => set(asKind(spec, chosenOf(KINDS, event.target.value, kind), group))}>
          {KINDS.map((one) => (
            <option key={one} value={one}>
              {kindName({ kind: one }, t)}
            </option>
          ))}
        </Select>
      </Field>
      {!round && kind !== "scatter" && (spec.series.length > 1 || group) && (
        <Field label={t("Datenreihen", "Data series")}>
          <Select value={group} onChange={(event) => set(asKind(spec, kind, chosenOf(GROUPINGS, event.target.value, group)))}>
            <option value="">{kind === "column" || kind === "bar" ? t("Nebeneinander", "Side by side") : t("Einzeln", "Separate")}</option>
            <option value="stacked">{t("Gestapelt", "Stacked")}</option>
            <option value="percent">{t("Gestapelt auf 100 %", "Stacked to 100%")}</option>
          </Select>
        </Field>
      )}
      {!spec.pivot && (
        <>
          <Field label={t("Zellbereich", "Cell range")} wrong={wrong} hint={block ? undefined : t("Die Werte stehen an mehreren Stellen. Ein Bereich hier ersetzt sie.", "The values are in several places. A range here replaces them.")}>
            <Text value={rangeText} spellCheck={false} autoCapitalize="characters" onDone={ranged} />
          </Field>
          <Button size="sm" onClick={chosen}>
            {t("Markierte Zellen verwenden", "Use the selected cells")}
          </Button>
          {block && (
            <>
              <Field label={t("Eine Datenreihe ist", "One series is")}>
                <Select value={block.by} onChange={(event) => fill({ ...block, by: event.target.value === "rows" ? "rows" : "columns" })}>
                  <option value="columns">{t("Eine Spalte", "A column")}</option>
                  <option value="rows">{t("Eine Zeile", "A row")}</option>
                </Select>
              </Field>
              <Tick checked={block.heading} onChange={(heading) => fill({ ...block, heading })}>
                {t("Die erste Zeile ist eine Überschrift", "The first row is a heading")}
              </Tick>
              <Tick checked={block.names} onChange={(names) => fill({ ...block, names })}>
                {t("Die erste Spalte enthält Namen", "The first column holds names")}
              </Tick>
            </>
          )}
        </>
      )}
      <Field label={t("Titel", "Title")}>
        <Text value={words.title} onDone={(text) => set({ ...spec, title: text.trim() ? { text } : undefined })} />
      </Field>
      <Field label={t("Legende", "Legend")}>
        <Select value={spec.legend ?? ""} onChange={(event) => set({ ...spec, legend: LEGENDS.find((one) => one === event.target.value) })}>
          <option value="">{t("Keine", "None")}</option>
          <option value="b">{t("Unten", "Bottom")}</option>
          <option value="r">{t("Rechts", "Right")}</option>
          <option value="t">{t("Oben", "Top")}</option>
          <option value="l">{t("Links", "Left")}</option>
          {spec.legend === "tr" && <option value="tr">{t("Oben rechts", "Top right")}</option>}
        </Select>
      </Field>
      {!round && (
        <>
          <Field label={kind === "bar" ? t("Titel der senkrechten Achse", "Title of the vertical axis") : t("Titel der waagerechten Achse", "Title of the horizontal axis")}>
            <Text value={words.x} onDone={(text) => axis("x", text)} />
          </Field>
          <Field label={kind === "bar" ? t("Titel der waagerechten Achse", "Title of the horizontal axis") : t("Titel der senkrechten Achse", "Title of the vertical axis")}>
            <Text value={words.y} onDone={(text) => axis("y", text)} />
          </Field>
        </>
      )}
      <Tick checked={!!labelled} onChange={(on) => set({ ...spec, labels: on ? (round ? { percent: true } : { value: true }) : undefined, series: spec.series.map((one) => ({ ...one, labels: undefined })) })}>
        {round ? t("Anteile anzeigen", "Show shares") : t("Werte anzeigen", "Show values")}
      </Tick>
      {colours.length > 0 && (
        <fieldset className="sheet-look">
          <legend>{t("Farben", "Colours")}</legend>
          <div className="sheet-chart-colours">
            {colours.map(({ name, value }, i) => (
              <ColourButton key={i} label={name} value={value === "none" ? "" : value.slice(0, 7)} empty={t("Standardfarbe", "Default colour")} pick={(colour) => paint(i, colour)} />
            ))}
          </div>
        </fieldset>
      )}
    </form>
  );
}
