"use client";
// "Neue Seite": the name on top, the kinds of page as compact tiles (a radio
// group, arrow keys move through it), the chosen template name, its
// options in place below and the space as one row. The buttons stay at the
// bottom edge of the dialog – on phones above the on-screen keyboard, the
// sheet ends at it, as high as its content, and its middle scrolls when the
// content does not fit (app/new-page-dialog.css).
import { parsedJson, type JsonValue } from "@/modules/shared/json-value";
import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  FileDoc,
  FilePpt,
  FileText,
  FileXls,
  FlowArrow,
  Folder,
  FolderSimple,
  Gauge,
  Notebook,
  NotePencil,
  PresentationChart,
  Sparkle,
  SquaresFour,
  Table,
  UploadSimple,
  type Icon,
} from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { DuplicateHint } from "./related-pages";
import { AiDatabaseCreator, type DatabaseProposal } from "@/modules/ai/ui/ai-database";
import { DatabaseKindPicker, rememberedDatabaseKind, type DatabaseChoice } from "@/modules/databases/ui/database-kind-picker";
import { aiUsable } from "@/modules/ai/client";
import { moduleShownIn, PAGE_KIND_MODULE } from "@/modules/instance/feature-modules";
import { useFeatureModules, useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import type { OfficeKind, OfficeStart } from "@/modules/files/office-edit";
import type { TemplatePropertyField } from "@/modules/document-model/page-properties";
import type { Bootstrap, Field, PageKind, MemberProfile } from "@/modules/shared/types";
import { CellInput } from "@/modules/databases/ui/cell-input";
import { TYPE_ICONS } from "./page-properties";

type Choice = PageKind | "template";

// The sheet's own height as --np-height: with the keyboard open the CSS puts
// its lower edge at the keyboard from the top (iOS resolves bottom: against
// the height from before the keyboard) and needs the height for it. Kept up
// to date as the content or the room changes. A ref callback on the form;
// React calls the returned cleanup when it goes.
function trackSheetHeight(form: HTMLFormElement | null) {
  const sheet = form?.closest<HTMLElement>(".modal");
  if (!sheet || typeof ResizeObserver === "undefined") return;
  // Rounding a fractional height up leaves a gap under the docked sheet.
  const measure = () => sheet.style.setProperty("--np-height", `${sheet.getBoundingClientRect().height}px`);
  const observer = new ResizeObserver(measure);
  observer.observe(sheet);
  measure();
  return () => {
    observer.disconnect();
    sheet.style.removeProperty("--np-height");
  };
}
export function NewPageDialog({
  open,
  onClose,
  boot,
  title,
  onTitle,
  kind,
  onKind,
  template,
  titleFromTemplate,
  onTemplateTitle,
  templateValues,
  onTemplates,
  databaseChoice,
  onDatabaseChoice,
  aiCreate,
  onAiCreate,
  aiProposal,
  onAiProposal,
  officeKinds = [],
  office = null,
  onOffice,
  officeStarts = [],
  officeStart = null,
  onOfficeStart,
  onNotebookPdf,
  onUploadFiles,
  spaceId,
  onSpace,
  onOpenDuplicate,
  onError,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  boot: Pick<Bootstrap, "workspace" | "spaces" | "ai">;
  title: string;
  onTitle: (title: string) => void;
  kind: PageKind;
  // A kind of page chosen (clears a chosen template).
  onKind: (kind: PageKind) => void;
  // The template chosen in the gallery (built-in or saved), if any.
  template: { name: string } | null;
  // The name field holds the template's name, not one typed by hand: it is
  // selected when the dialog opens, so typing replaces it (#213).
  titleFromTemplate: boolean;
  // A database template in the kind picker: its name, unless one was typed.
  onTemplateTitle: (name: string) => void;
  // The chosen saved template's page properties (#653), each with an input
  // prefilled with the template's value; `values` holds those changed
  // (by `key`). null: none to show.
  templateValues?: TemplateValues | null;
  // "Aus Vorlage": the template gallery takes over (#112).
  onTemplates: () => void;
  databaseChoice: DatabaseChoice;
  onDatabaseChoice: (choice: DatabaseChoice) => void;
  aiCreate: boolean;
  onAiCreate: (on: boolean) => void;
  aiProposal: DatabaseProposal | null;
  onAiProposal: (proposal: DatabaseProposal | null) => void;
  // "Office": an empty Word, Excel or PowerPoint file instead of a page
  // (modules/folders/office-new.ts); none where they cannot be edited.
  officeKinds?: OfficeKind[];
  office?: OfficeKind | null;
  onOffice?: (kind: OfficeKind) => void;
  // What the chosen kind can start with, the empty file (null) first.
  officeStarts?: { id: OfficeStart | null; name: string }[];
  officeStart?: OfficeStart | null;
  onOfficeStart?: (start: OfficeStart | null) => void;
  onNotebookPdf: (file: File | null) => void;
  // "Datei hochladen …" (#569): every file a page of its own in the chosen
  // space (below the page the dialog was opened for) – with the kind
  // "Datenbank" a .csv, .xlsx or .numbers a database (#779); none: not offered.
  onUploadFiles?: () => void;
  spaceId: string;
  onSpace: (spaceId: string) => void;
  onOpenDuplicate: (pageId: string, rowId?: string) => void;
  onError: (message: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const t = useT();
  const name = useRef<HTMLInputElement>(null);
  // A template's name in the field: selected the first time the field gets
  // the focus after opening (autoFocus or onOpenAutoFocus), so typing
  // replaces it (#213).
  const [selected, setSelected] = useState(false);
  if (!open && selected) setSelected(false);
  const tiles = useRef<HTMLDivElement>(null);
  const hiddenModules = useHiddenModules();
  // Some blocks are hidden by this person's choice (a new account starts
  // with the everyday ones): the way to switch them on.
  const { hidden: ownHidden, off: offHere, workspaceOff } = useFeatureModules();
  const hiddenByChoice = ownHidden.some((m) => !offHere.includes(m) && !workspaceOff.includes(m));
  const chosen: Choice | null = office ? null : template ? "template" : kind;
  const aiDatabase = aiUsable(boot.ai, "database");
  const database = kind === "database" && !template && !office;
  const allTypes: { id: Choice; icon: Icon; label: string; description: string; short?: string }[] = [
    {
      id: "document",
      icon: FileText,
      label: t("Dokument", "Document"),
      description: t("Notizen, Wissen und Ideen – Text mit Überschriften, Listen, Tabellen und Bildern", "Notes, knowledge and ideas – text with headings, lists, tables and images"),
    },
    {
      id: "database",
      icon: Table,
      label: t("Datenbank", "Database"),
      description: t("Aufgaben und strukturierte Daten – Tabelle, Board, Kalender …", "Tasks and structured data – table, board, calendar …"),
    },
    {
      id: "whiteboard",
      icon: PresentationChart,
      label: t("Whiteboard", "Whiteboard"),
      description: t("Ideen, Diagramme und Workshops auf einer unendlichen Fläche", "Ideas, diagrams and workshops on an endless canvas"),
    },
    { id: "folder", icon: FolderSimple, label: t("Ordner", "Folder"), description: t("Dateien ablegen, sortieren und teilen – mit Unterordnern", "Store, sort and share files – with subfolders") },
    { id: "journal", icon: Notebook, label: t("Journal", "Journal"), description: t("Jeden Tag eine Seite, offene Aufgaben wandern mit", "A page every day, open tasks move along") },
    { id: "dashboard", icon: Gauge, label: t("Dashboard", "Dashboard"), description: t("Kennzahlen, Diagramme und Aufgaben auf einen Blick", "Metrics, charts and tasks at a glance") },
    { id: "notebook", icon: NotePencil, label: t("Notizbuch", "Notebook"), description: t("Handschrift auf Papier oder PDFs, mit Stift", "Handwriting on paper or PDFs, with a pen") },
    ...(boot.workspace.guest
      ? []
      : [{ id: "workflow" as const, icon: FlowArrow, label: t("Workflow", "Workflow"), description: t("Abläufe automatisch: wenn etwas passiert, dann …", "Automatic flows: when something happens, then …") }]),
    {
      id: "template",
      icon: SquaresFour,
      label: template ? t("Vorlage gewählt", "Template chosen") : t("Aus Vorlage", "From a template"),
      // The tile shows the short word; the full label is its name (#371).
      short: t("Vorlage", "Template"),
      description: template
        ? t(`Vorlage „${template.name}“ – tippe, um eine andere zu wählen`, `Template “${template.name}” – tap to choose another one`)
        : t("Besprechungsnotizen, Projektsteckbrief, Spezifikation … und deine gespeicherten Vorlagen", "Meeting notes, project brief, spec … and your saved templates"),
    },
  ];
  // Kinds of a switched-off feature leave out their tile (#378) – unless
  // one was asked for already (it stays chosen).
  const types = allTypes.filter(
    (type) => type.id === chosen || type.id === "template" || moduleShownIn(hiddenModules, PAGE_KIND_MODULE[type.id]),
  );
  const choose = (id: Choice) => {
    if (id === "template") return onTemplates();
    if (id === "database" && chosen !== "database") onDatabaseChoice(rememberedDatabaseKind());
    onKind(id);
  };
  // Arrow keys move through the tiles and choose (the template tile only
  // takes the focus: choosing it opens the gallery). In right-to-left
  // languages left and right swap.
  const arrows = (e: KeyboardEvent<HTMLDivElement>) => {
    const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("[role=radio]")];
    const at = buttons.findIndex((item) => item === document.activeElement);
    if (at < 0) return;
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const n = buttons.length;
    let next: number;
    if (e.key === "ArrowRight") next = (at + (rtl ? n - 1 : 1)) % n;
    else if (e.key === "ArrowLeft") next = (at + (rtl ? 1 : n - 1)) % n;
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      // The same column in the next row, even when a phone switches to three columns.
      const columns = buttons.findIndex((b) => b.offsetTop !== buttons[0].offsetTop);
      const target = at + (e.key === "ArrowDown" ? columns : -columns);
      next = columns > 0 && buttons[target] ? target : at;
    } else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = n - 1;
    else return;
    e.preventDefault();
    buttons[next].focus();
    if (e.currentTarget !== tiles.current) return onOffice?.(officeKinds[next]);
    const id = types[next]?.id;
    if (id && id !== "template") choose(id);
  };
  const officeTypes = {
    document: { icon: FileDoc, label: t("Textdokument", "Text document"), description: t("Eine Word-Datei (.docx), direkt in K-Note bearbeitet", "A Word file (.docx), edited right in K-Note") },
    sheet: { icon: FileXls, label: t("Tabelle", "Spreadsheet"), description: t("Eine Excel-Datei (.xlsx) mit Formeln, direkt in K-Note bearbeitet", "An Excel file (.xlsx) with formulas, edited right in K-Note") },
    slides: { icon: FilePpt, label: t("Präsentation", "Presentation"), description: t("Eine PowerPoint-Datei (.pptx), direkt in K-Note bearbeitet", "A PowerPoint file (.pptx), edited right in K-Note") },
  } satisfies Record<OfficeKind, { icon: Icon; label: string; description: string }>;
  const description = office ? officeTypes[office].description : (types.find((x) => x.id === chosen)?.description ?? "");
  return (
    <Modal
      open={open}
      sheet
      onClose={onClose}
      title={t("Neue Seite", "New page")}
      className="np-dialog"
      // The name first, on phones as well.
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        name.current?.focus();
      }}
    >
      <form className="np-form flex" data-type={chosen ?? "office"} onSubmit={onSubmit} ref={trackSheetHeight}>
        <label className="np-name">
          {t("Name", "Name")}
          <input
            ref={name}
            autoFocus
            value={title}
            onChange={(e) => onTitle(e.target.value)}
            onFocus={(e) => {
              if (titleFromTemplate && !selected) e.currentTarget.select();
              setSelected(true);
            }}
            placeholder={t("Wie heißt deine Seite?", "What is your page called?")}
            enterKeyHint="done"
          />
        </label>
        <DuplicateHint workspaceId={boot.workspace.id} title={title} onOpen={onOpenDuplicate} />
        <div className="np-types display-grid w-[min(100%,theme(--spacing-fixed-438))] self-center gap-fixed-6" role="radiogroup" aria-label={t("Art der Seite", "Kind of page")} aria-describedby="np-desc" ref={tiles} onKeyDown={arrows}>
          {types.map((type) => (
            <button
              key={type.id}
              type="button"
              role="radio"
              aria-checked={chosen === type.id}
              tabIndex={chosen === type.id || (!chosen && type === types[0]) ? 0 : -1}
              className={`np-type flex flex-col items-center justify-center gap-fixed-6 min-w-[0] min-h-[0] w-full aspect-square p-fixed-4 [line-height:1.2] text-center${chosen === type.id ? " chosen" : ""}`}
              data-type={type.id}
              aria-label={type.short ? type.label : undefined}
              onClick={() => choose(type.id)}
            >
              <type.icon size={22} aria-hidden="true" />
              <span>{type.short ?? type.label}</span>
            </button>
          ))}
        </div>
        {officeKinds.length > 0 && (
          <div className="w-[min(100%,theme(--spacing-fixed-438))] self-center">
            <p className="np-group mx-fixed-2 mt-fixed-12 mb-fixed-8 text-sm font-semibold text-muted-foreground" id="np-office">
              {t("Office", "Office||documents")}
            </p>
            <div className="np-types np-office display-grid grid-cols-3 gap-fixed-6" role="radiogroup" aria-labelledby="np-office" aria-describedby="np-desc" onKeyDown={arrows}>
              {officeKinds.map((id, i) => {
                const type = officeTypes[id];
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={office === id}
                    tabIndex={office === id || (!office && !i) ? 0 : -1}
                    className={`np-type flex flex-col items-center justify-center gap-fixed-6 min-w-[0] min-h-[0] w-full h-fixed-64 p-fixed-4 [line-height:1.2] text-center${office === id ? " chosen" : ""}`}
                    data-type={`office-${id}`}
                    onClick={() => onOffice?.(id)}
                  >
                    <type.icon size={22} aria-hidden="true" />
                    <span>{type.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <p className={template ? "np-desc" : "sr-only"} id="np-desc" aria-live="polite">
          {description}
        </p>
        {hiddenByChoice && (
          <p className="np-more">
            <a className="text-button" href={settingsHash({ area: "settings", section: "features" })} onClick={onClose}>
              {t("Weitere Funktionen …", "More features …")}
            </a>
          </p>
        )}
        {office && officeStarts.length > 0 && (
          <div className="np-options display-grid mt-fixed-16 pt-fixed-12 [border-top:theme(--spacing-fixed-1)_solid_var(--border)]">
            <div className="np-row np-start">
              <span className="np-row-label [font-weight:500]" aria-hidden="true">
                {t("Beginnen mit", "Start with")}
              </span>
              <div className="segmented np-segmented" role="radiogroup" aria-label={t("Beginnen mit", "Start with")}>
                {officeStarts.map((start) => (
                  <label key={start.id ?? "blank"} data-active={officeStart === start.id}>
                    <input type="radio" name="np-office-start" checked={officeStart === start.id} onChange={() => onOfficeStart?.(start.id)} />
                    {start.name}
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}
        {chosen === "template" && templateValues && templateValues.fields.length > 0 && <TemplatePropertyValues {...templateValues} />}
        {database && (
          <div className="np-options display-grid mt-fixed-16 pt-fixed-12 [border-top:theme(--spacing-fixed-1)_solid_var(--border)]">
            {aiDatabase && (
              <div className="np-row">
                <span className="np-row-label [font-weight:500]" aria-hidden="true">
                  {t("Erstellen", "Create")}
                </span>
                <div className="segmented np-segmented" role="radiogroup" aria-label={t("Wie erstellen?", "How to create?")}>
                  <label data-active={!aiCreate}>
                    <input type="radio" name="np-ai-create" checked={!aiCreate} onChange={() => onAiCreate(false)} />
                    {t("Vorlage wählen", "Choose a template")}
                  </label>
                  <label data-active={aiCreate}>
                    <input type="radio" name="np-ai-create" checked={aiCreate} onChange={() => onAiCreate(true)} />
                    <Sparkle size={13} aria-hidden="true" />
                    {t("Mit KI erstellen", "Create with AI")}
                  </label>
                </div>
              </div>
            )}
            {aiCreate && aiDatabase ? (
              <AiDatabaseCreator
                workspaceId={boot.workspace.id}
                ai={boot.ai}
                proposal={aiProposal}
                onProposal={onAiProposal}
                onTitle={(proposed) => {
                  if (!title) onTitle(proposed);
                }}
                onError={onError}
              />
            ) : (
              <DatabaseKindPicker
                workspaceId={boot.workspace.id}
                value={databaseChoice}
                onChange={(choice, picked) => {
                  onDatabaseChoice(choice);
                  if (picked) onTemplateTitle(picked.name);
                }}
              />
            )}
          </div>
        )}
        {chosen === "notebook" && (
          <div className="np-options display-grid mt-fixed-16 pt-fixed-12 [border-top:theme(--spacing-fixed-1)_solid_var(--border)]">
            <label className="np-pdf m-[0]">
              {t("PDF als Notizbuch öffnen (optional)", "Open a PDF as the notebook (optional)")}
              <input
                type="file"
                accept="application/pdf,.pdf"
                onChange={(e) => {
                  const file = e.target.files?.[0] || null;
                  onNotebookPdf(file);
                  if (file && !title) onTitle(file.name.replace(/\.pdf$/i, ""));
                }}
              />
            </label>
          </div>
        )}
        {onUploadFiles && chosen !== "folder" && !office && (
          <p className="np-upload flex flex-wrap items-center gap-[theme(--spacing-fixed-4)_theme(--spacing-fixed-10)] m-[theme(--spacing-fixed-6)_0_0] text-muted-foreground [font-size:var(--text-sm-plus)]">
            <button type="button" className="text-button" aria-describedby="np-upload-hint" onClick={onUploadFiles}>
              <UploadSimple size={15} aria-hidden="true" />
              {t("Datei hochladen …", "Upload file …")}
            </button>
            <span id="np-upload-hint" className={database ? undefined : "sr-only"}>
              {database
                ? t("CSV, Excel oder Numbers wird eine Datenbank, andere Dateien eine eigene Seite.", "A CSV, Excel or Numbers file becomes a database, other files a page of their own.")
                : t("Jede Datei wird eine eigene Seite.", "Each file becomes a page of its own.")}
            </span>
          </p>
        )}
        {boot.spaces.length === 1 && boot.spaces[0].id === spaceId ? (
          <div className="np-row np-space">
            <span className="np-row-label [font-weight:500]">{t("Bereich", "Space")}</span>
            <span className="np-destination flex items-center gap-fixed-8 [font-size:var(--text-base)] wrap-anywhere">
              <Folder size={15} aria-hidden="true" />
              {boot.spaces[0].name}
            </span>
          </div>
        ) : (
          <label className="np-row np-space">
            <span className="np-row-label [font-weight:500]">{t("Bereich", "Space")}</span>
            <span className="np-select relative block min-w-[0]">
              <Folder size={15} aria-hidden="true" />
              <Select value={spaceId} onChange={(e) => onSpace(e.target.value)}>
                {boot.spaces.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </span>
          </label>
        )}
        <div className="modal-actions np-footer">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={database && aiCreate && aiDatabase && (!aiProposal || aiProposal.fields.some((f) => !f.name.trim()))}>
            {office ? t("Datei erstellen", "Create file") : t("Seite erstellen", "Create page")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export type TemplateValues = {
  fields: TemplatePropertyField[];
  values: Record<string, JsonValue | undefined>;
  members: MemberProfile[];
  onChange: (key: string, value: JsonValue | undefined) => void;
};
// "Eigenschaftswerte" (#653): the template's page properties in its order,
// each with the editor of its type (modules/databases/ui/cell-input.tsx, as on the
// page) and the template's value in it – left alone, the page gets that.
// What is typed becomes the new page's value, and so what {{Name}} in the
// template's text turns into. More than about eight scroll inside the
// section (app/new-page-dialog.css).
function TemplatePropertyValues({ fields, values, members, onChange }: TemplateValues) {
  const t = useT();
  const titleId = useId();
  return (
    <section className="np-options display-grid mt-fixed-16 pt-fixed-12 [border-top:theme(--spacing-fixed-1)_solid_var(--border)] np-props" aria-labelledby={titleId}>
      <h3 className="np-props-title m-[0] [font-size:var(--text-md)] [font-weight:600] text-secondary-text" id={titleId}>
        {t("Eigenschaftswerte", "Property values")}
      </h3>
      <div className="np-props-list flex flex-col overscroll-contain -mx-fixed-4 p-[theme(--spacing-fixed-2)_theme(--spacing-fixed-4)]">
        {fields.map((property) => {
          const field: Field = { id: property.key, name: property.name, type: property.type, options: property.options };
          const TypeIcon = TYPE_ICONS[property.type];
          const value = Object.hasOwn(values, property.key) ? values[property.key] : property.value;
          const input = (
            <CellInput
              field={field}
              value={value ?? (property.type === "multiselect" ? [] : property.type === "checkbox" ? false : "")}
              members={members}
              related={{}}
              commit="change"
              placeholder={t("Wert eingeben …", "Enter value …")}
              onChange={(next) => onChange(property.key, parsedJson.optional().parse(next === "" ? null : next))}
            />
          );
          const name = (
            <span className="np-prop-name flex items-center gap-fixed-6 min-w-[0] text-secondary-text">
              <TypeIcon size={14} aria-hidden="true" />
              <span>{property.name}</span>
            </span>
          );
          // Several controls (a date with its buttons, the options of a
          // multi-select) are a group: a <label> would pass a tap on its
          // name to the first of them.
          return property.type === "date" || property.type === "multiselect" ? (
            <div key={property.key} className="np-prop shrink-0 display-grid gap-x-fixed-12 m-[0] [font-weight:400]" data-type={property.type} role="group" aria-label={property.name}>
              {name}
              {input}
            </div>
          ) : (
            <label key={property.key} className="np-prop shrink-0 display-grid gap-x-fixed-12 m-[0] [font-weight:400]" data-type={property.type}>
              {name}
              {input}
            </label>
          );
        })}
      </div>
    </section>
  );
}
