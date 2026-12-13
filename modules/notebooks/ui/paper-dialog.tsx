"use client";
// The paper of a notebook sheet (modules/notebooks/ui/notebook-view.tsx):
// template, size, orientation and colour, for this sheet, as the notebook's
// default or for all sheets. From 800 px on a live preview of the sheet sits
// on the left (real orientation and paper colour); below that one column,
// on phones a bottom sheet with the templates as a strip. Only the body
// scrolls; the buttons stay at the bottom edge. Native radio inputs
// throughout (one tab stop per group, arrow keys, VoiceOver). Below the
// built-in templates the workspace's own ones ("Eigene", "Vorlage
// hinzufügen …", modules/notebooks/ui/custom-paper.tsx); choosing a built-in
// one clears an own template.
import { useId, useState } from "react";
import { Check } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { PaperSvg } from "./paper";
import { CustomPaperSection, PaperImageLayer } from "./custom-paper";
import type { TemplateEntry } from "./notebook-media";
import { CUSTOM_SIZE_LIMITS, MM, PAPER_COLORS, PAPER_ORIENTATIONS, PAPER_SIZES, PAPER_TEMPLATES, paperLayout, paperSize, type Paper } from "@/modules/shared/notebook-paper";
import type { PaperThumb } from "@/modules/notebooks/notebook-paper-thumb";

export type PaperScope = "sheet" | "new" | "all";

// Tiles: the top left part, lines at least a pixel wide; the preview: all
// of it, lines at least 0.75 px.
const TILE: PaperThumb = { px: 46, minStroke: 1, crop: 0.55 };
const PREVIEW: PaperThumb = { px: 210, minStroke: 0.75 };

function Choice<V extends string>({ name, value, chosen, onChange, children }: { name: string; value: V; chosen: V; onChange: (v: V) => void; children: React.ReactNode }) {
  return (
    <label data-active={chosen === value}>
      <input type="radio" name={name} checked={chosen === value} onChange={() => onChange(value)} />
      {children}
    </label>
  );
}

export function PaperDialog({
  open,
  sheetNumber,
  sheetCount = 1,
  paper,
  onApply,
  onClose,
  templateName,
  pageId,
  onError,
}: {
  open: boolean;
  sheetNumber: number;
  // Several sheets chosen in the page overview: "These 3 sheets".
  sheetCount?: number;
  // The sheet's (the first chosen sheet's) paper as it is now (its own choices over the notebook's).
  paper: Paper;
  onApply: (draft: Paper, scope: PaperScope) => void;
  onClose: () => void;
  templateName: (template: Paper["template"]) => string;
  // The notebook page (own templates of its workspace); without it no "Eigene".
  pageId?: string;
  onError?: (message: string) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState<Paper>(paper);
  const [scope, setScope] = useState<PaperScope>("sheet");
  // The own template chosen in this dialog (its picture for the preview).
  const [own, setOwn] = useState<TemplateEntry | null>(null);
  const noteId = useId();
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setDraft(paper);
      setOwn(null);
      setScope("sheet");
    }
  }
  const size = paperSize(draft);
  const ownChosen = own && draft.image?.template === own.id ? own : null;
  const ownName = draft.image ? ownChosen?.name || draft.image.name || t("Eigene Vorlage", "Own template") : null;
  const scopes: { value: PaperScope; short: string; long: string; note: string }[] = [
    {
      value: "sheet",
      ...(sheetCount > 1
        ? {
            short: t("Diese Blätter", "These sheets"),
            long: t(`Die ${sheetCount} ausgewählten Blätter`, `The ${sheetCount} selected sheets`),
            note: t(`Nur die ${sheetCount} ausgewählten Blätter bekommen dieses Papier (PDF-Seiten bleiben). Andere Blätter bleiben, wie sie sind.`, `Only the ${sheetCount} selected sheets get this paper (PDF pages stay). Other sheets stay as they are.`),
          }
        : {
            short: t("Dieses Blatt", "This sheet"),
            long: t("Dieses Blatt", "This sheet"),
            note: t(`Nur Blatt ${sheetNumber} bekommt dieses Papier. Andere Blätter bleiben, wie sie sind.`, `Only sheet ${sheetNumber} gets this paper. Other sheets stay as they are.`),
          }),
    },
    {
      value: "new",
      short: t("Standard", "Default||paper scope"),
      long: t("Standard des Notizbuchs", "Notebook default"),
      note: t("Für neue Blätter und alle Blätter ohne eigenes Papier.", "For new sheets and all sheets without their own paper."),
    },
    {
      value: "all",
      short: t("Alle Blätter", "All sheets"),
      long: t("Alle Blätter", "All sheets"),
      note: t("Wird Standard und ersetzt eigenes Papier aller Blätter (PDF-Seiten bleiben).", "Becomes the default and replaces the own paper of all sheets (PDF pages stay)."),
    },
  ];
  const orientationName = (o: Paper["orientation"]) => (o === "portrait" ? t("Hochformat", "Portrait") : t("Querformat", "Landscape"));
  const colorName = (c: Paper["color"]) =>
    ({
      light: t("Weiß", "White"),
      cream: t("Creme", "Cream"),
      gray: t("Grau", "Grey"),
      blue: t("Hellblau", "Light blue"),
      green: t("Hellgrün", "Light green"),
      dark: t("Dunkel", "Dark"),
    })[c];
  const sizeName = (s: Paper["size"]) =>
    ({
      a4: "A4",
      letter: "Letter",
      a5: "A5",
      b5: "B5",
      square: t("Quadratisch", "Square"),
      widescreen: t("Breitbild 16:9", "Widescreen 16:9"),
      custom: t("Eigenes Format", "Custom size"),
    })[s];
  // An own size in whole millimetres (upright: width ≤ height is not required).
  const mm = (points: number) => Math.round(points / MM);
  const custom = draft.custom ?? (() => {
    const now = paperSize({ ...draft, orientation: "portrait" });
    return { width: now.width, height: now.height };
  })();
  const setCustom = (key: "width" | "height", value: string) => {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return;
    const points = Math.min(CUSTOM_SIZE_LIMITS.max, Math.max(CUSTOM_SIZE_LIMITS.min, n * MM));
    setDraft({ ...draft, size: "custom", custom: { ...custom, [key]: Math.round(points * 100) / 100 } });
  };
  return (
    <Modal open={open} onClose={onClose} title={t("Papier", "Paper")} subtitle={sheetCount > 1 ? t(`${sheetCount} Blätter`, `${sheetCount} sheets`) : t(`Blatt ${sheetNumber}`, `Sheet ${sheetNumber}`)} className="notebook-paper-dialog" sheet>
      <div className="paper-dialog-body display-grid">
        <figure className="paper-dialog-preview" aria-hidden="true">
          <span className={`paper-dialog-sheet${draft.color === "dark" ? " is-dark" : ""}`} style={{ aspectRatio: `${size.width} / ${size.height}` }}>
            {draft.image ? (
              <PaperImageLayer image={{ ...draft.image, ...(!!ownChosen && { kind: ownChosen.kind, width: ownChosen.width, height: ownChosen.height }) }} src={ownChosen?.url} size={size} width={210} eager />
            ) : (
              <PaperSvg layout={paperLayout(draft)} thumb={PREVIEW} />
            )}
          </span>
          <figcaption>
            <b>{ownName ?? templateName(draft.template)}</b>
            {[draft.size === "custom" ? `${mm(custom.width)} × ${mm(custom.height)} mm` : sizeName(draft.size), orientationName(draft.orientation), colorName(draft.color)].join(" · ")}
          </figcaption>
        </figure>
        <div className="paper-dialog-main display-grid gap-fixed-20 min-w-[0]">
          <fieldset className="paper-dialog-section display-grid gap-fixed-8 min-w-[0] m-[0] p-[0] [border:0]">
            <legend>{t("Vorlage", "Template")}</legend>
            <div className="paper-dialog-templates gap-fixed-8">
              {PAPER_TEMPLATES.map((template) => (
                <label key={template} className={!draft.image && draft.template === template ? "chosen" : ""}>
                  <input type="radio" name="notebook-template" checked={!draft.image && draft.template === template} onChange={() => setDraft({ ...draft, template, image: null })} />
                  <span className={`paper-dialog-tile relative block w-full max-w-fixed-46 aspect-595/842 overflow-hidden rounded-[theme(--spacing-fixed-2)]${draft.color === "dark" ? " is-dark" : ""}`}>
                    <PaperSvg layout={paperLayout({ ...draft, template, orientation: "portrait" })} thumb={TILE} />
                  </span>
                  <span className="paper-dialog-tile-name">{templateName(template)}</span>
                  <span className="paper-dialog-check absolute top-fixed-5 right-fixed-5 place-items-center w-fixed-18 h-fixed-18 rounded-[50%] [background:var(--blue)] text-primary-foreground" aria-hidden="true">
                    <Check size={11} weight="bold" />
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          {pageId && (
            <CustomPaperSection
              pageId={pageId}
              draft={draft}
              onChoose={(image, entry) => {
                setDraft({ ...draft, image });
                setOwn(entry ?? null);
              }}
              onError={onError || (() => {})}
            />
          )}
          <div className="paper-dialog-section display-grid gap-fixed-8 min-w-[0] m-[0] p-[0] [border:0]">
            <h3 className="paper-dialog-legend m-[0]">{t("Blatt", "Sheet")}</h3>
            <div className="paper-dialog-group">
              <div className="paper-dialog-row flex flex-wrap items-center justify-between">
                <span className="paper-dialog-row-label [font-weight:500]">{t("Format", "Size||paper")}</span>
                <Select
                  className="paper-dialog-size"
                  aria-label={t("Format", "Size||paper")}
                  value={draft.size}
                  onChange={(e) => {
                    const size = PAPER_SIZES.find((value) => value === e.target.value);
                    if (!size) return;
                    setDraft(size === "custom" ? { ...draft, size, custom } : { ...draft, size });
                  }}
                >
                  {PAPER_SIZES.map((v) => (
                    <option key={v} value={v}>
                      {sizeName(v)}
                    </option>
                  ))}
                </Select>
              </div>
              {draft.size === "custom" && (
                <div className="paper-dialog-row flex flex-wrap items-center justify-between paper-dialog-custom">
                  <span className="paper-dialog-row-label [font-weight:500]">{t("Maße (mm)", "Measures (mm)")}</span>
                  <span className="paper-dialog-custom-fields inline-flex items-center gap-fixed-6">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={Math.ceil(CUSTOM_SIZE_LIMITS.min / MM)}
                      max={Math.floor(CUSTOM_SIZE_LIMITS.max / MM)}
                      aria-label={t("Breite in Millimetern", "Width in millimetres")}
                      value={mm(custom.width)}
                      onChange={(e) => setCustom("width", e.target.value)}
                    />
                    <span aria-hidden="true">×</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={Math.ceil(CUSTOM_SIZE_LIMITS.min / MM)}
                      max={Math.floor(CUSTOM_SIZE_LIMITS.max / MM)}
                      aria-label={t("Höhe in Millimetern", "Height in millimetres")}
                      value={mm(custom.height)}
                      onChange={(e) => setCustom("height", e.target.value)}
                    />
                  </span>
                </div>
              )}
              <div className="paper-dialog-row flex flex-wrap items-center justify-between">
                <span className="paper-dialog-row-label [font-weight:500]">{t("Ausrichtung", "Orientation")}</span>
                <div className="segmented" role="radiogroup" aria-label={t("Ausrichtung", "Orientation")}>
                  {PAPER_ORIENTATIONS.map((v) => (
                    <Choice key={v} name="notebook-orientation" value={v} chosen={draft.orientation} onChange={(orientation) => setDraft({ ...draft, orientation })}>
                      <span className={`paper-dialog-ori is-${v}`} aria-hidden="true" />
                      {orientationName(v)}
                    </Choice>
                  ))}
                </div>
              </div>
              <div className="paper-dialog-row flex flex-wrap items-center justify-between">
                <span className="paper-dialog-row-label [font-weight:500]">{t("Papierfarbe", "Paper colour")}</span>
                <div className="segmented paper-dialog-colors" role="radiogroup" aria-label={t("Papierfarbe", "Paper colour")}>
                  {PAPER_COLORS.map((v) => (
                    <Choice key={v} name="notebook-color" value={v} chosen={draft.color} onChange={(color) => setDraft({ ...draft, color })}>
                      <span className={`paper-dialog-dot is-${v}`} aria-hidden="true" title={colorName(v)} />
                      <span className="sr-only">{colorName(v)}</span>
                    </Choice>
                  ))}
                </div>
              </div>
            </div>
          </div>
          <fieldset className="paper-dialog-section display-grid gap-fixed-8 min-w-[0] m-[0] p-[0] [border:0]" aria-describedby={noteId}>
            <legend>{t("Anwenden auf", "Apply to")}</legend>
            <div className="paper-dialog-scopes">
              {scopes.map((s) => (
                <label key={s.value} data-active={scope === s.value}>
                  <input type="radio" name="notebook-scope" checked={scope === s.value} onChange={() => setScope(s.value)} />
                  <span className="paper-dialog-scope-short">{s.short}</span>
                  <span className="paper-dialog-scope-long">{s.long}</span>
                  <span className="paper-dialog-scope-note col-2 [font-size:var(--text-md)] [font-weight:400] text-muted-foreground">{s.note}</span>
                </label>
              ))}
            </div>
            <p id={noteId} className="paper-dialog-note">
              {scopes.find((s) => s.value === scope)!.note}
            </p>
          </fieldset>
        </div>
      </div>
      <div className="paper-dialog-foot position-sticky z-5 bottom-[0] flex justify-end gap-fixed-9 m-[theme(--spacing-fixed-18)_calc(-1*var(--pd-x))_0] [border-top:theme(--spacing-fixed-1)_solid_var(--border)] [background:var(--modal-bg,_var(--bg))]">
        <button type="button" className="button" onClick={onClose}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button type="button" className="button primary" onClick={() => onApply(draft, scope)}>
          {t("Übernehmen", "Apply")}
        </button>
      </div>
    </Modal>
  );
}
