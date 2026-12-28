"use client";
// The form for a dropdown list: which cells, what to choose from, and what
// happens to other values.
import { useEffect, useMemo, useRef, useState } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { Button } from "@/modules/ui/ui/ui-kit";
import { listHere, LONGEST, typedList, typedValues } from "./lists";
import type { List, ListBody, Op } from "./op";
import { areaName, type Area } from "./refs";
import { corner, placedList } from "./own";
import { areasOf, Field, Panel, showWrong, useAreas } from "./panel";
import { Terms } from "./terms";
import type { SheetView } from "./view";

// "A2:A9" stays there for every cell; whole formulas are taken as they are.
const fixed = (text: string) => (areasOf(text.replace(/^=/, "").replace(/^.*!/, "")) ? text.replace(/(^|[:!=])([A-Z]{1,3})(\d*)(?=:|$)/gi, (_, before: string, column: string, row: string) => `${before}$${column.toUpperCase()}${row && `$${row}`}`) : text);
const MOST = 100;

export function ListPanel({ view, close }: { view: SheetView; close: () => void }) {
  const t = useT();
  // The one of the chosen cell, if it has one.
  const [old] = useState<List | null>(() => listHere(view)),
    [s] = useState(view.sheet);
  const terms = useMemo(() => new Terms(view), [view]);
  useEffect(() => () => terms.free(), [terms]);
  const range = useAreas(view, old?.areas);
  const [own] = useState(() => (old ? typedValues(old.formula) : [])),
    [by, setBy] = useState<"values" | "cells">(own ? "values" : "cells"),
    [values, setValues] = useState(own?.join("\n") ?? ""),
    [cells, setCells] = useState(() => (old && !own ? terms.typed(old.formula) : "")),
    [strict, setStrict] = useState<List["strict"]>(old?.strict ?? "stop"),
    [tried, setTried] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const entered = values
    .split("\n")
    .map((one) => one.trim())
    .filter(Boolean);
  const wrongValues = !entered.length
    ? t("Schreib hier mindestens einen Wert.", "Write at least one value here.")
    : entered.some((one) => one.includes(","))
      ? t("Ein Wert darf kein Komma enthalten. Schreib solche Werte in Zellen und wähle „Aus Zellen“.", "A value can't contain a comma. Write such values into cells and choose “From cells”.")
      : typedList(entered).length - 2 > LONGEST
        ? t(`Das ist zu lang für eine Excel-Datei (höchstens ${LONGEST} Zeichen). Schreib die Werte in Zellen und wähle „Aus Zellen“.`, `This is too long for an Excel file (${LONGEST} characters at most). Write the values into cells and choose “From cells”.`)
        : false;
  const formula = by === "cells" ? cells.trim() && terms.english(fixed(cells.trim()).replace(/^(?!=)/, "=")) : "";
  const places = range.areas && range.areas.length <= MOST ? range.areas : null;
  const save = () => {
    setTried(true);
    showWrong(form.current);
    if (!places || (by === "values" ? wrongValues : !formula) || view.book.index(s) < 0) return;
    const { areas, ...rest } = old ?? { areas: places, more: { allowBlank: "1" } };
    void areas;
    const body: ListBody = { ...rest, formula: by === "values" ? typedList(entered) : (formula as string), strict };
    const ops: Op[] = (old?.areas ?? []).map((a) => ({ k: "list", s, a, list: null }));
    // Formulas are seen from the first cell of all.
    for (const a of places) {
      const { areas: only, ...here } = placedList({ ...body, areas: places }, [a]);
      void only;
      ops.push({ k: "list", s, a, list: here });
    }
    view.run(ops);
    close();
  };
  const remove = () => {
    view.run((places ?? old!.areas).map((a) => ({ k: "list", s, a, list: null })));
    close();
  };
  const first = places && areaName([...corner(places), ...corner(places)] as Area);
  return (
    <Panel
      title={t("Auswahlliste", "Dropdown list")}
      close={close}
      foot={
        <>
          {old && <Button onClick={remove}>{t("Liste entfernen", "Remove list")}</Button>}
          <Button variant="primary" onClick={save}>
            {t("Liste speichern", "Save list")}
          </Button>
        </>
      }
    >
      <form
        className="sheet-form"
        ref={form}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <Field label={t("Zellbereich", "Cell range")} hint={old ? undefined : t("Wähle die Zellen in der Tabelle aus.", "Select the cells in the sheet.")} wrong={tried && !places && t("Das ist kein Bereich, z. B. B2:B20.", "This is not a range, e.g. B2:B20.")}>
          <input type="text" value={range.text} spellCheck={false} autoCapitalize="characters" onChange={(event) => range.setText(event.target.value)} />
        </Field>
        <Field label={t("Zur Auswahl stehen", "Choose from")}>
          <Select value={by} onChange={(event) => setBy(event.target.value as typeof by)}>
            <option value="values">{t("Eigene Werte", "Own values")}</option>
            <option value="cells">{t("Aus Zellen", "From cells")}</option>
          </Select>
        </Field>
        {by === "values" ? (
          <Field label={t("Werte", "Values")} hint={t("Ein Wert pro Zeile", "One value per line")} wrong={tried && wrongValues}>
            <textarea rows={6} value={values} onChange={(event) => setValues(event.target.value)} />
          </Field>
        ) : (
          <Field label={t("Zellen mit den Werten", "Cells with the values")} hint={t("z. B. H2:H20 oder Listen!A2:A20", "e.g. H2:H20 or Lists!A2:A20")} wrong={tried && !formula && t("Das ist kein Bereich, z. B. H2:H20.", "This is not a range, e.g. H2:H20.")}>
            <input type="text" value={cells} spellCheck={false} onChange={(event) => setCells(event.target.value)} />
          </Field>
        )}
        <Field label={t("Andere Werte", "Other values")}>
          <Select value={strict} onChange={(event) => setStrict(event.target.value as List["strict"])}>
            <option value="stop">{t("Ablehnen", "Refuse")}</option>
            <option value="warning">{t("Erlauben, mit Hinweis", "Allow, with a note")}</option>
            {strict === "information" && <option value="information">{t("Erlauben, mit Information", "Allow, with information")}</option>}
            <option value="none">{t("Erlauben", "Allow")}</option>
          </Select>
        </Field>
        {places && <p className="sheet-panel-text">{t(`In der Zelle öffnet der Pfeil oder Alt+↓ die Liste, z. B. in ${first}.`, `In the cell, the arrow or Alt+↓ opens the list, e.g. in ${first}.`)}</p>}
      </form>
    </Panel>
  );
}
