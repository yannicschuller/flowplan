"use client";
import { AiBlockToggle } from "@/modules/ai/ui/ai-settings";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { SpaceAppearance } from "@/modules/workspaces/ui/space-appearance";
import { SpaceGitExport } from "@/modules/import-export/ui/space-git-export";
import { useId, useState } from "react";
import { BookOpen, GearSix, PaintBrush, Trash, UsersThree } from "@phosphor-icons/react";
import { ChoiceCards, SettingsBlock, SettingsDialog, SettingsFooter, SettingsGroup, SettingsRow, SettingsSection, SettingsToggle, type SettingsSectionItem } from "@/modules/settings-kit/ui/settings-dialog";
import dynamic from "@/modules/ui/ui/lazy-view";
import { flushOpenDocuments } from "@/modules/document-model/document-flush";
import type { Space } from "@/modules/shared/types";
import { errorMessage } from "@/modules/platform/error-message";
import { spacePageModeOf, spacePageModeSchema, type SpacePageMode } from "@/modules/shared/page-mode";
import { ownLibrary } from "@/modules/workspaces/workspace-navigation";
import { api } from "@/modules/ui/ui/ui";
// "Wer hat Zugriff" (#816), for workspace owners: loaded with the dialog.
const SpaceAccess = dynamic(() => import("@/modules/workspaces/ui/space-access"), { ssr: false });
// The protection password of protected pages (#950): loaded with the dialog.
const SpaceProtection = dynamic(() => import("@/modules/documents/ui/space-protection"), { ssr: false });
type ManageSection = "general" | "access" | "appearance" | "reading";
export function SpaceManager({
  space,
  purge = false,
  remove = false,
  counts,
  manageAccess = false,
  parentName,
  pages = [],
  onClose,
  onDone,
}: {
  space: Space;
  // A sub-space (#818): the name of the space it sits in, and its pages
  // to choose the overview page from.
  parentName?: string;
  pages?: { id: string; title: string }[];
  // Whether the caller may change who has access (workspace owners,
  // grant.set): shows "Wer hat Zugriff".
  manageAccess?: boolean;
  purge?: boolean;
  // Opens straight at deleting (a sub-space's "Löschen" in the sidebar, #909).
  remove?: boolean;
  // Pages and journal days of the space (bootstrap pageCounts).
  counts?: { pages: number; days: number };
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const t = useT();
  const [removing, setRemoving] = useState(purge || remove),
    [duplicating, setDuplicating] = useState(false),
    [icon, setIcon] = useState(space.icon),
    [color, setColor] = useState(space.icon_color || "none"),
    [name, setName] = useState(space.name),
    [visibility, setVisibility] = useState(space.visibility),
    // The space's own choice, also while the workspace shows every space
    // as a library (#564: then `own_library`).
    [library, setLibrary] = useState(ownLibrary(space)),
    // "Seiten in diesem Bereich öffnen zum" (#938, modules/shared/page-mode.ts).
    [pageMode, setPageMode] = useState<SpacePageMode>(spacePageModeOf(space.page_mode) ?? "personal"),
    [confirmation, setConfirmation] = useState(""),
    // A sub-space's overview page and where its pages go when it is deleted.
    [description, setDescription] = useState(space.description ?? ""),
    [overview, setOverview] = useState(space.overview || "wiki"),
    [overviewPage, setOverviewPage] = useState(space.overview_page || pages[0]?.id || ""),
    [pagesTo, setPagesTo] = useState<"trash" | "parent">("parent"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [section, setSection] = useState<ManageSection>("general");
  const formId = useId();
  const sub = !!space.parent_id;
  // The choice of who sees the space: a sub-space's two cards, a space's select.
  const visibilityCards = (
    <ChoiceCards
      name="subspace-visibility"
      label={t("Wer hat Zugriff?", "Who has access?")}
      value={visibility === "private" ? "private" : "team"}
      disabled={busy}
      onPick={(value) => setVisibility(value)}
      options={[
        {
          value: "team",
          title: t(`Wie „${parentName ?? ""}“`, `Like “${parentName ?? ""}”`),
          hint: t("Alle, die den übergeordneten Bereich sehen – Änderungen dort gelten auch hier", "Everyone who sees the parent space – changes there apply here too"),
        },
        {
          value: "private",
          title: t("Eigene Rechte", "Own access"),
          hint: t(
            `Nur die unten Genannten – auch wer „${parentName ?? ""}“ sieht, sieht „${space.name}“ nicht`,
            `Only those listed below – even someone who sees “${parentName ?? ""}” does not see “${space.name}”`,
          ),
        },
      ]}
    />
  );
  const visibilitySelect = (
    <Select aria-label={t("Sichtbarkeit", "Visibility")} value={visibility} onChange={(event) => {
      const value = event.target.value;
      if (value === "team" || value === "private") setVisibility(value);
    }} disabled={busy}>
      <option value="team">{t("Gesamtes Team", "Whole team")}</option>
      <option value="private">{t("Nur Berechtigte", "Only people with access")}</option>
    </Select>
  );
  const title = purge
    ? t("Bereich endgültig löschen", "Delete space permanently")
    : removing
      ? sub
        ? t("Unterbereich löschen", "Delete sub-space")
        : t("Bereich in den Papierkorb verschieben", "Move space to trash")
      : duplicating
        ? t("Bereich duplizieren", "Duplicate space")
        : sub
          ? t(`Unterbereich „${space.name}“`, `Sub-space “${space.name}”`)
          : t("Bereich verwalten", "Manage space");
  async function submit() {
    setBusy(true);
    setError("");
    try {
      if ((removing && !purge) || duplicating) await flushOpenDocuments();
      await api("/api/command", {
        action: duplicating ? "space.duplicate" : purge ? "space.purge" : removing ? "space.delete" : "space.update",
        spaceId: space.id,
        version: space.version || 1,
        name: name.trim(),
        private: visibility === "private",
        visibility,
        icon,
        iconColor: color,
        library,
        ...(!removing && !duplicating && { pageMode }),
        confirmName: confirmation,
        ...(sub && removing && !purge && { pagesTo }),
      });
      // The overview of a sub-space (#818), when changed.
      if (sub && !removing && !duplicating && (description !== (space.description ?? "") || overview !== (space.overview || "wiki") || (overview === "page" && overviewPage !== space.overview_page)))
        await api("/api/command", { action: "space.overview", spaceId: space.id, description, overview, ...(overview === "page" && { overviewPage }) });
      await onDone();
      onClose();
    } catch (error) {
      setError(errorMessage(error) ?? "");
    } finally {
      setBusy(false);
    }
  }
  const managing = !removing && !duplicating;
  const sections: SettingsSectionItem<ManageSection>[] = [
    { id: "general", label: t("Allgemein", "General"), icon: GearSix },
    { id: "access", label: t("Zugriff", "Access"), icon: UsersThree },
    { id: "appearance", label: t("Aussehen", "Appearance"), icon: PaintBrush },
    { id: "reading", label: sub ? t("Lesen", "Reading") : t("Lesen und Bibliothek", "Reading and library"), icon: BookOpen },
  ];
  const countText = counts
    ? counts.days
      ? t(`${counts.pages} Seiten · ${counts.days} Journaltage`, `${counts.pages} pages · ${counts.days} journal days`)
      : counts.pages === 1
        ? t("1 Seite", "1 page")
        : t(`${counts.pages} Seiten`, `${counts.pages} pages`)
    : undefined;
  const nameField = <input id={`${formId}-name`} autoFocus required maxLength={500} value={name} onChange={(event) => setName(event.target.value)} disabled={busy} />;
  const footer = (
    <SettingsFooter>
      <button type="button" className="button" disabled={busy} onClick={onClose}>
        {t("Abbrechen", "Cancel")}
      </button>
      <button className={`button ${removing ? "danger" : "primary"}`} disabled={busy || (removing ? confirmation !== space.name : !name.trim())}>
        {busy
          ? t("Wird gespeichert …", "Saving …")
          : purge
            ? t("Endgültig löschen", "Delete permanently")
            : removing
              ? t("In den Papierkorb", "Move to trash")
              : duplicating
                ? t("Kopie erstellen", "Create copy")
                : t("Speichern", "Save")}
      </button>
    </SettingsFooter>
  );
  const errorLine = error && (
    <p role="alert" className="lifecycle-error text-danger wrap-anywhere">
      {error}
    </p>
  );
  return (
    <SettingsDialog
      title={title}
      subtitle={countText}
      onClose={() => {
        if (!busy) onClose();
      }}
      className="space-manager"
      sections={managing ? sections : undefined}
      section={section}
      onSection={setSection}
      onSubmit={(event) => {
        event.preventDefault();
        return submit();
      }}
      footer={footer}
    >
      {removing ? (
        <>
          <p>
            <strong>{space.name}</strong>
          </p>
          {sub && !purge && counts && counts.pages > 0 && (
            <fieldset className="subspace-access-choice flex flex-col gap-fixed-8 m-[theme(--spacing-fixed-12)_0] p-[0] [border:0]">
              <legend>{t("Wohin mit den Seiten?", "Where should the pages go?")}</legend>
              <label className={`subspace-access-option${pagesTo === "parent" ? " chosen" : ""}`}>
                <input type="radio" name="subspace-pages" checked={pagesTo === "parent"} onChange={() => setPagesTo("parent")} disabled={busy} />
                <span>
                  <strong>{t(`Nach „${parentName ?? ""}“ verschieben`, `Move to “${parentName ?? ""}”`)}</strong>
                  <small>
                    {t("Seiten und Unterbereiche bleiben erhalten und bekommen die Rechte des übergeordneten Bereichs.", "Pages and sub-spaces stay and get the access of the parent space.")}
                  </small>
                </span>
              </label>
              <label className={`subspace-access-option${pagesTo === "trash" ? " chosen" : ""}`}>
                <input type="radio" name="subspace-pages" checked={pagesTo === "trash"} onChange={() => setPagesTo("trash")} disabled={busy} />
                <span>
                  <strong>{t("Mit in den Papierkorb", "Into the trash too")}</strong>
                  <small>{t("Der Unterbereich lässt sich mit allem darin wiederherstellen.", "The sub-space can be restored with everything in it.")}</small>
                </span>
              </label>
            </fieldset>
          )}
          <p>
            {sub && !purge && pagesTo === "parent" && counts && counts.pages > 0
              ? t("Der leere Unterbereich kommt in den Papierkorb.", "The empty sub-space goes to the trash.")
              : purge
                ? t(
                    "Alle Seiten, Einträge und Anhänge dieses Bereichs werden dauerhaft gelöscht. Das kann nicht rückgängig gemacht werden.",
                    "All pages, records and attachments of this space are deleted permanently. This cannot be undone.",
                  )
                : t(
                    "Alle Seiten dieses Bereichs werden in den Papierkorb verschoben. Der Bereich kann wiederhergestellt werden. Öffentliche Seiten, Freigabelinks und Formulare werden deaktiviert und bei der Wiederherstellung nicht erneut freigegeben.",
                    "All pages of this space move to the trash. The space can be restored. Public pages, share links and forms are switched off and not shared again when restoring.",
                  )}
          </p>
          <label>
            {t("Bereichsname zur Bestätigung", "Space name to confirm")}
            <input autoFocus value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" disabled={busy} />
          </label>
          {errorLine}
        </>
      ) : duplicating ? (
        <>
          <p>
            {t(
              "Alle aktiven Seiten, Datenbanken, Einträge und Anhänge werden als unabhängige Kopien angelegt. Interne Links bleiben innerhalb der Kopie verbunden. Kommentare, Verlauf, Freigaben und Papierkorb werden nicht übernommen; kopierte Formulare sind zunächst deaktiviert.",
              "All active pages, databases, records and attachments are created as independent copies. Internal links stay connected within the copy. Comments, history, shares and trash are not copied; copied forms start switched off.",
            )}
          </p>
          <label>
            {t("Name", "Name")}
            <input autoFocus required maxLength={500} value={name} onChange={(event) => setName(event.target.value)} disabled={busy} />
          </label>
          {sub ? (
            visibilityCards
          ) : (
            <label>
              {t("Sichtbarkeit", "Visibility")}
              {visibilitySelect}
            </label>
          )}
          {errorLine}
        </>
      ) : (
        <>
          {section === "general" && (
            <SettingsSection title={t("Allgemein", "General")} hint={t("Wie der Bereich heißt und was sich mit ihm machen lässt.", "What the space is called and what can be done with it.")}>
              {errorLine}
              <SettingsGroup title={sub ? t("Name und Übersicht", "Name and overview") : undefined}>
                <SettingsRow label={t("Name", "Name")} htmlFor={`${formId}-name`} wide>
                  {nameField}
                </SettingsRow>
                {sub && (
                  <>
                    <SettingsRow label={t("Beschreibung", "Description")} htmlFor={`${formId}-description`} wide>
                      <textarea id={`${formId}-description`} rows={2} maxLength={2000} value={description} disabled={busy} onChange={(event) => setDescription(event.target.value)} />
                    </SettingsRow>
                    <SettingsBlock>
                      <fieldset className="subspace-overview-choice m-[theme(--spacing-fixed-12)_0_0] p-[0] [border:0]">
                        <legend>{t("Übersichtsseite", "Overview page")}</legend>
                        {(
                          [
                            ["wiki", t("Wiki-Startseite", "Wiki home")],
                            ["cards", t("Karten", "Cards")],
                            ["list", t("Liste", "List")],
                            ["page", t("Eigene Seite", "Own page")],
                          ] as const
                        ).map(([key, label]) => (
                          <button key={key} type="button" className="chip" aria-pressed={overview === key} disabled={busy || (key === "page" && !pages.length)} onClick={() => setOverview(key)}>
                            {label}
                          </button>
                        ))}
                      </fieldset>
                    </SettingsBlock>
                    {overview === "page" && (
                      <SettingsRow label={t("Seite als Übersicht", "Page as overview")}>
                        <Select aria-label={t("Seite als Übersicht", "Page as overview")} value={overviewPage} disabled={busy} onChange={(event) => setOverviewPage(event.target.value)}>
                          {pages.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.title || t("Ohne Titel", "Untitled")}
                            </option>
                          ))}
                        </Select>
                      </SettingsRow>
                    )}
                  </>
                )}
              </SettingsGroup>
              <SettingsGroup className="sd-embed">
                <SettingsBlock>
                  <SpaceGitExport spaceId={space.id} onError={setError} />
                </SettingsBlock>
              </SettingsGroup>
              <SettingsGroup labelled title={t("Weitere Aktionen", "More actions")}>
                <SettingsRow
                  label={t("Inhaltspflege", "Content upkeep")}
                  hint={t("Seiten, die lange niemand bearbeitet hat, ohne Besitzer oder mit überfälliger Prüfung.", "Pages nobody edited for long, without an owner or with an overdue review.")}
                >
                  {/* The space's content upkeep (#806, modules/documents/ui/content-manager.tsx). */}
                  <button
                    type="button"
                    className="button"
                    disabled={busy}
                    onClick={() => {
                      onClose();
                      window.dispatchEvent(new CustomEvent("flowplan:content-manager", { detail: { spaceId: space.id } }));
                    }}
                  >
                    {t("Inhaltspflege …", "Content upkeep …")}
                  </button>
                </SettingsRow>
                <SettingsRow
                  label={t("Bereich duplizieren", "Duplicate space")}
                  hint={t("Eine unabhängige Kopie mit allen Seiten, Datenbanken und Anhängen.", "An independent copy with all pages, databases and attachments.")}
                >
                  <button
                    type="button"
                    className="button"
                    disabled={busy}
                    onClick={() => {
                      setDuplicating(true);
                      setName(`${space.name.slice(0, 492)} (Kopie)`);
                      setVisibility("private");
                    }}
                  >
                    {t("Bereich duplizieren", "Duplicate space")}
                  </button>
                </SettingsRow>
              </SettingsGroup>
              <SettingsGroup title={t("Gefahrenzone", "Danger zone")} danger>
                <SettingsRow
                  label={sub ? t("Unterbereich löschen", "Delete sub-space") : t("Bereich löschen", "Delete space")}
                  hint={t("Mit allen Seiten in den Papierkorb – von dort lässt er sich wiederherstellen.", "Into the trash with all its pages – it can be restored from there.")}
                >
                  <button type="button" className="button sd-danger-button" onClick={() => setRemoving(true)} disabled={busy}>
                    <Trash size={15} aria-hidden="true" />
                    {sub ? t("Unterbereich löschen", "Delete sub-space") : t("Bereich löschen", "Delete space")}
                  </button>
                </SettingsRow>
              </SettingsGroup>
            </SettingsSection>
          )}
          {section === "access" && (
            <SettingsSection
              title={t("Zugriff", "Access")}
              hint={t("Wer den Bereich sieht, der Schutz seiner Seiten und was KI darin darf.", "Who sees the space, the protection of its pages and what AI may do in it.")}
            >
              {errorLine}
              {sub ? (
                <SettingsGroup title={t("Wer hat Zugriff?", "Who has access?")}>
                  <SettingsBlock>{visibilityCards}</SettingsBlock>
                  {visibility === "private" && space.visibility !== "private" && (
                    <SettingsBlock>
                      <p className="muted">{t("Nach dem Speichern fügst du hier Personen und Gruppen hinzu.", "After saving you add people and groups here.")}</p>
                    </SettingsBlock>
                  )}
                </SettingsGroup>
              ) : (
                <SettingsGroup>
                  <SettingsRow label={t("Sichtbarkeit", "Visibility")}>{visibilitySelect}</SettingsRow>
                </SettingsGroup>
              )}
              {((sub && visibility === "private" && space.visibility === "private") || (!sub && manageAccess)) && (
                <SettingsGroup className="sd-embed">
                  <SettingsBlock>
                    {sub ? (
                      <SpaceAccess spaceId={space.id} spaceName={space.name} visibility="private" onError={setError} />
                    ) : (
                      <SpaceAccess spaceId={space.id} spaceName={space.name} visibility={visibility === "private" ? "private" : "team"} onError={setError} />
                    )}
                  </SettingsBlock>
                </SettingsGroup>
              )}
              <SettingsGroup className="sd-embed">
                <SettingsBlock>
                  <SpaceProtection spaceId={space.id} onError={setError} />
                </SettingsBlock>
              </SettingsGroup>
              <SettingsGroup className="sd-embed">
                <SettingsBlock>
                  <AiBlockToggle targetId={space.id} kind="space" onError={setError} />
                </SettingsBlock>
              </SettingsGroup>
            </SettingsSection>
          )}
          {section === "appearance" && (
            <SettingsSection title={t("Aussehen", "Appearance")} hint={t("Wie der Bereich in der Seitenleiste aussieht.", "How the space looks in the sidebar.")}>
              {errorLine}
              <SettingsGroup className="sd-embed">
                <SettingsBlock>
                  <SpaceAppearance
                    icon={icon}
                    color={color}
                    disabled={busy}
                    onChange={(nextIcon, nextColor) => {
                      setIcon(nextIcon);
                      setColor(nextColor);
                    }}
                  />
                </SettingsBlock>
              </SettingsGroup>
            </SettingsSection>
          )}
          {section === "reading" && (
            <SettingsSection
              title={sub ? t("Lesen", "Reading") : t("Lesen und Bibliothek", "Reading and library")}
              hint={t("Wie Seiten in diesem Bereich öffnen und wie er in der Seitenleiste steht.", "How pages in this space open and how it shows in the sidebar.")}
            >
              {errorLine}
              {!sub && (
                // "Als Bibliothek anzeigen" (#329, modules/document-model/library.ts).
                <SettingsGroup title={t("Bibliothek", "Library")}>
                  <SettingsToggle
                    label={t("Als Bibliothek anzeigen", "Show as library")}
                    checked={library}
                    disabled={busy}
                    onChange={setLibrary}
                    hint={
                      <>
                        {t(
                          "Seiten oben im Bereich werden zu Büchern, ihre Unterseiten zu Kapiteln. In der Seitenleiste steht dann nur „Bibliothek öffnen“ – der Seitenbaum bleibt aufklappbar.",
                          "Pages at the top of the space become books, their sub-pages chapters. The sidebar then shows just “Open library” – the page tree can still be expanded.",
                        )}
                        {space.own_library !== undefined && (
                          <span className="space-library-workspace">
                            {t(
                              "Der Arbeitsbereich zeigt gerade alle Bereiche als Bibliothek. Deine Wahl hier gilt, sobald das ausgeschaltet ist.",
                              "The workspace currently shows every space as a library. Your choice here applies once that is switched off.",
                            )}
                          </span>
                        )}
                      </>
                    }
                  />
                </SettingsGroup>
              )}
              <SettingsGroup title={t("Seiten öffnen", "Opening pages")}>
                <SettingsRow
                  label={t("Seiten in diesem Bereich öffnen zum", "Open pages in this space for")}
                  hint={t(
                    "Für alle, die hier bearbeiten dürfen. „Lesen“ passt zu einem Wiki: Dokumente und Einträge öffnen im Lesemodus, der Lesemodus-Knopf schaltet zum Bearbeiten. Neu angelegte Seiten öffnen zum Bearbeiten.",
                    "For everyone who may edit here. “Reading” suits a wiki: documents and records open in reading mode, the reading mode button switches to editing. Newly created pages open for editing.",
                  )}
                  wide
                >
                  <Select
                    aria-label={t("Seiten in diesem Bereich öffnen zum", "Open pages in this space for")}
                    value={pageMode}
                    disabled={busy}
                    onChange={(event) => {
                      const mode = spacePageModeSchema.safeParse(event.target.value);
                      if (mode.success) setPageMode(mode.data);
                    }}
                  >
                    <option value="personal">{t("Wie in den persönlichen Einstellungen", "As in the personal settings")}</option>
                    <option value="read">{t("Lesen", "Reading")}</option>
                    <option value="edit">{t("Bearbeiten", "Editing")}</option>
                  </Select>
                </SettingsRow>
              </SettingsGroup>
            </SettingsSection>
          )}
        </>
      )}
    </SettingsDialog>
  );
}
