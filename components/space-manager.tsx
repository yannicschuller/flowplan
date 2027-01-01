"use client";
import { AiBlockToggle } from "./ai-settings";
import { useT } from "./i18n";
import { Select } from "./select";
import { SpaceAppearance } from "./space-appearance";
import { SpaceGitExport } from "./space-git-export";
import { SpaceParentRow, askSpaceMove, type SpaceParent } from "./space-parent";
import { useId, useState } from "react";
import { loadView } from "./load-view";
import { BookOpen, GearSix, PaintBrush, Trash, UsersThree } from "@phosphor-icons/react";
import { ChoiceCards, SettingsBlock, SettingsDialog, SettingsFooter, SettingsGroup, SettingsRow, SettingsSection, SettingsToggle, type SettingsSectionItem } from "./settings-dialog";
import dynamic from "next/dynamic";
import { flushOpenDocuments } from "@/lib/document-flush";
import type { Space } from "@/lib/types";
import { spacePageModeOf, type SpacePageMode } from "@/lib/page-mode";
import { ownLibrary } from "@/lib/workspace-navigation";
import { counted } from "@/lib/counted";
import { api } from "./ui";
import { CopyProgress } from "./copy-progress";
import { sendCopy, type CopyStage } from "./copy-run";
import { cancelImport } from "./import-client";
import { confirmDiscard } from "./confirm-dialog";
import { useChanged } from "./use-changed";
// "Wer hat Zugriff" (#816), for workspace owners: loaded with the dialog.
const SpaceAccess = dynamic(() => loadView(() => import("./space-access")), { ssr: false });
// The protection password of protected pages (#950): loaded with the dialog.
const SpaceProtection = dynamic(() => loadView(() => import("./space-protection")), { ssr: false });
type ManageSection = "general" | "access" | "appearance" | "reading";
export function SpaceManager({
  space,
  purge = false,
  remove = false,
  protection = false,
  counts,
  manageAccess = false,
  parentName,
  pages = [],
  mayMove = false,
  onClose,
  onDone,
  onMoved,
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
  // Opens straight at the trash (a sub-space's "In den Papierkorb …" in the sidebar, #909).
  remove?: boolean;
  // Opens at the protection password ("Mit Passwort schützen" without one).
  protection?: boolean;
  // Pages and journal days of the space (bootstrap pageCounts).
  counts?: { pages: number; days: number };
  onClose: () => void;
  onDone: () => Promise<unknown>;
  // Whether the caller manages the space and sees it: shows "Übergeordneter
  // Bereich" (#2014). `back`: whether they could move it back.
  mayMove?: boolean;
  onMoved?: (to: SpaceParent, back: boolean) => void;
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
    // "Seiten in diesem Bereich öffnen zum" (#938, lib/page-mode.ts).
    [pageMode, setPageMode] = useState<SpacePageMode>(spacePageModeOf(space.page_mode) ?? "personal"),
    [confirmation, setConfirmation] = useState(""),
    // The space it lies in, moved with "Speichern".
    [current] = useState<SpaceParent>({ id: space.parent_id ?? null, name: parentName ?? "" }),
    [parent, setParent] = useState(current),
    // Goes up with a saved change when what follows it is refused.
    [version, setVersion] = useState(space.version || 1),
    // A sub-space's overview page and where its pages go when it is deleted.
    [description, setDescription] = useState(space.description ?? ""),
    [overview, setOverview] = useState(space.overview || "wiki"),
    [overviewPage, setOverviewPage] = useState(space.overview_page || pages[0]?.id || ""),
    [pagesTo, setPagesTo] = useState<"trash" | "parent">("parent"),
    [busy, setBusy] = useState(false),
    // How far a copy is that takes longer.
    [copying, setCopying] = useState<CopyStage | null>(null),
    [error, setError] = useState(""),
    [section, setSection] = useState<ManageSection>(protection ? "access" : "general");
  const formId = useId();
  const sub = !!space.parent_id;
  // The copy's form starts with a name and an access of its own.
  const changed = useChanged({ name, icon, color, visibility, library, pageMode, description, overview, overviewPage }, duplicating);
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
          title: t(`Wie „${parent.name}“`, `Like “${parent.name}”`),
          hint: t("Alle, die den übergeordneten Bereich sehen – Änderungen dort gelten auch hier", "Everyone who sees the parent space – changes there apply here too"),
        },
        {
          value: "private",
          title: t("Eigene Rechte", "Separate access"),
          hint: t(
            `Nur die unten Genannten – auch wer „${parent.name}“ sieht, sieht „${space.name}“ nicht`,
            `Only those listed below – even someone who sees “${parent.name}” does not see “${space.name}”`,
          ),
        },
      ]}
    />
  );
  const visibilitySelect = (
    <Select aria-label={t("Sichtbarkeit", "Visibility")} value={visibility} onChange={(event) => setVisibility(event.target.value as Space["visibility"])} disabled={busy}>
      <option value="team">{t("Gesamtes Team", "Whole team")}</option>
      <option value="private">{t("Nur Berechtigte", "Only people with access")}</option>
    </Select>
  );
  const title = purge
    ? t("Bereich endgültig löschen", "Delete space permanently")
    : removing
      ? sub
        ? t("Unterbereich in den Papierkorb verschieben", "Move sub-space to trash")
        : t("Bereich in den Papierkorb verschieben", "Move space to trash")
      : duplicating
        ? t("Bereich duplizieren", "Duplicate space")
        : t("Bereichseinstellungen", "Space settings");
  async function submit() {
    setBusy(true);
    setError("");
    let updated = false;
    try {
      const moving = managing && parent.id !== current.id;
      const move = moving ? await askSpaceMove(t, space, parent, visibility === "private" ? "private" : "team") : null;
      if (moving && !move) return;
      if ((removing && !purge) || duplicating) await flushOpenDocuments();
      const command = {
        action: duplicating ? "space.duplicate" : purge ? "space.purge" : removing ? "space.delete" : "space.update",
        spaceId: space.id,
        version,
        name: name.trim(),
        private: visibility === "private",
        visibility,
        icon,
        iconColor: color,
        library,
        ...(!removing && !duplicating ? { pageMode } : {}),
        confirmName: confirmation,
        ...(sub && removing && !purge ? { pagesTo } : {}),
      };
      if (!duplicating) await api("/api/command", command);
      // Cancelled: back to the form.
      else if ((await sendCopy(command, setCopying)).cancelled) return;
      if (managing) {
        updated = true;
        setVersion(version + 1);
      }
      // The overview of a sub-space (#818), when changed.
      if (sub && !removing && !duplicating && (description !== (space.description ?? "") || overview !== (space.overview || "wiki") || (overview === "page" && overviewPage !== space.overview_page)))
        await api("/api/command", { action: "space.overview", spaceId: space.id, description, overview, ...(overview === "page" ? { overviewPage } : {}) });
      if (move) {
        await api("/api/command", { action: "space.move", workspaceId: space.workspace_id, spaceId: space.id, parentId: parent.id });
      }
      await onDone();
      onClose();
      if (move) onMoved?.(parent, move.back);
    } catch (error) {
      setError((error as Error).message);
      // Saved, but not moved: what is behind the dialog shows the former.
      if (updated) void onDone();
    } finally {
      setBusy(false);
      setCopying(null);
    }
  }
  const cancelCopy = (stage: CopyStage) => {
    setCopying({ ...stage, cancellable: false, cancelling: true });
    void cancelImport(stage.job).catch((error: Error) => setError(error.message));
  };
  const managing = !removing && !duplicating;
  const sections: SettingsSectionItem<ManageSection>[] = [
    { id: "general", label: t("Allgemein", "General"), icon: GearSix },
    { id: "access", label: t("Zugriff", "Access"), icon: UsersThree },
    { id: "appearance", label: t("Aussehen", "Appearance"), icon: PaintBrush },
    { id: "reading", label: t("Lesen und Bibliothek", "Reading and library"), icon: BookOpen },
  ];
  const countText = counts
    ? [counted(t, "pages", counts.pages), ...(counts.days ? [counted(t, "journalDays", counts.days)] : [])].join(" · ")
    : undefined;
  const nameField = <input id={`${formId}-name`} autoFocus required maxLength={500} value={name} onChange={(event) => setName(event.target.value)} disabled={busy} />;
  const footer = (
    <SettingsFooter>
      <button type="button" className="button" disabled={busy && !copying?.cancellable} onClick={() => (copying ? cancelCopy(copying) : onClose())}>
        {t("Abbrechen", "Cancel")}
      </button>
      <button className={`button ${removing ? "danger" : "primary"}`} disabled={busy || (removing ? confirmation !== space.name : !name.trim())}>
        {busy
          ? duplicating
            ? t("Wird dupliziert …", "Duplicating …")
            : t("Wird gespeichert …", "Saving …")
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
    <p role="alert" className="lifecycle-error">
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
      dirty={changed && !busy}
      className="space-manager"
      sections={managing ? sections : undefined}
      section={section}
      onSection={setSection}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      footer={footer}
    >
      {removing ? (
        <>
          <p>
            <strong>{space.name}</strong>
          </p>
          {sub && !purge && counts && counts.pages > 0 && (
            <fieldset className="subspace-access-choice">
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
              "Alle aktiven Seiten, Datenbanken, Einträge und Anhänge werden als unabhängige Kopien erstellt. Interne Links bleiben innerhalb der Kopie verbunden. Kommentare, Verlauf, Freigaben und Papierkorb werden nicht übernommen; kopierte Formulare sind zunächst deaktiviert.",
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
          {copying && <CopyProgress stage={copying} />}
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
                    {/* A library is the overview itself (#2014). */}
                    {!library && space.own_library === undefined && (
                      <SettingsBlock>
                        <fieldset className="subspace-overview-choice">
                          <legend>{t("Übersichtsseite", "Overview page")}</legend>
                          {(
                            [
                              ["wiki", t("Wiki-Startseite", "Wiki home")],
                              ["cards", t("Karten", "Cards")],
                              ["list", t("Liste", "List")],
                              ["page", t("Eigene Seite", "Custom page")],
                            ] as const
                          ).map(([key, label]) => (
                            <button key={key} type="button" className="chip" aria-pressed={overview === key} disabled={busy || (key === "page" && !pages.length)} onClick={() => setOverview(key)}>
                              {label}
                            </button>
                          ))}
                        </fieldset>
                      </SettingsBlock>
                    )}
                    {!library && space.own_library === undefined && overview === "page" && (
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
                {mayMove && <SpaceParentRow spaceId={space.id} current={current} value={parent} disabled={busy} onChange={setParent} onError={setError} />}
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
                  {/* The space's content upkeep (#806, components/content-manager.tsx). */}
                  <button
                    type="button"
                    className="button"
                    disabled={busy}
                    onClick={async () => {
                      if (changed && !(await confirmDiscard())) return;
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
                      setName(t(`${space.name.slice(0, 492)} (Kopie)`, `${space.name.slice(0, 492)} (copy)`));
                      setVisibility("private");
                    }}
                  >
                    {t("Bereich duplizieren", "Duplicate space")}
                  </button>
                </SettingsRow>
              </SettingsGroup>
              <SettingsGroup title={t("Gefahrenzone", "Danger zone")} danger>
                <SettingsRow
                  label={sub ? t("Unterbereich in den Papierkorb verschieben", "Move sub-space to trash") : t("Bereich in den Papierkorb verschieben", "Move space to trash")}
                  hint={t("Mit allen Seiten in den Papierkorb – von dort lässt er sich wiederherstellen.", "Into the trash with all its pages – it can be restored from there.")}
                >
                  <button type="button" className="button sd-danger-button" onClick={() => setRemoving(true)} disabled={busy}>
                    <Trash size={15} aria-hidden="true" />
                    {t("In den Papierkorb …", "Move to trash …")}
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
              {parent.id ? (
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
                  <SpaceProtection spaceId={space.id} start={protection} onError={setError} />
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
              title={t("Lesen und Bibliothek", "Reading and library")}
              hint={t("Wie Seiten in diesem Bereich öffnen und wie er in der Seitenleiste steht.", "How pages in this space open and how it shows in the sidebar.")}
            >
              {errorLine}
              {/* "Als Bibliothek anzeigen" (#329, lib/library.ts), for a
                  sub-space too (#2014). */}
              <SettingsGroup title={t("Bibliothek", "Library")}>
                <SettingsToggle
                  label={t("Als Bibliothek anzeigen", "Show as library")}
                  checked={library}
                  disabled={busy}
                  onChange={setLibrary}
                  hint={
                    <>
                      {t(
                        "Seiten oben im Bereich werden zu Büchern, ihre Unterseiten zu Kapiteln. Der Name in der Seitenleiste öffnet dann die Bibliothek, der Pfeil davor klappt den Seitenbaum auf.",
                        "Pages at the top of the space become books, their sub-pages chapters. The name in the sidebar then opens the library, the arrow in front of it expands the page tree.",
                      )}
                      {sub && ` ${t("Die Bibliothek ersetzt die Übersichtsseite.", "The library replaces the overview page.")}`}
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
              <SettingsGroup title={t("Seiten öffnen", "Opening pages")}>
                <SettingsRow
                  label={t("Seiten in diesem Bereich öffnen zum", "Open pages in this space for")}
                  hint={t(
                    "Für alle, die hier bearbeiten dürfen. „Lesen“ passt zu einem Wiki: Dokumente und Einträge öffnen im Lesemodus, der Lesemodus-Knopf schaltet zum Bearbeiten. Neu erstellte Seiten öffnen zum Bearbeiten.",
                    "For everyone who may edit here. “Reading” suits a wiki: documents and records open in reading mode, the reading mode button switches to editing. Newly created pages open for editing.",
                  )}
                  wide
                >
                  <Select
                    aria-label={t("Seiten in diesem Bereich öffnen zum", "Open pages in this space for")}
                    value={pageMode}
                    disabled={busy}
                    onChange={(event) => setPageMode(event.target.value as SpacePageMode)}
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
