"use client";
// The conditional formats of a sheet: all of them in the order they count,
// and the form to make or change one. Each change is a record (ops.ts).
import { useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ArrowUp, Plus, TextB, TextItalic, TextStrikethrough, Trash } from "@phosphor-icons/react";
import type { CfRuleInput, Color, Dxf, PeriodType } from "@ironcalc/wasm";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { Button, IconButton } from "@/modules/ui/ui/ui-kit";
import { holds, newId } from "./own";
import type { Rule } from "./op";
import { chosenOf, CONTROL, Field, FORM, Group, Note, Panel, Row, shortNames, showWrong, Tick, useAreas, useTerms } from "./panel";
import { BARS, draftOf, fresh, LOOKS, ruleOfDraft, scaled, SCALES, TEXTS, VALUES, type Draft, type Kind, type Limit } from "./rule-form";
import { ICONS } from "./rules";
import type { Terms } from "./terms";
import { ColourButton } from "./menu";
import type { SheetView } from "./view";

type T = ReturnType<typeof useT>;
const DATES = ["Today", "Yesterday", "Tomorrow", "Last7Days", "ThisWeek", "LastWeek", "NextWeek", "ThisMonth", "LastMonth", "NextMonth"] as const;
const dates = (t: T) =>
  new Map<PeriodType, string>([
    ["Today", t("heute", "today")],
    ["Yesterday", t("gestern", "yesterday")],
    ["Tomorrow", t("morgen", "tomorrow")],
    ["Last7Days", t("in den letzten 7 Tagen", "in the last 7 days")],
    ["ThisWeek", t("diese Woche", "this week")],
    ["LastWeek", t("letzte Woche", "last week")],
    ["NextWeek", t("nächste Woche", "next week")],
    ["ThisMonth", t("diesen Monat", "this month")],
    ["LastMonth", t("letzten Monat", "last month")],
    ["NextMonth", t("nächsten Monat", "next month")],
  ]);
const LIMITS: Limit["by"][] = ["edge", "number", "percent", "percentile", "formula"];
const groups = (t: T): [string, [Kind, string][]][] => [
  [
    t("Wert der Zelle", "Cell value"),
    [
      ["gt", t("größer als", "greater than")],
      ["ge", t("größer oder gleich", "greater than or equal to")],
      ["lt", t("kleiner als", "less than")],
      ["le", t("kleiner oder gleich", "less than or equal to")],
      ["between", t("zwischen", "between")],
      ["outside", t("nicht zwischen", "not between")],
      ["eq", t("gleich", "equal to")],
      ["ne", t("ungleich", "not equal to")],
    ],
  ],
  [
    t("Text und Datum", "Text and date"),
    [
      ["contains", t("Text enthält", "text contains")],
      ["lacks", t("Text enthält nicht", "text does not contain")],
      ["begins", t("Text beginnt mit", "text begins with")],
      ["ends", t("Text endet mit", "text ends with")],
      ["date", t("Datum ist", "date is")],
    ],
  ],
  [
    t("Im Vergleich", "Compared with the others"),
    [
      ["duplicates", t("doppelte Werte", "duplicate values")],
      ["unique", t("einmalige Werte", "unique values")],
      ["top", t("oberste Werte", "top values")],
      ["bottom", t("unterste Werte", "bottom values")],
      ["above", t("über dem Durchschnitt", "above average")],
      ["below", t("unter dem Durchschnitt", "below average")],
    ],
  ],
  [
    t("Leere Zellen und Fehler", "Blanks and errors"),
    [
      ["blank", t("leere Zellen", "blank cells")],
      ["filled", t("nicht leere Zellen", "cells that are not blank")],
      ["errors", t("Zellen mit Fehlern", "cells with errors")],
      ["fine", t("Zellen ohne Fehler", "cells without errors")],
    ],
  ],
  [
    t("Alle Zellen nach ihrem Wert", "All cells by their value"),
    [
      ["scale", t("Farbskala", "colour scale")],
      ["bar", t("Datenbalken", "data bars")],
      ["icons", t("Symbole", "icons")],
    ],
  ],
  [t("Eigene Formel", "Custom formula"), [["formula", t("Formel ist wahr", "formula is true")]]],
];
// What a set of icons is called for people who hear the buttons.
const iconsName = (name: string, t: T) =>
  ({
    "3TrafficLights1": t("3 Ampelfarben", "3 traffic light colours"),
    "3Arrows": t("3 Pfeile", "3 arrows"),
    "3Signs": t("3 Schilder", "3 signs"),
    "3Symbols": t("Häkchen, Ausrufezeichen und Kreuz", "Tick, exclamation mark and cross"),
    "3Flags": t("3 Flaggen", "3 flags"),
    "4Arrows": t("4 Pfeile", "4 arrows"),
    "5Arrows": t("5 Pfeile", "5 arrows"),
  })[name] ?? t(`${ICONS[name].length} Symbole`, `${ICONS[name].length} icons`);
const upper = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);
function describe(draft: Draft, t: T): string {
  const name = upper(
    groups(t)
      .flatMap(([, list]) => list)
      .find(([kind]) => kind === draft.kind)?.[1] ?? "",
  );
  if (draft.kind === "between" || draft.kind === "outside") return t(`${name} ${draft.a} und ${draft.b}`, `${name} ${draft.a} and ${draft.b}||condition`);
  if (VALUES.has(draft.kind)) return `${name} ${draft.a}`;
  if (TEXTS.has(draft.kind)) return `${name}: ${draft.a}`;
  if (draft.kind === "date") return `${name} ${dates(t).get(draft.period) ?? ""}`;
  if (draft.kind === "formula") return draft.a;
  if (draft.kind === "top" || draft.kind === "bottom") return `${name}: ${draft.rank}${draft.percent ? " %" : ""}`;
  return name;
}

// ---- What it looks like ----

const PAPER = { color: "#000000", fill: "#FFFFFF" };
const dressed = (look: Dxf, hex: (color: Color) => string) => (el: HTMLElement | null) => {
  if (!el) return;
  el.style.color = hex(look.font?.color) || PAPER.color;
  el.style.backgroundColor = hex(look.fill?.color) || PAPER.fill;
  el.style.fontWeight = look.font?.b ? "700" : "";
  el.style.fontStyle = look.font?.i ? "italic" : "";
  el.style.textDecoration = [look.font?.u && "underline", look.font?.strike && "line-through"].filter(Boolean).join(" ");
};
const graded = (colors: string[]) => (el: HTMLElement | null) => {
  if (el) el.style.backgroundImage = `linear-gradient(to right, ${colors.join(", ")})`;
};
const barred = (color: string) => (el: HTMLElement | null) => {
  if (el) el.style.backgroundImage = `linear-gradient(to right, ${color} 65%, ${PAPER.fill} 65%)`;
};
const isHex = (color: Color): color is string => typeof color === "string";
const SIGNS = new Map([
  ["ArrowUp", "M8 2l5 6h-3v6H6V8H3z"],
  ["ArrowDown", "M8 14l5-6h-3V2H6v6H3z"],
  ["ArrowRight", "M14 8L8 3v3H2v4h6v3z"],
  ["ArrowAngleUp", "M13 3v8l-2.5-2.5L5 14l-3-3 5.500-5.500L5 3z"],
  ["ArrowAngleDown", "M13 13V5l-2.500 2.500L5 2 2 5l5.500 5.500L5 13z"],
  ["Circle", "M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2z"],
  ["Rhombus", "M8 1l7 7-7 7-7-7z"],
  ["TriangleUpFilled", "M8 2l7 12H1z"],
  ["Flag", "M3 1v14h2v-5h9l-3-4 3-4H3z"],
  ["Check", "M2 8l2-2 3 3 6-6 2 2-8 8z"],
  ["Cross", "M3 5l2-2 3 3 3-3 2 2-3 3 3 3-2 2-3-3-3 3-2-2 3-3z"],
  ["Exclamation", "M6 1h4l-.8 9H6.800zM6.500 12h3v3h-3z"],
]);
// `small`: as wide as the other samples, so the texts beside them start in one column.
function Signs({ name, reversed, small }: { name: string; reversed: boolean; small?: boolean }) {
  const list = reversed ? [...ICONS[name]].reverse() : ICONS[name];
  return (
    <span className={`inline-flex justify-center ${small ? "w-11 flex-none *:h-3.5 *:w-3.5 *:min-w-0 *:shrink" : "*:size-3.5"}`} aria-hidden>
      {list.map(([icon, color], n) => (
        <svg key={n} viewBox="0 0 16 16" fill={isHex(color) ? color : undefined}>
          <path d={SIGNS.get(icon)} />
        </svg>
      ))}
    </span>
  );
}
function Sample({ draft, hex, children }: { draft: Draft; hex: (color: Color) => string; children?: ReactNode }) {
  if (draft.kind === "icons") return <Signs name={draft.icons} reversed={draft.reversed} small />;
  const look = draft.kind === "scale" ? graded(draft.points.map((p) => p.color)) : draft.kind === "bar" ? barred(draft.bar) : dressed(draft.look, hex);
  return (
    <span className={`display-grid place-items-center rounded-(--radius-xs) inset-ring inset-ring-foreground/14 ${children ? "h-(--control-md) flex-1 text-md" : "h-6 w-11 flex-none text-sm"}`} ref={look} aria-hidden>
      {draft.kind === "scale" || draft.kind === "bar" ? "" : (children ?? "123")}
    </span>
  );
}

// ---- The panel ----

const CHOICES = "display-grid grid-cols-3 gap-2",
  CHOICE = "h-(--control-md) rounded-(--radius-sm) text-md inset-ring inset-ring-foreground/14 aria-pressed:ring-2 aria-pressed:ring-primary aria-pressed:ring-offset-1 aria-pressed:ring-offset-background tasks-field-touch:h-11";

export function RulesPanel({ view, close }: { view: SheetView; close: () => void }) {
  // The compiler would keep what is read from the workbook: it is always the same object.
  "use no memo";
  const t = useT();
  useSyncExternalStore(view.subscribe, view.snapshot, view.snapshot);
  const terms = useTerms(view);
  // One of the list, or a new one.
  const [open, setOpen] = useState<Rule | "new" | null>(null);
  const s = view.sheet,
    rules = view.book.info.rules?.[s] ?? [],
    { r, c } = view.selection();
  const hex = (color: Color) => (color ? view.live.resolveColor(color) : "");
  const draft = (rule: CfRuleInput) => draftOf(rule, (formula) => terms.typed(formula), hex);
  if (open) return <Form key={open === "new" ? "new" : open.id} view={view} rule={open === "new" ? null : open} start={open === "new" ? fresh() : draft(open.rule)} terms={terms} hex={hex} back={() => setOpen(null)} close={close} />;
  return (
    <Panel
      title={t("Bedingte Formatierung", "Conditional formatting")}
      close={close}
      foot={
        <Button variant="primary" icon={<Plus />} onClick={() => setOpen("new")}>
          {t("Neue Regel", "New rule")}
        </Button>
      }
    >
      {rules.length ? (
        <>
          <Note>{t("Alle Regeln dieses Blatts. Passen mehrere auf eine Zelle, zählt die obere.", "All rules of this sheet. Where several match a cell, the upper one counts.")}</Note>
          <ul className="-mx-2 my-0 display-grid gap-0.5 p-0 [list-style:none]">
            {rules.map((rule, at) => {
              const one = draft(rule.rule),
                name = describe(one, t);
              return (
                <li key={rule.id} className="flex items-center rounded-control data-here:bg-blue-light" data-here={holds(rule.areas, r, c) || undefined}>
                  <button type="button" className="min-w-0 flex-1 justify-start gap-3 p-2 text-start" onClick={() => setOpen(rule)}>
                    <Sample draft={one} hex={hex} />
                    <span className="display-grid min-w-0">
                      <b className="truncate font-medium">{name}</b>
                      <small className="truncate text-secondary-text">{shortNames(rule.areas)}</small>
                    </span>
                  </button>
                  {at > 0 && <IconButton size="sm" className="tasks-field-touch:size-11" icon={<ArrowUp />} label={t(`Weiter nach oben: ${name}`, `Move up: ${name}`)} onClick={() => view.run([{ k: "rule", s, id: rule.id, rule: bodyOf(rule), at: at - 1 }])} />}
                  <IconButton size="sm" className="tasks-field-touch:size-11" icon={<Trash />} label={t(`Regel löschen: ${name}`, `Delete rule: ${name}`)} onClick={() => view.run([{ k: "rule", s, id: rule.id, rule: null }])} />
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <Note>{t("Regeln färben Zellen nach ihrem Inhalt, z. B. alles über 100 grün. In diesem Blatt gibt es noch keine.", "Rules colour cells by what is in them, e.g. everything above 100 green. This sheet has none yet.")}</Note>
      )}
    </Panel>
  );
}
const bodyOf = ({ areas, rule, src }: Rule) => ({ areas, rule, ...(src !== undefined && { src }) });

function Form({ view, rule, start, terms, hex, back, close }: { view: SheetView; rule: Rule | null; start: Draft; terms: Terms; hex: (color: Color) => string; back: () => void; close: () => void }) {
  const t = useT();
  const range = useAreas(view, rule?.areas);
  // Another sheet is chosen while it is open: the rule belongs to this one.
  const [s] = useState(view.sheet);
  const [draft, setDraft] = useState(start),
    [tried, setTried] = useState(false),
    form = useRef<HTMLFormElement>(null);
  const set = (change: Partial<Draft>) => setDraft((now) => ({ ...now, ...change }));
  const { kind } = draft,
    shows = !["scale", "bar", "icons"].includes(kind),
    value = VALUES.has(kind);
  const save = () => {
    setTried(true);
    showWrong(form.current);
    const made = range.areas && ruleOfDraft(draft, (typed) => terms.english(typed));
    if (!made || view.book.index(s) < 0) return;
    const still = view.book.info.rules?.[s]?.find((one) => one.id === rule?.id);
    const same = still && JSON.stringify(still.rule) === JSON.stringify(made);
    view.run([{ k: "rule", s, id: rule?.id ?? newId(), rule: { areas: range.areas!, rule: made, ...(same && still.src !== undefined && { src: still.src }) } }]);
    back();
  };
  const wrong = (typed: string) => tried && (!typed.trim() ? t("Hier fehlt noch ein Wert.", "A value is missing here.") : TEXTS.has(kind) || terms.english(kind === "formula" ? typed.trim().replace(/^(?!=)/, "=") : typed) !== null ? false : t("Diese Formel stimmt nicht.", "This formula is not right."));
  const bad = tried && (!range.areas || !ruleOfDraft(draft, (typed) => terms.english(typed)));
  const color = (label: string, value: string, empty: string, pick: (color: string) => void) => <ColourButton label={label} value={value} empty={empty} pick={pick} />;
  const { look } = draft;
  const letters = (change: Dxf["font"]) => set({ look: { ...look, font: { ...look.font, ...change } } });
  const limits: [Limit["by"], string][] = [
    ["number", t("Zahl", "Number")],
    ["percent", t("Prozent", "Percent")],
    ["percentile", t("Quantil", "Percentile")],
    ["formula", t("Formel", "Formula")],
  ];
  return (
    <Panel
      title={rule ? t("Regel bearbeiten", "Edit rule") : t("Neue Regel", "New rule")}
      back={back}
      close={close}
      foot={
        <>
          <Button onClick={back}>{t("Abbrechen", "Cancel")}</Button>
          <Button variant="primary" onClick={save}>
            {t("Regel speichern", "Save rule")}
          </Button>
        </>
      }
    >
      <form
        className={FORM}
        ref={form}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <Field label={t("Zellbereich", "Cell range")} hint={rule ? undefined : t("Wähle die Zellen in der Tabelle aus.", "Select the cells in the sheet.")} wrong={tried && !range.areas && t("Das ist kein Bereich, z. B. B2:B20.", "This is not a range, e.g. B2:B20.")}>
          <input type="text" value={range.text} spellCheck={false} autoCapitalize="characters" onChange={(event) => range.setText(event.target.value)} />
        </Field>
        <Field label={t("Regel", "Rule")}>
          <Select value={kind} onChange={(event) => set({ kind: chosenOf(groups(t).flatMap(([, list]) => list.map(([one]) => one)), event.target.value, kind) })}>
            {groups(t).map(([name, list]) => (
              <optgroup key={name} label={name}>
                {list.map(([one, label]) => (
                  <option key={one} value={one}>
                    {upper(label)}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </Field>
        {(value || TEXTS.has(kind)) && (
          <Field label={TEXTS.has(kind) ? t("Text", "Text") : kind === "between" || kind === "outside" ? t("Von", "From") : t("Wert", "Value")} hint={value ? t("Zahl, Text, Datum oder Formel, z. B. =$D$1", "Number, text, date or formula, e.g. =$D$1") : undefined} wrong={wrong(draft.a)}>
            <input type="text" value={draft.a} spellCheck={false} onChange={(event) => set({ a: event.target.value })} />
          </Field>
        )}
        {(kind === "between" || kind === "outside") && (
          <Field label={t("Und", "And")} wrong={wrong(draft.b)}>
            <input type="text" value={draft.b} spellCheck={false} onChange={(event) => set({ b: event.target.value })} />
          </Field>
        )}
        {kind === "formula" && (
          <Field label={t("Formel", "Formula")} hint={t("Aus Sicht der ersten Zelle des Bereichs, z. B. =$B2>100", "Seen from the first cell of the range, e.g. =$B2>100")} wrong={wrong(draft.a)}>
            <input type="text" value={draft.a} placeholder="=" spellCheck={false} onChange={(event) => set({ a: event.target.value })} />
          </Field>
        )}
        {kind === "date" && (
          <Field label={t("Zeitraum", "Period")}>
            <Select value={draft.period} onChange={(event) => set({ period: chosenOf(DATES, event.target.value, draft.period) })}>
              {DATES.map((one) => (
                <option key={one} value={one}>
                  {upper(dates(t).get(one) ?? "")}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {(kind === "top" || kind === "bottom") && (
          <>
            <Field label={t("Wie viele", "How many")} wrong={bad && t("Eine ganze Zahl ab 1.", "A whole number from 1.")}>
              <input type="text" inputMode="numeric" value={draft.rank} onChange={(event) => set({ rank: event.target.value.trim() })} />
            </Field>
            <Tick checked={draft.percent} onChange={(percent) => set({ percent })}>
              {t("Prozent aller Werte", "Percent of all values")}
            </Tick>
          </>
        )}
        {kind === "scale" && (
          <>
            <div className={CHOICES} role="group" aria-label={t("Farbskala", "Colour scale")}>
              {SCALES.map((colors, n) => (
                <button key={n} type="button" className={CHOICE} aria-label={t(`Farbskala ${n + 1}`, `Colour scale ${n + 1}`)} aria-pressed={colors.join() === draft.points.map((p) => p.color).join()} ref={graded(colors)} onClick={() => set({ points: scaled(colors, draft.points) })} />
              ))}
            </div>
            {draft.points.map((point, n) => {
              const last = n === draft.points.length - 1,
                name = !n ? t("Kleinster Wert", "Lowest value") : last ? t("Größter Wert", "Highest value") : t("Mittelpunkt", "Midpoint");
              const change = (next: Partial<Draft["points"][number]>) => set({ points: draft.points.map((one, i) => (i === n ? { ...one, ...next } : one)) });
              return (
                <Row key={n} label={name}>
                  <Select className={`flex-1 ${CONTROL}`} aria-label={name} value={point.limit.by} onChange={(event) => change({ limit: { by: chosenOf(LIMITS, event.target.value, point.limit.by), value: event.target.value === "edge" ? "" : point.limit.value || "50" } })}>
                    {(!n || last) && <option value="edge">{name}</option>}
                    {limits.map(([by, label]) => (
                      <option key={by} value={by}>
                        {label}
                      </option>
                    ))}
                  </Select>
                  {point.limit.by !== "edge" && <input type="text" className={`w-16 ${CONTROL}`} aria-label={t(`${name}: Wert`, `${name}: value`)} value={point.limit.value} onChange={(event) => change({ limit: { ...point.limit, value: event.target.value } })} />}
                  {color(t("Farbe", "Colour"), point.color, t("Weiß", "White"), (next) => change({ color: next || "#FFFFFF" }))}
                </Row>
              );
            })}
          </>
        )}
        {kind === "bar" && (
          <>
            <div className={CHOICES} role="group" aria-label={t("Farbe der Balken", "Colour of the bars")}>
              {BARS.map((one) => (
                <button key={one} type="button" className={CHOICE} aria-label={t(`Farbe ${one}`, `Colour ${one}`)} aria-pressed={one === draft.bar} ref={barred(one)} onClick={() => set({ bar: one })} />
              ))}
            </div>
            {color(t("Andere Farbe", "Other colour"), draft.bar, t("Blau", "Blue"), (next) => set({ bar: next || BARS[0] }))}
          </>
        )}
        {kind === "icons" && (
          <>
            <div className={CHOICES} role="group" aria-label={t("Symbole", "Icons")}>
              {["3TrafficLights1", "3Arrows", "3Signs", "3Symbols", "3Flags", "4Arrows", "5Arrows", ...(["3TrafficLights1", "3Arrows", "3Signs", "3Symbols", "3Flags", "4Arrows", "5Arrows"].includes(start.icons) ? [] : [start.icons])].map((name) => (
                <button key={name} type="button" className={CHOICE} aria-label={iconsName(name, t)} aria-pressed={name === draft.icons} onClick={() => set({ icons: name })}>
                  <Signs name={name} reversed={draft.reversed} />
                </button>
              ))}
            </div>
            <Tick checked={draft.reversed} onChange={(reversed) => set({ reversed })}>
              {t("Reihenfolge umkehren", "Reverse the order")}
            </Tick>
          </>
        )}
        {(kind === "bar" || kind === "icons") && (
          <Tick checked={draft.values} onChange={(values) => set({ values })}>
            {t("Wert daneben zeigen", "Show the value, too")}
          </Tick>
        )}
        {shows && (
          <Group label={t("Aussehen", "Look")}>
            <div className={CHOICES}>
              {LOOKS.map((one, n) => (
                <button key={n} type="button" className={CHOICE} aria-label={t(`Aussehen ${n + 1}`, `Look ${n + 1}`)} aria-pressed={JSON.stringify(one) === JSON.stringify(look)} ref={dressed(one, hex)} onClick={() => set({ look: one })}>
                  123
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <IconButton size="sm" className="tasks-field-touch:size-11" icon={<TextB />} label={t("Fett", "Bold")} pressed={!!look.font?.b} onClick={() => letters({ b: look.font?.b ? undefined : true })} />
              <IconButton size="sm" className="tasks-field-touch:size-11" icon={<TextItalic />} label={t("Kursiv", "Italic")} pressed={!!look.font?.i} onClick={() => letters({ i: look.font?.i ? undefined : true })} />
              <IconButton size="sm" className="tasks-field-touch:size-11" icon={<TextStrikethrough />} label={t("Durchgestrichen", "Strikethrough")} pressed={!!look.font?.strike} onClick={() => letters({ strike: look.font?.strike ? undefined : true })} />
              {color(t("Text", "Text"), hex(look.font?.color), t("Automatisch", "Automatic"), (next) => letters({ color: next || undefined }))}
              {color(t("Füllfarbe", "Fill colour"), hex(look.fill?.color), t("Keine Füllung", "No fill"), (next) => set({ look: { ...look, fill: next ? { color: next } : undefined } }))}
            </div>
            <p className="m-0 flex items-center gap-3 text-sm text-secondary-text">
              {t("Vorschau", "Preview")}
              <Sample draft={draft} hex={hex}>
                {t("Beispiel 123", "Example 123")}
              </Sample>
            </p>
            <Tick checked={draft.stop} onChange={(stop) => set({ stop })}>
              {t("Trifft sie zu, spätere Regeln auslassen", "Where it applies, skip the later rules")}
            </Tick>
          </Group>
        )}
        {bad && kind === "scale" && (
          <p className="m-0 text-danger" role="alert">
            {t("Einer der Werte fehlt oder passt nicht.", "One of the values is missing or does not fit.")}
          </p>
        )}
        <button type="submit" className="hidden" hidden />
      </form>
    </Panel>
  );
}
