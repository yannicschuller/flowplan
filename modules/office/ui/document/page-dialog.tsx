"use client";
// "Seite einrichten": paper, margins and page numbers, for the whole
// document or, where a file has several, the section with the caret.
import { useId, useState, type FormEvent } from "react";
import { z } from "zod";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import { Button } from "@/modules/ui/ui/ui-kit";
import { Select } from "@/modules/ui/ui/select";
import { DialogFooter, Segmented, SettingsBlock, SettingsGroup, SettingsRow, SettingsToggle } from "@/modules/settings-kit/ui/settings-dialog";
import type { FooterNumbers } from "@/modules/office/office-doc-footer";
import { cm, fits, MARGINS, marginsOf, PAPERS, paperOf, readCm, turned, type PageMargins } from "@/modules/office/office-doc-page";
import { backToText, type Run } from "./run";
import { changeSetup, readSetup, type SectionSetup, type SetupChange } from "./page";
import type { DocView } from "./core";

type Side = keyof PageMargins;
const eachSide = <T,>(of: (side: Side) => T) => ({ top: of("top"), bottom: of("bottom"), left: of("left"), right: of("right") });
const SIDES: Side[] = ["top", "bottom", "left", "right"];
const placeSchema = z.enum(["left", "center", "right"]);
const same = <T extends PageMargins | FooterNumbers>(a: T, b: T) => JSON.stringify(a) === JSON.stringify(b);

export function PageDialog({ view, run, onClose }: { view: DocView; run: Run; onClose: () => void }) {
  const t = useT();
  // Closed again it is taken away, so this is what holds when it opens.
  const [{ sections, current }] = useState(() => readSetup(view));
  return (
    <Modal open onClose={onClose} title={t("Seite einrichten", "Page setup")} onCloseAutoFocus={backToText(view)}>
      <PageForm sections={sections} current={current} onClose={onClose} apply={(change, section) => run((v) => changeSetup(v, change, section, t("Seite # von ##", "Page # of ##")), false)} />
    </Modal>
  );
}

function PageForm({ sections, current, apply, onClose }: { sections: SectionSetup[]; current: number; apply: (change: SetupChange, section: number | null) => void; onClose: () => void }) {
  const t = useT();
  const locale = useLocale();
  const id = useId();
  const now = sections[current];
  const typed = (margins: PageMargins) => eachSide((side) => cm(margins[side]).toLocaleString(locale, { maximumFractionDigits: 2, useGrouping: false }));
  const [section, setSection] = useState<number | null>(sections.length > 1 ? current : null);
  const [paper, setPaper] = useState<string>(paperOf(now.size)?.id ?? "");
  const [landscape, setLandscape] = useState(now.size.width > now.size.height);
  const [fields, setFields] = useState(() => typed(now.margins));
  const [numbers, setNumbers] = useState<FooterNumbers>(now.numbers);

  const start = typed(now.margins);
  // A field nobody touched keeps its exact value.
  const { top, bottom, left, right } = eachSide((side) => (fields[side] === start[side] ? now.margins[side] : readCm(fields[side])));
  const margins: PageMargins | null = top === null || bottom === null || left === null || right === null ? null : { top, bottom, left, right };
  const size = turned(PAPERS.find((p) => p.id === paper) ?? now.size, landscape);
  const problem = !margins ? t("Gib die Ränder in Zentimetern an, zum Beispiel 2,5.", "Enter the margins in centimetres, for example 2.5.") : !fits(size, margins) ? t("So bleibt kein Platz für den Text. Nimm kleinere Ränder.", "This leaves no room for the text. Use smaller margins.") : "";
  const preset = margins && marginsOf(margins)?.id;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (problem || !margins) return;
    const meant = section === null ? sections : [sections[section]];
    const change: SetupChange = {};
    if (paper && meant.some((s) => paperOf(s.size)?.id !== paper)) change.paper = PAPERS.find((p) => p.id === paper);
    if (meant.some((s) => s.size.width > s.size.height !== landscape)) change.landscape = landscape;
    if (meant.some((s) => !same(s.margins, margins))) change.margins = margins;
    if (numbers !== "own" && meant.some((s) => !same(s.numbers, numbers))) change.numbers = numbers;
    onClose();
    if (Object.keys(change).length) apply(change, section);
  };
  const names = { top: t("Oben", "Top"), bottom: t("Unten", "Bottom"), left: t("Links", "Left"), right: t("Rechts", "Right") };
  return (
    <form className="display-grid gap-4" onSubmit={submit} noValidate>
      {sections.length > 1 && (
        <SettingsGroup>
          <SettingsRow label={t("Gilt für", "Applies to")} htmlFor={`${id}-scope`} inline>
            <Select id={`${id}-scope`} className="max-w-60" value={section === null ? "all" : "one"} onChange={(event) => setSection(event.target.value === "all" ? null : current)}>
              <option value="one">{t(`Diesen Abschnitt (${current + 1} von ${sections.length})`, `This section (${current + 1} of ${sections.length})`)}</option>
              <option value="all">{t("Ganzes Dokument", "Whole document")}</option>
            </Select>
          </SettingsRow>
        </SettingsGroup>
      )}
      <SettingsGroup title={t("Papier", "Paper")}>
        <SettingsRow label={t("Papierformat", "Paper size")} htmlFor={`${id}-paper`} inline>
          <Select id={`${id}-paper`} className="max-w-60" value={paper} onChange={(event) => setPaper(event.target.value)}>
            {!paperOf(now.size) && <option value="">{t("Eigene Größe", "Custom size")}</option>}
            {PAPERS.map((p) => (
              <option key={p.id} value={p.id}>
                {`${p.name} (${cm(p.width).toLocaleString(locale, { maximumFractionDigits: 1 })} × ${cm(p.height).toLocaleString(locale, { maximumFractionDigits: 1 })} cm)`}
              </option>
            ))}
          </Select>
        </SettingsRow>
        <SettingsRow label={t("Ausrichtung", "Orientation")}>
          <Segmented
            name={`${id}-turned`}
            label={t("Ausrichtung", "Orientation")}
            value={landscape ? "landscape" : "portrait"}
            options={[
              { value: "portrait", title: t("Hochformat", "Portrait") },
              { value: "landscape", title: t("Querformat", "Landscape") },
            ]}
            onPick={(value) => setLandscape(value === "landscape")}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={t("Ränder", "Margins")}>
        <SettingsRow label={t("Vorlage", "Preset")} htmlFor={`${id}-margins`} inline>
          <Select
            id={`${id}-margins`}
            className="max-w-60"
            value={preset ?? ""}
            onChange={(event) => {
              const picked = MARGINS.find((m) => m.id === event.target.value);
              if (picked) setFields(typed(picked.margins));
            }}
          >
            {!preset && <option value="">{t("Eigene", "Custom")}</option>}
            {MARGINS.map((m) => (
              <option key={m.id} value={m.id}>
                {t(m.de, m.en)}
              </option>
            ))}
          </Select>
        </SettingsRow>
        <SettingsBlock>
          <div className="display-grid grid-cols-4 gap-3 max-phone:grid-cols-2">
            {SIDES.map((side) => (
              <label key={side} className="m-0 gap-1 text-sm text-secondary-text">
                <span>{names[side]} (cm)</span>
                <input className="w-full text-base text-foreground tabular-nums" inputMode="decimal" autoComplete="off" value={fields[side]} aria-invalid={!!problem || undefined} aria-describedby={problem ? `${id}-problem` : undefined} onChange={(event) => setFields({ ...fields, [side]: event.target.value })} />
              </label>
            ))}
          </div>
          {problem && (
            <p id={`${id}-problem`} className="field-error" role="alert">
              {problem}
            </p>
          )}
        </SettingsBlock>
      </SettingsGroup>
      <SettingsGroup title={t("Seitenzahlen", "Page numbers")}>
        <SettingsRow label={t("Position", "Position")} hint={numbers === "own" ? t("Die Fußzeile hat schon eine eigene Seitenzahl. Sie bleibt, wie sie ist.", "The footer already has a page number of its own. It stays as it is.") : undefined} htmlFor={`${id}-numbers`} inline>
          <Select
            id={`${id}-numbers`}
            className="max-w-60"
            value={numbers === "own" ? "own" : (numbers?.place ?? "none")}
            onChange={(event) => {
              const { value } = event.target;
              setNumbers(value === "none" ? null : value === "own" ? "own" : { place: placeSchema.parse(value), total: numbers !== "own" && !!numbers?.total });
            }}
          >
            {now.numbers === "own" ? <option value="own">{t("Eigene", "Custom")}</option> : <option value="none">{t("Keine", "None")}</option>}
            <option value="left">{t("Unten links", "Bottom left")}</option>
            <option value="center">{t("Unten in der Mitte", "Bottom centre")}</option>
            <option value="right">{t("Unten rechts", "Bottom right")}</option>
          </Select>
        </SettingsRow>
        {numbers && numbers !== "own" && <SettingsToggle label={t("Mit Gesamtzahl", "With the total")} hint={t("Zum Beispiel „Seite 3 von 9“", "For example “Page 3 of 9”")} checked={numbers.total} onChange={(total) => setNumbers({ ...numbers, total })} />}
      </SettingsGroup>
      <DialogFooter>
        <Button onClick={onClose}>{t("Abbrechen", "Cancel")}</Button>
        <Button variant="primary" type="submit" disabled={!!problem}>
          {t("Übernehmen", "Apply")}
        </Button>
      </DialogFooter>
    </form>
  );
}
