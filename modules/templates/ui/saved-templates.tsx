"use client";
import { serverMessage } from "@/modules/i18n/server-message";
import { tr } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { useCallback, useState } from "react";
import { z } from "zod";
import { errorMessage } from "@/modules/platform/error-message";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { api, Modal, PageIcon } from "@/modules/ui/ui/ui";
import { forAllWorkspaces, isSpaceRefsRefusal, TEMPLATE_VISIBILITIES } from "@/modules/shared/template-rules";
import type { ListedTemplate } from "@/modules/templates/page-templates";
import { MetaResolveDialog, ScopeBadge } from "@/modules/documents/ui/meta-scope";
import type { ForeignMeta, MetaPlan } from "@/modules/document-model/meta-scope";
import { PublishButton, openTemplateFile } from "@/modules/editor-kit/ui/marketplace";
import { PACKAGE_EXTENSION } from "@/modules/shared/marketplace-handover";
import type { MarketplaceClientConfig } from "@/modules/shared/marketplace-client-config";
import {
  templateCategories,
  templateCategoryIds,
  type TemplateCategory,
} from "@/modules/platform/template-categories";
// A template as the server lists it (listPageTemplates).
type Template = ListedTemplate;
type ScopeChange = { spaceId?: string | null; spaceMeta?: string; meta?: MetaPlan };
const templateKind = z.enum(["all", "document", "database"]);
const templateCategory = z.enum([...templateCategoryIds, ""]);
const categoryFilter = templateCategory.or(z.literal("all"));
const templateVisibility = z.enum(TEMPLATE_VISIBILITIES);
const visibilityLabels = {
  private: tr("Nur für mich", "Only me"),
  workspace: tr("Arbeitsbereich", "Workspace"),
  instance: tr("Alle Arbeitsbereiche", "All workspaces"),
  public: tr("Öffentliche Galerie", "Public gallery"),
};
// Templates belong to a space or to the whole workspace (#136): the list
// shows those of `spaceId` (where a new page would go) and the workspace's,
// or all one may see; a template of another space brings its space's tags
// and properties, resolved before it is used or copied.
export default function SavedTemplates({
  workspaceId,
  canCreate,
  isAdmin = false,
  trashDays = 30,
  onUse,
  onError,
  onCount,
  spaceId,
  spaces = [],
  manageWorkspace = false,
  marketplace = null,
  onOpenDraft,
  pages = [],
}: {
  workspaceId: string;
  canCreate: boolean;
  isAdmin?: boolean;
  // Days in the template trash before deletion for good (0 = never, #123).
  trashDays?: number;
  onUse: (t: Template, meta?: MetaPlan) => Promise<void>;
  onError: (message: string) => void;
  // How many saved templates (not in the trash) there are, for the
  // gallery's "My templates" category (#132).
  onCount?: (count: number) => void;
  spaceId?: string;
  spaces?: { id: string; name: string }[];
  manageWorkspace?: boolean;
  // The Flowplan Marketplace (modules/editor-kit/ui/marketplace.tsx); null: off.
  marketplace?: MarketplaceClientConfig | null;
  // "Inhalt bearbeiten" (#461): open the template's draft page.
  onOpenDraft?: (pageId: string) => void;
  // The pages one may pick for "Aus Seite ersetzen …" (#461).
  pages?: { id: string; title: string; kind: string; space_id: string | null }[];
}) {
  const t = useT();
  const [items, setItems] = useState<Template[]>([]),
    [deleted, setDeleted] = useState(false),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true);
  // Which space's templates (and the workspace's) show (#317): "here" the
  // current one (`spaceId`), a space's id another one, "all" every space.
  // Kept across refreshes of the list.
  const [scopeFilter, setScopeFilter] = useState<string>("here"),
    // A template of another space waiting for its tags and properties.
    [resolving, setResolving] = useState<{ items: ForeignMeta[]; target: string; run: (meta: MetaPlan) => Promise<void> } | null>(null),
    [copying, setCopying] = useState<Template | null>(null),
    [copyTo, setCopyTo] = useState<string>(""),
    // The server's answer when a template for the whole workspace would
    // carry a space's tags: save without them on confirming.
    [spaceRefs, setSpaceRefs] = useState("");
  const spaceName = (id: string | null | undefined) => spaces.find((sp) => sp.id === id)?.name ?? "";
  // What a template of another space brings into `target`; `run` gets the
  // choices (none needed: at once). Unknown (the lookup failed): reported, not run.
  async function withDependencies(template: Template, target: string | null | undefined, run: (meta?: MetaPlan) => Promise<void>) {
    if (!target || !template.space_id || template.space_id === target || template.shared) return run();
    const deps = await api<{ items: ForeignMeta[] }>("/api/command", { action: "template.dependencies", workspaceId, templateId: template.id, spaceId: target }).catch((e: Error) => {
      onError(e.message);
      return null;
    });
    if (!deps) return;
    if (!deps.items.length) return run();
    setResolving({ items: deps.items, target: spaceName(target), run });
  }
  const [editing, setEditing] = useState<Template | null>(null),
    [removing, setRemoving] = useState<Template | null>(null),
    [purging, setPurging] = useState<Template | null>(null),
    [emptying, setEmptying] = useState(false);
  const load = useCallback((signal?: AbortSignal) =>
    api<Template[]>(`/api/templates?workspace=${workspaceId}`, undefined, {}, signal), [workspaceId]);
  const currentWorkspaceRef = useLiveRef(workspaceId);
  function showItems(next: Template[]) {
    setItems(next);
    setLoading(false);
    onCount?.(next.filter((item) => !item.deleted_at).length);
  }
  useAbortableTask(load, {
    onSuccess: showItems,
    onError: (error) => {
      setLoading(false);
      onError(error.message);
      if (loading) onCount?.(0);
    },
  });
  async function refresh() {
    const next = await load();
    if (currentWorkspaceRef.current === workspaceId) showItems(next);
  }
  async function change(t: Template, action: string, extra: ScopeChange = {}) {
    setBusy(true);
    try {
      await api("/api/command", {
        action,
        workspaceId,
        templateId: t.id,
        version: t.version,
        name: t.name,
        visibility: t.visibility,
        category: t.category || "",
        ...extra,
      });
      await refresh();
      setEditing(null);
      setRemoving(null);
      setPurging(null);
      setCopying(null);
      setSpaceRefs("");
    } catch (e) {
      // For the whole workspace without the space's tags: confirm first.
      if (isSpaceRefsRefusal(e) && !extra.spaceMeta) setSpaceRefs(e.message);
      else onError(errorMessage(e) ?? "");
      await refresh().catch(() => console.warn("Could not refresh saved templates."));
    }
    setBusy(false);
  }
  // Saving the edit dialog: a new scope is sent along, a template moving to
  // another space resolves its space's tags there first.
  function saveEdit(t: Template) {
    const before = items.find((x) => x.id === t.id);
    const next = t.space_id ?? null;
    if ((before?.space_id ?? null) === next) return change(t, "template.update");
    const extra = { spaceId: next, ...(!!spaceRefs && { spaceMeta: "remove" }) };
    if (!next) return change(t, "template.update", extra);
    return withDependencies({ ...t, space_id: before?.space_id ?? null }, next, (meta) => change(t, "template.update", { ...extra, ...(!!meta && { meta }) }));
  }
  function copyTemplate(t: Template) {
    const target = copyTo || null;
    const extra = { spaceId: target, ...(!!spaceRefs && { spaceMeta: "remove" }) };
    if (!target) return change(t, "template.copy", extra);
    return withDependencies(t, target, (meta) => change(t, "template.copy", { ...extra, ...(!!meta && { meta }) }));
  }
  // The content of a template (#461, modules/templates/template-drafts.ts): a draft page
  // to edit, or another page's content in its place.
  const [replacing, setReplacing] = useState<Template | null>(null),
    [replaceWith, setReplaceWith] = useState(""),
    [replaceRefs, setReplaceRefs] = useState("");
  const contentEditable = (t: Template) => !t.shared && ["document", "database", "notebook"].includes(t.kind);
  // Pages that may become the template's content: of its kind, and of its
  // space when it belongs to one.
  const replaceCandidates = (t: Template) => pages.filter((p) => p.kind === t.kind && (!t.space_id || p.space_id === t.space_id));
  async function editContent(t: Template) {
    setBusy(true);
    try {
      const draft = await api<{ id: string }>("/api/command", {
        action: "template.draft",
        workspaceId,
        templateId: t.id,
        // A template of the whole workspace opens in the current space.
        ...(!t.space_id && { spaceId: spaceId || spaces[0]?.id }),
      });
      setEditing(null);
      onOpenDraft?.(draft.id);
    } catch (e) {
      onError(errorMessage(e) ?? "");
    }
    setBusy(false);
  }
  async function replaceContent(t: Template, withoutSpaceMeta = false) {
    const current = items.find((x) => x.id === t.id) ?? t;
    setBusy(true);
    try {
      await api("/api/command", {
        action: "template.content",
        workspaceId,
        templateId: t.id,
        pageId: replaceWith,
        version: current.version,
        ...(withoutSpaceMeta && { spaceMeta: "remove" }),
      });
      await refresh();
      setReplacing(null);
      setReplaceRefs("");
    } catch (e) {
      if (!withoutSpaceMeta && isSpaceRefsRefusal(e)) setReplaceRefs(e.message);
      else onError(errorMessage(e) ?? "");
      await refresh().catch(() => console.warn("Could not refresh saved templates."));
    }
    setBusy(false);
  }
  // The template trash, emptied: only templates this person manages.
  async function emptyTemplates() {
    setBusy(true);
    try {
      await api("/api/command", { action: "trash.empty", workspaceId, scope: "templates" });
      await refresh();
      setEmptying(false);
    } catch (e) {
      onError(errorMessage(e) ?? "");
    }
    setBusy(false);
  }
  const purgeable = items.filter((item) => item.deleted_at && item.can_manage);
  const [search, setSearch] = useState(""),
    [kind, setKind] = useState<"all" | "document" | "database">("all"),
    [category, setCategory] = useState<"all" | TemplateCategory>("all");
  // A space chosen before and gone since (deleted, other workspace): the
  // current one again.
  const filterSpace = scopeFilter === "here" || !spaces.some((sp) => sp.id === scopeFilter) ? spaceId : scopeFilter;
  const shown = items.filter(
    (t) =>
      !!t.deleted_at === deleted &&
      (scopeFilter === "all" || !filterSpace || !t.space_id || t.space_id === filterSpace) &&
      (kind === "all" || t.kind === kind) &&
      (category === "all" || (t.category || "") === category) &&
      t.name.toLocaleLowerCase("de").includes(search.toLocaleLowerCase("de")),
  );
  async function importFile(file: File) {
    setBusy(true);
    try {
      const body = new FormData();
      body.set("workspaceId", workspaceId);
      body.set("file", file);
      const response = await fetch("/api/templates/import", {
        method: "POST",
        body,
      });
      const result = await response.json();
      if (!response.ok) onError(errorMessage(new Error(serverMessage(result.error) || t("Import fehlgeschlagen.", "Import failed."))) ?? "");
      else await refresh();
    } catch (e) {
      onError(errorMessage(e) ?? "");
    }
    setBusy(false);
  }
  return (
    <section className="saved-templates">
      <h3>{t("Deine Vorlagen", "Your templates")}</h3>
      <p className="muted">
        <a href="/templates" target="_blank" rel="noopener">
          {t("Öffentliche Vorlagengalerie öffnen", "Open the public template gallery")}
        </a>
      </p>
      <div className="flex flex-wrap gap-2 mx-0 mt-2 mb-3 [&_:is(select,.fp-select)]:w-auto">
        <input
          type="search"
          className="flex-1 min-w-40"
          aria-label={t("Vorlagen durchsuchen", "Search templates")}
          placeholder={t("Vorlagen suchen …", "Search templates …")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Select
          aria-label={t("Vorlagentyp", "Template type")}
          value={kind}
          onChange={(e) => setKind(templateKind.parse(e.target.value))}
        >
          <option value="all">{t("Alle", "All")}</option>
          <option value="document">{t("Dokumente", "Documents")}</option>
          <option value="database">{t("Datenbanken", "Databases")}</option>
        </Select>
        {spaceId && (
          <Select aria-label={t("Vorlagen welcher Bereiche", "Templates of which spaces")} value={scopeFilter === "all" ? "all" : filterSpace === spaceId ? "here" : scopeFilter} onChange={(e) => setScopeFilter(e.target.value)}>
            <option value="here">{t(`„${spaceName(spaceId)}“ und Arbeitsbereich`, `“${spaceName(spaceId)}” and workspace`)}</option>
            {spaces
              .filter((sp) => sp.id !== spaceId)
              .map((sp) => (
                <option key={sp.id} value={sp.id}>
                  {t(`„${sp.name}“ und Arbeitsbereich`, `“${sp.name}” and workspace`)}
                </option>
              ))}
            <option value="all">{t("Alle Bereiche", "All spaces")}</option>
          </Select>
        )}
        <Select
          aria-label={t("Vorlagenkategorie", "Template category")}
          value={category}
          onChange={(e) => setCategory(categoryFilter.parse(e.target.value))}
        >
          <option value="all">{t("Alle Kategorien", "All categories")}</option>
          {Object.entries(templateCategories).map(([id, label]) => (
            <option key={id} value={id}>
              {t(label)}
            </option>
          ))}
          <option value="">{t("Ohne Kategorie", "No category")}</option>
        </Select>
        {canCreate && (
          <label className="button compact">
            {t("Vorlage importieren", "Import template")}
            <input
              type="file"
              accept={marketplace ? `.zip,${PACKAGE_EXTENSION},application/zip` : ".zip,application/zip"}
              hidden
              aria-label={t("Vorlagendatei importieren", "Import template file")}
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                // A marketplace package (.flowplan-template): the preview first.
                if (file && marketplace && file.name.toLowerCase().endsWith(PACKAGE_EXTENSION)) openTemplateFile(file);
                else if (file) return importFile(file);
              }}
            />
          </label>
        )}
      </div>
      <label className="checkbox-label">
        <input
          type="checkbox"
          checked={deleted}
          onChange={(e) => setDeleted(e.target.checked)}
        />
        {t("Vorlagen-Papierkorb (", "Template trash (")}{items.filter((item) => item.deleted_at).length})
      </label>
      {deleted && (
        <div className="trash-toolbar flex flex-wrap items-center justify-between gap-y-fixed-8 gap-x-fixed-12 mb-fixed-20">
          <p className="muted">
            {trashDays > 0
              ? t(`Vorlagen im Papierkorb werden nach ${trashDays} Tagen endgültig gelöscht.`, `Templates in the trash are deleted permanently after ${trashDays} days.`)
              : t("Vorlagen bleiben im Papierkorb, bis er geleert wird.", "Templates stay in the trash until it is emptied.")}
          </p>
          {purgeable.length > 0 && (
            <button className="button danger compact" disabled={busy} onClick={() => setEmptying(true)}>
              {t("Vorlagen-Papierkorb leeren", "Empty template trash")}
            </button>
          )}
        </div>
      )}
      {loading ? (
        <p className="muted">{t("Vorlagen werden geladen …", "Loading templates …")}</p>
      ) : shown.length === 0 ? (
        <p className="muted">
          {deleted
            ? t("Keine gelöschten Vorlagen.", "No deleted templates.")
            : t("Noch keine gespeicherten Vorlagen.", "No saved templates yet.")}
        </p>
      ) : (
        shown.map((template) => (
          <div className="utility-row flex items-center saved-template-row flex-wrap gap-2.5" key={template.id}>
            <PageIcon name={template.icon || (template.kind === "database" ? "table" : "file")} />
            <div className="flex-1 min-w-30 wrap-anywhere">
              <strong>{template.name}</strong>
              <small className="block mt-1 text-muted-foreground">
                {template.shared
                  ? t("Instanzvorlage", "Instance template")
                  : visibilityLabels[template.visibility] ||
                    visibilityLabels.workspace}
                {template.category && ` · ${t(templateCategories[template.category])}`}
              </small>
              {!template.shared && <ScopeBadge spaceId={template.space_id} spaces={spaces} />}
            </div>
            <div className="no-select flex flex-wrap gap-1.5 phone-sheet:w-full phone-sheet:pl-7">
              {!deleted && (
                <button
                  className="button compact"
                  disabled={busy || !canCreate}
                  onClick={async () => {
                    setBusy(true);
                    const work = async () => {
                      await withDependencies(template, spaceId, (meta) => onUse(template, meta));
                    };
                    await work().finally(() => {
                      setBusy(false);
                    });
                  }}
                >
                  {t("Verwenden", "Use")}
                </button>
              )}
              {!deleted && (
                <a
                  className="button compact"
                  aria-label={t(`${template.name} exportieren`, `Export ${template.name}`)}
                  href={`/api/templates/${template.id}/export?workspace=${workspaceId}`}
                  download
                >
                  {t("Exportieren", "Export")}
                </a>
              )}
              {template.can_manage &&
                (deleted ? (
                  <>
                    <button
                      className="button compact"
                      disabled={busy}
                      onClick={() => change(template, "template.restore")}
                    >
                      {t("Wiederherstellen", "Restore")}
                    </button>
                    <button
                      className="button compact danger"
                      aria-label={t(`${template.name} endgültig löschen`, `Delete ${template.name} permanently`)}
                      disabled={busy}
                      onClick={() => setPurging(template)}
                    >
                      {t("Endgültig löschen", "Delete permanently")}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className="button compact"
                      aria-label={t(`${template.name} in einen Bereich kopieren`, `Copy ${template.name} to a space`)}
                      disabled={busy}
                      onClick={() => {
                        setSpaceRefs("");
                        setCopyTo(spaceId && spaceId !== template.space_id ? spaceId : "");
                        setCopying(template);
                      }}
                    >
                      {t("Kopieren", "Copy")}
                    </button>
                    {(template.kind === "document" || template.kind === "database") && (
                      <PublishButton
                        config={marketplace}
                        source={{ kind: template.kind, workspaceId, id: template.id, title: template.name }}
                        label={t("Im Marketplace veröffentlichen …", "Publish to the marketplace …")}
                      />
                    )}
                    <button
                      className="button compact"
                      aria-label={t(`${template.name} bearbeiten`, `Edit ${template.name}`)}
                      disabled={busy}
                      onClick={() => {
                        setSpaceRefs("");
                        setEditing({ ...template });
                      }}
                    >
                      {t("Bearbeiten", "Edit")}
                    </button>
                    <button
                      className="button compact danger"
                      aria-label={t(`${template.name} löschen`, `Delete ${template.name}`)}
                      disabled={busy}
                      onClick={() => setRemoving(template)}
                    >
                      {t("Löschen", "Delete")}
                    </button>
                  </>
                ))}
            </div>
          </div>
        ))
      )}
      <Modal sheet
        open={!!editing}
        onClose={() => !busy && setEditing(null)}
        title={t("Vorlage bearbeiten", "Edit template")}
      >
        {editing && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              return saveEdit(editing);
            }}
          >
            <label>
              {t("Name", "Name")}
              <input
                required
                maxLength={500}
                value={editing.name}
                onChange={(e) =>
                  setEditing({ ...editing, name: e.target.value })
                }
              />
            </label>
            <label>
              {t("Kategorie", "Category")}
              <Select
                value={editing.category || ""}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    category: templateCategory.parse(e.target.value),
                  })
                }
              >
                <option value="">{t("Ohne Kategorie", "No category")}</option>
                {Object.entries(templateCategories).map(([id, label]) => (
                  <option key={id} value={id}>
                    {t(label)}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              {t("Sichtbar für", "Visible to")}
              <Select
                value={editing.visibility}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    visibility: templateVisibility.parse(e.target.value),
                  })
                }
              >
                <option value="private">{visibilityLabels.private}</option>
                <option value="workspace">{visibilityLabels.workspace}</option>
                {(isAdmin || editing.visibility === "instance") && (
                  <option value="instance" disabled={!isAdmin}>
                    {visibilityLabels.instance} (Admin)
                  </option>
                )}
                {(isAdmin || editing.visibility === "public") && (
                  <option value="public" disabled={!isAdmin}>
                    {visibilityLabels.public} {t("– auch ohne Anmeldung (Admin)", "– also without signing in (admin)")}
                  </option>
                )}
              </Select>
            </label>
            {!forAllWorkspaces(editing.visibility) && (
              <label>
                {t("Gilt", "Applies")}
                <Select
                  value={editing.space_id ?? ""}
                  onChange={(e) => {
                    setSpaceRefs("");
                    setEditing({ ...editing, space_id: e.target.value || null });
                  }}
                >
                  <option value="" disabled={editing.visibility === "workspace" && !manageWorkspace && !!editing.space_id}>
                    {t("Im ganzen Arbeitsbereich", "In the whole workspace")}
                  </option>
                  {spaces.map((sp) => (
                    <option key={sp.id} value={sp.id}>
                      {t(`Nur im Bereich „${sp.name}“`, `Only in the space “${sp.name}”`)}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            {spaceRefs && (
              <p className="callout" role="alert">
                {spaceRefs} {t("Beim Speichern werden sie aus der Vorlage genommen.", "Saving takes them out of the template.")}
              </p>
            )}
            <p className="muted">
              {t("Gespeicherte Inhalte und Anhänge bleiben erhalten. Bereits erstellte Seiten werden nicht verändert.", "Saved content and attachments are kept. Pages already created are not changed.")}
            </p>
            <button
              className="button primary"
              disabled={busy || !editing.name.trim()}
            >
              {t("Änderungen speichern", "Save changes")}
            </button>
          </form>
        )}
        {editing && contentEditable(editing) && (
          <section className="display-grid gap-2 mt-4.5 pt-3.5 border-t border-t-border" aria-labelledby="template-content-heading">
            <h4 id="template-content-heading" className="m-0 text-base">{t("Inhalt", "Content")}</h4>
            <p className="muted m-0">
              {t(
                "Bearbeite den Inhalt in einem Entwurf, den nur du siehst, und speichere ihn mit „Vorlage speichern“ – oder nimm den Inhalt einer Seite. Bereits erstellte Seiten werden nicht verändert.",
                "Edit the content in a draft only you see and save it with “Save template” – or take a page's content. Pages already created are not changed.",
              )}
            </p>
            <div className="no-select flex flex-wrap gap-1.5 phone-sheet:w-full phone-sheet:pl-7">
              <button type="button" className="button compact" disabled={busy || !onOpenDraft} onClick={() => editContent(editing)}>
                {t("Inhalt bearbeiten", "Edit content")}
              </button>
              <button
                type="button"
                className="button compact"
                disabled={busy || !replaceCandidates(editing).length}
                onClick={() => {
                  setReplaceRefs("");
                  setReplaceWith(replaceCandidates(editing)[0]?.id ?? "");
                  setReplacing(editing);
                  setEditing(null);
                }}
              >
                {t("Aus Seite ersetzen …", "Replace from page …")}
              </button>
            </div>
          </section>
        )}
      </Modal>
      <Modal sheet open={!!replacing} onClose={() => !busy && setReplacing(null)} title={t("Inhalt aus Seite ersetzen", "Replace content from page")}>
        {replacing && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              return replaceContent(replacing, !!replaceRefs);
            }}
          >
            <label>
              {t("Seite", "Page")}
              <Select value={replaceWith} onChange={(e) => {
                setReplaceRefs("");
                setReplaceWith(e.target.value);
              }}>
                {replaceCandidates(replacing).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title || t("Ohne Titel", "Untitled")}
                  </option>
                ))}
              </Select>
            </label>
            <p>
              {t(
                `Der Inhalt von „${replacing.name}“ wird durch den Inhalt dieser Seite ersetzt – Text, Anhänge, Tags und Eigenschaften, bei Datenbanken auch Ansichten und Einträge. Die Seite selbst bleibt, wie sie ist. Bereits erstellte Seiten werden nicht verändert.`,
                `The content of “${replacing.name}” is replaced by this page's content – text, attachments, tags and properties, for databases also views and records. The page itself stays as it is. Pages already created are not changed.`,
              )}
            </p>
            {replaceRefs && (
              <p className="callout" role="alert">
                {replaceRefs} {t("Beim Ersetzen werden sie aus der Vorlage genommen.", "Replacing takes them out of the template.")}
              </p>
            )}
            <div className="modal-actions">
              <button type="button" className="button" disabled={busy} onClick={() => setReplacing(null)}>
                {t("Abbrechen", "Cancel")}
              </button>
              <button className="button danger" disabled={busy || !replaceWith}>
                {t("Inhalt ersetzen", "Replace content")}
              </button>
            </div>
          </form>
        )}
      </Modal>
      <Modal sheet open={!!copying} onClose={() => !busy && setCopying(null)} title={t("Vorlage kopieren", "Copy template")}>
        {copying && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              return copyTemplate(copying);
            }}
          >
            <label>
              {t("Kopie gilt", "The copy applies")}
              <Select
                value={copyTo}
                onChange={(e) => {
                  setSpaceRefs("");
                  setCopyTo(e.target.value);
                }}
              >
                {manageWorkspace && <option value="">{t("Im ganzen Arbeitsbereich", "In the whole workspace")}</option>}
                {spaces.map((sp) => (
                  <option key={sp.id} value={sp.id}>
                    {t(`Nur im Bereich „${sp.name}“`, `Only in the space “${sp.name}”`)}
                  </option>
                ))}
              </Select>
            </label>
            <p className="muted">
              {t(
                "Tags und Eigenschaften des Bereichs der Vorlage werden im Zielbereich zugeordnet oder kopiert – du wählst gleich, wie.",
                "Tags and properties of the template's space are mapped or copied in the target space – you choose how next.",
              )}
            </p>
            {spaceRefs && (
              <p className="callout" role="alert">
                {spaceRefs} {t("Beim Kopieren werden sie aus der Vorlage genommen.", "Copying takes them out of the template.")}
              </p>
            )}
            <button className="button primary" disabled={busy || (!copyTo && !manageWorkspace)}>
              {t("Kopieren", "Copy")}
            </button>
          </form>
        )}
      </Modal>
      {resolving && (
        <MetaResolveDialog
          open
          title={t("Tags und Eigenschaften der Vorlage", "The template's tags and properties")}
          intro={t(
            `Die Vorlage stammt aus einem anderen Bereich und bringt Tags und Eigenschaften mit, die in „${resolving.target}“ nicht gelten. Wähle, was daraus wird.`,
            `The template comes from another space and brings tags and properties that do not apply in “${resolving.target}”. Choose what they become.`,
          )}
          items={resolving.items}
          target={resolving.target}
          confirm={t("Weiter", "Continue")}
          onClose={() => setResolving(null)}
          onConfirm={async (plan) => {
            const run = resolving.run;
            setResolving(null);
            setBusy(true);
            const work = async () => {
              await run(plan);
            };
            await work().finally(() => {
              setBusy(false);
            });
          }}
        />
      )}
      <Modal sheet
        open={!!removing}
        onClose={() => !busy && setRemoving(null)}
        title={t("Vorlage löschen", "Delete template")}
      >
        <p>
          {t(`„${removing?.name ?? ""}“ in den Vorlagen-Papierkorb verschieben? Die Vorlage kann wiederhergestellt werden. Bereits erstellte Seiten bleiben erhalten.`, `Move “${removing?.name ?? ""}” to the template trash? The template can be restored. Pages already created are kept.`)}
        </p>
        <button
          className="button danger"
          disabled={busy}
          onClick={() => removing && change(removing, "template.delete")}
        >
          {t("In den Papierkorb", "Move to trash")}
        </button>
      </Modal>
      <Modal sheet
        open={!!purging}
        onClose={() => !busy && setPurging(null)}
        title={t("Vorlage endgültig löschen", "Delete template permanently")}
      >
        <p>
          {t(`„${purging?.name ?? ""}“ endgültig löschen? Die Vorlage und ihre Dateien werden gelöscht; bereits erstellte Seiten bleiben erhalten. Das kann nicht rückgängig gemacht werden.`, `Delete “${purging?.name ?? ""}” permanently? The template and its files are deleted; pages already created are kept. This cannot be undone.`)}
        </p>
        <div className="modal-actions">
          <button className="button" disabled={busy} onClick={() => setPurging(null)}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button
            className="button danger"
            disabled={busy}
            onClick={() => purging && change(purging, "template.purge")}
          >
            {t("Endgültig löschen", "Delete permanently")}
          </button>
        </div>
      </Modal>
      <Modal sheet
        open={emptying}
        onClose={() => !busy && setEmptying(false)}
        title={t("Vorlagen-Papierkorb leeren", "Empty template trash")}
      >
        <p>
          {purgeable.length === 1
            ? t("1 Vorlage endgültig löschen?", "Delete 1 template permanently?")
            : t(`${purgeable.length} Vorlagen endgültig löschen?`, `Delete ${purgeable.length} templates permanently?`)}{" "}
          {t("Nur Vorlagen, die du verwalten darfst. Das kann nicht rückgängig gemacht werden.", "Only templates you may manage. This cannot be undone.")}
        </p>
        <div className="modal-actions">
          <button className="button" disabled={busy} onClick={() => setEmptying(false)}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button danger" disabled={busy} onClick={emptyTemplates}>
            {t("Vorlagen-Papierkorb leeren", "Empty template trash")}
          </button>
        </div>
      </Modal>
    </section>
  );
}
