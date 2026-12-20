"use client";
// "Drucken / PDF" (#215): the options dialog before a page, a record or the
// combined print view (a page with sub-pages, a space) goes to the browser's
// print dialog – content (cover, icon, tags, properties, page numbers, title
// page, table of contents) and look (paper, title size, typefaces, links) –
// with the print presets: the person's own and the workspace's (owners
// define those, everyone uses them). The last choice is remembered on the
// server (modules/import-export/print-settings.ts). Mounted once by the workspace shell;
// requestPrint() opens it from anywhere. With `download` it is the dialog
// of "PDF herunterladen" (#1205): the same options and presets, for the PDF
// file the server makes (modules/import-export/ui/export-download.ts downloadPdf).
import { useCallback, useId, useState, useSyncExternalStore, type ReactNode } from "react";
import { Buildings, DownloadSimple, FloppyDisk, PencilSimple, Printer, Star, Trash } from "@phosphor-icons/react";
import { z } from "zod";
import { isOneOf } from "@/modules/shared/is-one-of";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useT } from "@/modules/i18n/ui/i18n";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { reportActionError } from "./action-error";
import { Modal } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { SettingsGroup, SettingsRow, SettingsToggle } from "@/modules/settings-kit/ui/settings-dialog";
import {
  DEFAULT_PRINT_OPTIONS,
  PRINT_PRESET_LIMITS,
  initialPrintOptions,
  printOptionsSchema,
  PAPER_SIZES,
  PRINT_FONTS,
  LINK_STYLES,
  TITLE_SIZES,
  sameOptions,
  type PrintContext,
  type PrintOptions,
  type PrintPreset,
  type UserPrintSettings,
  type WorkspacePrintPresets,
} from "@/modules/shared/print-options";

type Say = (de: string, en: string) => string;
// `download`: the PDF file (#1205) instead of the browser's print dialog;
// `kind` "book" then also stands for several records, each a chapter.
// `templates` (#1206): where the PDF templates to offer come from – the
// workspace's, and a database's own; the chosen one reaches `run`.
export type PrintRequest = {
  kind: PrintContext;
  download?: boolean;
  templates?: { workspaceId?: string; databaseId?: string };
  run: (options: PrintOptions, templateId?: string) => void | Promise<void>;
};
type PrintCommand =
  | { action: "profile.print"; options: PrintOptions }
  | { action: "profile.print"; presets: PrintPreset[] }
  | { action: "workspace.printPresets"; workspaceId: string; presets: PrintPreset[]; defaultId: string | null }
  | { action: "pdfTemplate.list"; workspaceId?: string; databaseId?: string };
type Command<Result> = (body: PrintCommand) => Promise<Result>;

// ---- Opening it from anywhere ----

let pending: PrintRequest | null = null;
let hostMounted = 0;
let lastKnown: PrintOptions = { ...DEFAULT_PRINT_OPTIONS };
const listeners = new Set<() => void>();
async function runPrint(request: PrintRequest, options: PrintOptions, templateId?: string) {
  await request.run(options, templateId);
}
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
// Without the shell (a shared or published page) it prints right away
// with the last options.
export function requestPrint(request: PrintRequest) {
  if (!hostMounted) {
    runPrint(request, lastKnown).catch(reportActionError);
    return;
  }
  pending = request;
  emit();
}
const closeRequest = () => {
  pending = null;
  emit();
};

// ---- The options ----

const id = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);

function Check({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (on: boolean) => void; hint?: string }) {
  return <SettingsToggle label={label} hint={hint} checked={checked} onChange={onChange} />;
}
// A choice in a row: its label left, the select right.
function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <SettingsRow label={label} htmlFor={id}>
      {children(id)}
    </SettingsRow>
  );
}

// The switches and choices. `kind`: which apply ("all" in the settings).
// `file`: for the PDF file (#1205), which has no icons (they are emoji or
// symbols of the app) and shows tags and properties in every chapter.
export function PrintOptionsForm({ options, onChange, kind, file }: { options: PrintOptions; onChange: (next: PrintOptions) => void; kind: PrintContext | "all"; file?: boolean }) {
  const t = useT();
  const set = <K extends keyof PrintOptions>(key: K) => (value: PrintOptions[K]) => onChange({ ...options, [key]: value });
  const page = kind !== "book" || !!file,
    book = kind !== "page";
  const fonts = (
    <>
      <option value="default">{t("Standard", "Default")}</option>
      <option value="serif">{t("Serifenschrift", "Serif")}</option>
      <option value="sans">{t("Serifenlose Schrift", "Sans-serif")}</option>
      <option value="workspace">{t("Schrift des Arbeitsbereichs", "Workspace font")}</option>
    </>
  );
  return (
    <div className="print-options-form display-grid gap-fixed-16">
      <SettingsGroup className="print-section" title={t("Inhalt", "Content")}>
        <Check label={t("Titelbild", "Cover image")} checked={options.cover} onChange={set("cover")} />
        {page && !file && <Check label={t("Icon", "Icon")} checked={options.icon} onChange={set("icon")} />}
        {page && <Check label={t("Tags", "Tags")} checked={options.tags} onChange={set("tags")} />}
        {page && <Check label={t("Eigenschaften", "Properties")} checked={options.properties} onChange={set("properties")} />}
        {book && <Check label={t("Titelseite", "Title page")} checked={options.titlePage} onChange={set("titlePage")} />}
        {book && <Check label={t("Inhaltsverzeichnis", "Table of contents")} checked={options.toc} onChange={set("toc")} />}
        <Check label={t("Seitenzahlen", "Page numbers")} checked={options.pageNumbers} onChange={set("pageNumbers")} />
      </SettingsGroup>
      <SettingsGroup className="print-section" title={t("Aussehen", "Look")}>
        <Field label={t("Papierformat", "Paper size")}>
          {(fid) => (
            <Select id={fid} value={options.paper} onChange={(e) => { if (isOneOf(PAPER_SIZES, e.target.value)) set("paper")(e.target.value); }}>
              <option value="auto">{kind === "book" ? t("Standard (A4)", "Default (A4)") : t("Standard", "Default")}</option>
              <option value="a4">A4</option>
              <option value="letter">{t("US Letter", "US Letter")}</option>
            </Select>
          )}
        </Field>
        <Field label={t("Titelgröße", "Title size")}>
          {(fid) => (
            <Select id={fid} value={options.titleSize} onChange={(e) => { if (isOneOf(TITLE_SIZES, e.target.value)) set("titleSize")(e.target.value); }}>
              <option value="small">{t("Klein", "Small")}</option>
              <option value="normal">{t("Normal", "Normal")}</option>
              <option value="large">{t("Groß", "Large")}</option>
            </Select>
          )}
        </Field>
        <Field label={t("Schrift für Text", "Body font")}>
          {(fid) => (
            <Select id={fid} value={options.bodyFont} onChange={(e) => { if (isOneOf(PRINT_FONTS, e.target.value)) set("bodyFont")(e.target.value); }}>
              {fonts}
            </Select>
          )}
        </Field>
        <Field label={t("Schrift für Überschriften", "Heading font")}>
          {(fid) => (
            <Select id={fid} value={options.headingFont} onChange={(e) => { if (isOneOf(PRINT_FONTS, e.target.value)) set("headingFont")(e.target.value); }}>
              {fonts}
            </Select>
          )}
        </Field>
        <Field label={t("Links", "Links")}>
          {(fid) => (
            <Select id={fid} value={options.links} onChange={(e) => { if (isOneOf(LINK_STYLES, e.target.value)) set("links")(e.target.value); }}>
              <option value="auto">{kind === "book" ? t("Standard (mit Adresse)", "Default (with address)") : t("Standard", "Default")}</option>
              <option value="plain">{t("Wie normaler Text", "Like normal text")}</option>
              <option value="underline">{t("Unterstrichen", "Underlined")}</option>
              <option value="dashed">{t("Gestrichelt unterstrichen", "Dashed underline")}</option>
              <option value="address">{t("Mit Adresse in Klammern", "With the address in brackets")}</option>
            </Select>
          )}
        </Field>
      </SettingsGroup>
      {options.pageNumbers && (
        <p className="print-note muted">
          {t(
            "Seitenzahlen setzen Chrome und Edge in die Fußzeile. Firefox und Safari zeigen stattdessen ihre eigenen Kopf- und Fußzeilen, wenn du sie im Druckdialog einschaltest.",
            "Chrome and Edge put page numbers in the footer. Firefox and Safari show their own headers and footers instead when you turn them on in the print dialog.",
          )}
        </p>
      )}
    </div>
  );
}

// ---- Presets ----

type Scope = "user" | "workspace";
export type PresetLists = { user: PrintPreset[]; workspace: WorkspacePrintPresets };

const savedPresets = z.array(z.looseObject({ id: z.string(), name: z.string(), options: printOptionsSchema }));
const savedUser = z.object({ presets: savedPresets });
const savedWorkspace = z.looseObject({ presets: savedPresets, defaultId: z.string().nullable() });

// Saves a whole list: the person's own or the workspace's.
// The PDF templates (#1206) the file can use instead of the standard layout.
const pdfTemplateList = z.object({ templates: z.array(z.object({ id: z.string(), name: z.string(), isDefault: z.boolean(), databaseId: z.string().nullable() })) });
type PdfTemplateChoice = z.infer<typeof pdfTemplateList>["templates"][number];
export async function savePresets<Result>(command: Command<Result>, workspaceId: string, scope: Scope, presets: PrintPreset[], defaultId?: string | null) {
  if (scope === "user") return savedUser.parse(await command({ action: "profile.print", presets })).presets;
  return savedWorkspace.parse(await command({ action: "workspace.printPresets", workspaceId, presets, defaultId: defaultId ?? null }));
}

const presetKey = (scope: Scope, presetId: string) => `${scope}:${presetId}`;
function NameForm({ initial, onSave, onCancel, label, children }: { initial: string; onSave: (name: string) => void; onCancel: () => void; label: string; children?: ReactNode }) {
  const t = useT();
  const [name, setName] = useState(initial);
  const inputId = useId();
  return (
    <div className="print-preset-name flex flex-wrap items-center gap-fixed-8" role="group" aria-label={label}>
      <label htmlFor={inputId} className="sr-only">
        {t("Name der Vorlage", "Preset name")}
      </label>
      <input
        id={inputId}
        autoFocus
        value={name}
        maxLength={PRINT_PRESET_LIMITS.name}
        placeholder={t("z. B. Sauber für extern", "e.g. Clean for external")}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            if (name.trim()) onSave(name.trim());
          }
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          }
        }}
      />
      {children}
      <button type="button" className="button compact" onClick={onCancel}>
        {t("Abbrechen", "Cancel")}
      </button>
      <button type="button" className="button compact primary" disabled={!name.trim()} onClick={() => onSave(name.trim())}>
        {t("Speichern", "Save")}
      </button>
    </div>
  );
}

// ---- The dialog ----

const emptyUser: UserPrintSettings = { last: null, presets: [] };
const emptyWorkspace: WorkspacePrintPresets = { presets: [], defaultId: null };

export function PrintDialogHost<Result>({
  settings,
  workspace,
  workspaceId,
  owner,
  command,
}: {
  settings: UserPrintSettings | undefined;
  workspace: WorkspacePrintPresets | undefined;
  workspaceId: string;
  // May change the workspace's presets.
  owner: boolean;
  // The same function on every render: a new one lists the PDF templates again.
  command: Command<Result>;
}) {
  const request = useSyncExternalStore(subscribe, () => pending, () => null);
  const [personal, setPersonal] = useState<{ source: typeof settings; value: UserPrintSettings } | null>(null);
  const [team, setTeam] = useState<{ source: typeof workspace; value: WorkspacePrintPresets } | null>(null);
  if (personal && personal.source !== settings) setPersonal(null);
  if (team && team.source !== workspace) setTeam(null);
  const mine = personal?.value ?? settings ?? emptyUser;
  const shared = team?.value ?? workspace ?? emptyWorkspace;
  useSubscription(() => {
    hostMounted++;
    lastKnown = initialPrintOptions(mine, shared);
    return () => {
      hostMounted--;
    };
  }, [mine, shared]);
  if (!request) return null;
  return (
    <PrintDialog
      key={`${request.kind}${request.download ? "-file" : ""}`}
      request={request}
      mine={mine}
      shared={shared}
      owner={owner}
      onMine={(value) => setPersonal({ source: settings, value })}
      onShared={(value) => setTeam({ source: workspace, value })}
      workspaceId={workspaceId}
      command={command}
    />
  );
}

function PrintDialog<Result>({
  request,
  mine,
  shared,
  owner,
  onMine,
  onShared,
  workspaceId,
  command,
}: {
  request: PrintRequest;
  mine: UserPrintSettings;
  shared: WorkspacePrintPresets;
  owner: boolean;
  onMine: (next: UserPrintSettings) => void;
  onShared: (next: WorkspacePrintPresets) => void;
  workspaceId: string;
  command: Command<Result>;
}) {
  const t = useT();
  const [options, setOptions] = useState<PrintOptions>(() => initialPrintOptions(mine, shared));
  const [naming, setNaming] = useState<null | { mode: "new" } | { mode: "rename"; scope: Scope; id: string }>(null);
  const [saveScope, setSaveScope] = useState<Scope>("user");
  const [busy, setBusy] = useState(false);
  // The PDF file: its error stays in the dialog.
  const [error, setError] = useState("");
  // PDF templates (#1206) for the file: the scope's, the database's
  // default chosen; "" is the standard layout with the options below.
  const [templates, setTemplates] = useState<PdfTemplateChoice[]>([]);
  const [template, setTemplate] = useState("");
  const scope = request.download ? request.templates : undefined;
  const databaseId = scope?.databaseId,
    templateWorkspaceId = scope?.workspaceId;
  const loadTemplates = useCallback(
    async () =>
      databaseId || templateWorkspaceId
        ? pdfTemplateList.parse(await command({ action: "pdfTemplate.list", ...(databaseId ? { databaseId } : { workspaceId: templateWorkspaceId }) })).templates
        : null,
    [command, databaseId, templateWorkspaceId],
  );
  useAbortableTask(loadTemplates, {
    onSuccess: (list) => {
      if (!list) return;
      setTemplates(list);
      const preferred = list.find((entry) => entry.isDefault && entry.databaseId);
      if (preferred) setTemplate(preferred.id);
    },
    onError: (cause) => console.warn("PDF templates could not be listed", cause),
  });
  const all = [
    ...mine.presets.map((preset) => ({ scope: "user" as const, preset })),
    ...shared.presets.map((preset) => ({ scope: "workspace" as const, preset })),
  ];
  // The preset the options match (none once something is changed).
  const matching = all.find((entry) => sameOptions(entry.preset.options, options));
  const [chosen, setChosen] = useState<string>(() => (matching ? presetKey(matching.scope, matching.preset.id) : ""));
  const current = all.find((entry) => presetKey(entry.scope, entry.preset.id) === chosen && sameOptions(entry.preset.options, options));
  const canEdit = current && (current.scope === "user" || owner);
  const close = () => closeRequest();

  async function store(scope: Scope, presets: PrintPreset[], defaultId?: string | null) {
    setBusy(true);
    try {
      const result = await savePresets(command, workspaceId, scope, presets, defaultId);
      if (Array.isArray(result)) onMine({ ...mine, presets: result });
      else onShared(result);
      return true;
    } catch (e) {
      reportActionError(e);
      return false;
    } finally {
      setBusy(false);
    }
  }
  const listOf = (scope: Scope) => (scope === "user" ? mine.presets : shared.presets);
  async function saveNew(name: string) {
    const preset: PrintPreset = { id: id(), name, options };
    if (await store(saveScope, [...listOf(saveScope), preset], saveScope === "workspace" ? shared.defaultId : undefined)) {
      setChosen(presetKey(saveScope, preset.id));
      setNaming(null);
    }
  }
  async function rename(scope: Scope, presetId: string, name: string) {
    if (await store(scope, listOf(scope).map((p) => (p.id === presetId ? { ...p, name } : p)), scope === "workspace" ? shared.defaultId : undefined)) setNaming(null);
  }
  async function remove(scope: Scope, presetId: string) {
    const preset = listOf(scope).find((p) => p.id === presetId);
    if (!preset || !(await confirmDanger(t(`Druckvorlage „${preset.name}“ löschen?`, `Delete the print preset “${preset.name}”?`), t("Löschen", "Delete")))) return;
    if (await store(scope, listOf(scope).filter((p) => p.id !== presetId), scope === "workspace" && shared.defaultId !== presetId ? shared.defaultId : null)) setChosen("");
  }
  async function remember(last: PrintOptions) {
    await command({ action: "profile.print", options: last });
  }
  function print() {
    // The last choice, for the next time and other devices.
    const last = options;
    onMine({ ...mine, last });
    remember(last).catch(reportActionError);
    if (request.download) {
      // The dialog stays while the server makes the file.
      setBusy(true);
      setError("");
      runPrint(request, last, template || undefined)
        .then(close)
        .catch((e) => setError(e instanceof Error ? e.message : String(e)))
        .finally(() => setBusy(false));
      return;
    }
    close();
    runPrint(request, last).catch(reportActionError);
  }
  return (
    <Modal
      open
      onClose={() => !(busy && request.download) && close()}
      title={request.download ? t("PDF herunterladen", "Download PDF") : request.kind === "book" ? t("Drucken / PDF mit Unterseiten", "Print / PDF with sub-pages") : t("Drucken / PDF", "Print / PDF")}
      className="print-dialog"
      sheet
    >
      <form
        className="print-dialog-form display-grid gap-fixed-14"
        onSubmit={(e) => {
          e.preventDefault();
          if (!naming) print();
        }}
      >
        {templates.length > 0 && (
          <label className="print-field print-template display-grid gap-fixed-4 m-[0] min-w-[0]">
            <span>{t("PDF-Vorlage", "PDF template")}</span>
            <Select value={template} onChange={(e) => setTemplate(e.target.value)}>
              <option value="">{t("Standardlayout", "Standard layout")}</option>
              {templates.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {`${entry.name}${entry.isDefault ? ` · ${t("Standard", "Default")}` : ""}`}
                </option>
              ))}
            </Select>
          </label>
        )}
        {template && <p className="muted small">{t("Die Vorlage bestimmt das Layout; die Druckoptionen gelten nur für das Standardlayout.", "The template sets the layout; the print options apply to the standard layout only.")}</p>}
        {!template && (
        <div className="print-presets">
          <label className="print-field display-grid gap-fixed-4 m-[0] min-w-[0]">
            <span>{t("Druckvorlage", "Print preset")}</span>
            <Select
              value={current ? chosen : ""}
              onChange={(e) => {
                const entry = all.find((x) => presetKey(x.scope, x.preset.id) === e.target.value);
                setChosen(e.target.value);
                if (entry) setOptions({ ...entry.preset.options });
              }}
            >
              <option value="">{t("Eigene Auswahl", "Custom")}</option>
              {mine.presets.length > 0 && (
                <optgroup label={t("Meine Vorlagen", "My presets")}>
                  {mine.presets.map((p) => (
                    <option key={p.id} value={presetKey("user", p.id)}>
                      {p.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {shared.presets.length > 0 && (
                <optgroup label={t("Vorlagen des Arbeitsbereichs", "Workspace presets")}>
                  {shared.presets.map((p) => (
                    <option key={p.id} value={presetKey("workspace", p.id)}>
                      {`${p.name}${shared.defaultId === p.id ? ` · ${t("Standard", "Default")}` : ""}`}
                    </option>
                  ))}
                </optgroup>
              )}
            </Select>
          </label>
          <div className="print-preset-actions flex flex-wrap items-center gap-fixed-6 min-h-fixed-28">
            {current?.scope === "workspace" && (
              <span className="print-badge inline-flex items-center gap-fixed-4 p-[theme(--spacing-fixed-1)_theme(--spacing-fixed-8)] rounded-control [background:var(--blue-light)] text-[var(--accent-strong,_var(--blue))] text-[length:theme(--spacing-fixed-11.5)] [font-weight:500] whitespace-nowrap" title={owner ? t("Vorlage des Arbeitsbereichs", "Workspace preset") : t("Vorlage des Arbeitsbereichs – nur Eigentümer können sie ändern", "Workspace preset – only owners can change it")}>
                <Buildings size={13} aria-hidden /> {t("Arbeitsbereich", "Workspace")}
              </span>
            )}
            {canEdit && current && (
              <>
                <button type="button" className="icon-button" aria-label={t("Vorlage umbenennen", "Rename preset")} title={t("Umbenennen", "Rename")} disabled={busy} onClick={() => setNaming({ mode: "rename", scope: current.scope, id: current.preset.id })}>
                  <PencilSimple size={16} />
                </button>
                <button type="button" className="icon-button" aria-label={t("Vorlage löschen", "Delete preset")} title={t("Löschen", "Delete")} disabled={busy} onClick={() => remove(current.scope, current.preset.id).catch(reportActionError)}>
                  <Trash size={16} />
                </button>
              </>
            )}
            {!current && !naming && (
              <button type="button" className="text-button" disabled={busy} onClick={() => setNaming({ mode: "new" })}>
                <FloppyDisk size={15} aria-hidden /> {t("Als Vorlage speichern …", "Save as preset …")}
              </button>
            )}
          </div>
          {naming?.mode === "new" && (
            <NameForm initial="" label={t("Als Vorlage speichern", "Save as preset")} onCancel={() => setNaming(null)} onSave={(name) => saveNew(name).catch(reportActionError)}>
              {owner && (
                <Select value={saveScope} aria-label={t("Speichern für", "Save for")} onChange={(e) => {
                  const scope = e.target.value;
                  if (scope === "user" || scope === "workspace") setSaveScope(scope);
                }}>
                  <option value="user">{t("Nur für mich", "Just for me")}</option>
                  <option value="workspace">{t("Für den Arbeitsbereich", "For the workspace")}</option>
                </Select>
              )}
            </NameForm>
          )}
          {naming?.mode === "rename" && (
            <NameForm
              initial={listOf(naming.scope).find((p) => p.id === naming.id)?.name || ""}
              label={t("Vorlage umbenennen", "Rename preset")}
              onCancel={() => setNaming(null)}
              onSave={(name) => rename(naming.scope, naming.id, name).catch(reportActionError)}
            />
          )}
        </div>
        )}
        {!template && <PrintOptionsForm options={options} onChange={setOptions} kind={request.kind} file={request.download} />}
        {error && (
          <p role="alert" className="math-validation text-danger wrap-anywhere text-md">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="button" disabled={busy && request.download} onClick={close}>
            {t("Abbrechen", "Cancel")}
          </button>
          {request.download ? (
            <button className="button primary" disabled={busy} aria-busy={busy || undefined}>
              <DownloadSimple size={16} aria-hidden /> {busy ? t("PDF wird erstellt …", "Creating PDF …") : t("PDF herunterladen", "Download PDF")}
            </button>
          ) : (
            <button className="button primary" disabled={busy}>
              <Printer size={16} aria-hidden /> {t("Drucken", "Print")}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

// ---- Settings: managing a list of presets ----

export function PresetManager({
  presets,
  editable,
  scope,
  defaultId,
  onSave,
  emptyText,
}: {
  presets: PrintPreset[];
  editable: boolean;
  scope: Scope;
  defaultId?: string | null;
  // The whole list (and the workspace's default); false when it failed.
  onSave: (presets: PrintPreset[], defaultId: string | null) => Promise<boolean>;
  emptyText: string;
}) {
  const t = useT();
  const [editing, setEditing] = useState<PrintPreset | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (list: PrintPreset[], nextDefault: string | null = defaultId ?? null) => {
    setBusy(true);
    try {
      return await onSave(list, list.some((p) => p.id === nextDefault) ? nextDefault : null);
    } catch (error) {
      reportActionError(error);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const nameTaken = (name: string, except?: string) => presets.some((p) => p.id !== except && p.name.trim().toLowerCase() === name.trim().toLowerCase());
  return (
    <div className="print-preset-manager display-grid gap-fixed-12 w-full">
      {presets.length === 0 && !editing && <p className="muted print-preset-empty">{emptyText}</p>}
      {presets.length > 0 && (
        <ul className="print-preset-list display-grid gap-[0] m-[0] p-[0] [list-style:none]">
          {presets.map((preset) => (
            <li key={preset.id}>
              <span className="print-preset-title flex flex-wrap items-center gap-fixed-6 [font-weight:500]">
                {preset.name}
                {scope === "workspace" && (
                  <span className="print-badge inline-flex items-center gap-fixed-4 p-[theme(--spacing-fixed-1)_theme(--spacing-fixed-8)] rounded-control [background:var(--blue-light)] text-[var(--accent-strong,_var(--blue))] text-[length:theme(--spacing-fixed-11.5)] [font-weight:500] whitespace-nowrap">
                    <Buildings size={12} aria-hidden /> {t("Arbeitsbereich", "Workspace")}
                  </span>
                )}
                {defaultId === preset.id && <span className="print-badge inline-flex items-center gap-fixed-4 p-[theme(--spacing-fixed-1)_theme(--spacing-fixed-8)] rounded-control [background:var(--blue-light)] text-[var(--accent-strong,_var(--blue))] text-[length:theme(--spacing-fixed-11.5)] [font-weight:500] whitespace-nowrap">{t("Standard", "Default")}</span>}
              </span>
              <span className="muted print-preset-summary col-1">{summary(preset.options, t)}</span>
              {editable && (
                <span className="print-preset-row-actions col-2 [grid-row:1_/_span_2] flex gap-fixed-2">
                  {scope === "workspace" && (
                    <button
                      type="button"
                      className="icon-button"
                      aria-pressed={defaultId === preset.id}
                      aria-label={defaultId === preset.id ? t("Nicht mehr Standard", "No longer the default") : t("Als Standard festlegen", "Make the default")}
                      title={defaultId === preset.id ? t("Nicht mehr Standard", "No longer the default") : t("Als Standard festlegen", "Make the default")}
                      disabled={busy}
                      onClick={() => save(presets, defaultId === preset.id ? null : preset.id)}
                    >
                      <Star size={16} weight={defaultId === preset.id ? "fill" : "regular"} />
                    </button>
                  )}
                  <button type="button" className="icon-button" aria-label={t(`${preset.name} bearbeiten`, `Edit ${preset.name}`)} title={t("Bearbeiten", "Edit")} disabled={busy} onClick={() => setEditing({ ...preset })}>
                    <PencilSimple size={16} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={t(`${preset.name} löschen`, `Delete ${preset.name}`)}
                    title={t("Löschen", "Delete")}
                    disabled={busy}
                    onClick={async () => {
                      if (await confirmDanger(t(`Druckvorlage „${preset.name}“ löschen?`, `Delete the print preset “${preset.name}”?`), t("Löschen", "Delete")).catch(reportActionError)) await save(presets.filter((p) => p.id !== preset.id));
                    }}
                  >
                    <Trash size={16} />
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <div className="print-preset-editor display-grid gap-fixed-12 p-fixed-14">
          <label className="print-field display-grid gap-fixed-4 m-[0] min-w-[0]">
            <span>{t("Name der Vorlage", "Preset name")}</span>
            <input value={editing.name} maxLength={PRINT_PRESET_LIMITS.name} placeholder={t("z. B. Sauber für extern", "e.g. Clean for external")} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
          </label>
          {nameTaken(editing.name, editing.id) && <p className="print-problem m-[0] text-danger text-[length:theme(--spacing-fixed-12.5)]">{t("Eine Vorlage mit diesem Namen gibt es schon.", "A preset with this name already exists.")}</p>}
          <PrintOptionsForm options={editing.options} onChange={(options) => setEditing({ ...editing, options })} kind="all" />
          <div className="modal-actions">
            <button type="button" className="button" onClick={() => setEditing(null)}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button
              type="button"
              className="button primary"
              disabled={busy || !editing.name.trim() || nameTaken(editing.name, editing.id)}
              onClick={async () => {
                const next = { ...editing, name: editing.name.trim() };
                const list = presets.some((p) => p.id === next.id) ? presets.map((p) => (p.id === next.id ? next : p)) : [...presets, next];
                if (await save(list)) setEditing(null);
              }}
            >
              {t("Speichern", "Save")}
            </button>
          </div>
        </div>
      )}
      {editable && !editing && presets.length < PRINT_PRESET_LIMITS.presets && (
        <button type="button" className="button compact" onClick={() => setEditing({ id: id(), name: "", options: { ...DEFAULT_PRINT_OPTIONS } })}>
          {t("Neue Druckvorlage", "New print preset")}
        </button>
      )}
    </div>
  );
}

// "Ohne Titelbild, ohne Tags, Seitenzahlen" – what differs from the defaults.
function summary(options: PrintOptions, t: Say) {
  const parts: string[] = [];
  if (!options.cover) parts.push(t("ohne Titelbild", "no cover image"));
  if (!options.icon) parts.push(t("ohne Symbol", "no icon"));
  if (!options.tags) parts.push(t("ohne Tags", "no tags"));
  if (!options.properties) parts.push(t("ohne Eigenschaften", "no properties"));
  if (!options.pageNumbers) parts.push(t("ohne Seitenzahlen", "no page numbers"));
  if (!options.titlePage) parts.push(t("ohne Titelseite", "no title page"));
  if (!options.toc) parts.push(t("ohne Inhaltsverzeichnis", "no table of contents"));
  if (options.paper !== "auto") parts.push(options.paper === "a4" ? "A4" : t("US Letter", "US Letter"));
  if (options.titleSize !== "normal") parts.push(options.titleSize === "small" ? t("kleine Titel", "small titles") : t("große Titel", "large titles"));
  if (options.bodyFont !== "default" || options.headingFont !== "default") parts.push(t("eigene Schriften", "own fonts"));
  if (options.links !== "auto") parts.push(t("eigene Linkdarstellung", "own link style"));
  return parts.length ? parts.join(", ") : t("wie Standard", "as the default");
}
