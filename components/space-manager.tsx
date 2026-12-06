"use client";
import { AiBlockToggle } from "./ai-settings";
import { useT } from "./i18n";
import { Select } from "./select";
import { SpaceAppearance } from "./space-appearance";
import { SpaceGitExport } from "./space-git-export";
import { useState } from "react";
import dynamic from "next/dynamic";
import { flushOpenDocuments } from "@/lib/document-flush";
import type { Space } from "@/lib/types";
import { spacePageModeOf, type SpacePageMode } from "@/lib/page-mode";
import { ownLibrary } from "@/lib/workspace-navigation";
import { api, Modal } from "./ui";
// "Wer hat Zugriff" (#816), for workspace owners: loaded with the dialog.
const SpaceAccess = dynamic(() => import("./space-access"), { ssr: false });
// The protection password of protected pages (#950): loaded with the dialog.
const SpaceProtection = dynamic(() => import("./space-protection"), { ssr: false });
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
  onDone: () => Promise<unknown>;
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
    // A sub-space's overview page and where its pages go when it is deleted.
    [description, setDescription] = useState(space.description ?? ""),
    [overview, setOverview] = useState(space.overview || "wiki"),
    [overviewPage, setOverviewPage] = useState(space.overview_page || pages[0]?.id || ""),
    [pagesTo, setPagesTo] = useState<"trash" | "parent">("parent"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const sub = !!space.parent_id;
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
        action: duplicating
          ? "space.duplicate"
          : purge
            ? "space.purge"
            : removing
              ? "space.delete"
              : "space.update",
        spaceId: space.id,
        version: space.version || 1,
        name: name.trim(),
        private: visibility === "private",
        visibility,
        icon,
        iconColor: color,
        library,
        ...(!removing && !duplicating ? { pageMode } : {}),
        confirmName: confirmation,
        ...(sub && removing && !purge ? { pagesTo } : {}),
      });
      // The overview of a sub-space (#818), when changed.
      if (sub && !removing && !duplicating && (description !== (space.description ?? "") || overview !== (space.overview || "wiki") || (overview === "page" && overviewPage !== space.overview_page)))
        await api("/api/command", { action: "space.overview", spaceId: space.id, description, overview, ...(overview === "page" ? { overviewPage } : {}) });
      await onDone();
      onClose();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      title={title}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {counts && (
          <p className="space-page-count muted" role="note">
            {counts.days
              ? t(`${counts.pages} Seiten · ${counts.days} Journaltage`, `${counts.pages} pages · ${counts.days} journal days`)
              : counts.pages === 1
                ? t("1 Seite", "1 page")
                : t(`${counts.pages} Seiten`, `${counts.pages} pages`)}
          </p>
        )}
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
                    <small>{t("Seiten und Unterbereiche bleiben erhalten und bekommen die Rechte des übergeordneten Bereichs.", "Pages and sub-spaces stay and get the access of the parent space.")}</small>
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
                ? t("Alle Seiten, Einträge und Anhänge dieses Bereichs werden dauerhaft gelöscht. Das kann nicht rückgängig gemacht werden.", "All pages, records and attachments of this space are deleted permanently. This cannot be undone.")
                : t("Alle Seiten dieses Bereichs werden in den Papierkorb verschoben. Der Bereich kann wiederhergestellt werden. Öffentliche Seiten, Freigabelinks und Formulare werden deaktiviert und bei der Wiederherstellung nicht erneut freigegeben.", "All pages of this space move to the trash. The space can be restored. Public pages, share links and forms are switched off and not shared again when restoring.")}
            </p>
            <label>
              {t("Bereichsname zur Bestätigung", "Space name to confirm")}
              <input
                autoFocus
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                autoComplete="off"
                disabled={busy}
              />
            </label>
          </>
        ) : (
          <>
            {duplicating && (
              <p>
                {t("Alle aktiven Seiten, Datenbanken, Einträge und Anhänge werden als unabhängige Kopien angelegt. Interne Links bleiben innerhalb der Kopie verbunden. Kommentare, Verlauf, Freigaben und Papierkorb werden nicht übernommen; kopierte Formulare sind zunächst deaktiviert.", "All active pages, databases, records and attachments are created as independent copies. Internal links stay connected within the copy. Comments, history, shares and trash are not copied; copied forms start switched off.")}
              </p>
            )}
            <label>
              {t("Name", "Name")}
              <input
                autoFocus
                required
                maxLength={500}
                value={name}
                onChange={(event) => setName(event.target.value)}
                disabled={busy}
              />
            </label>
            {sub ? (
              <fieldset className="subspace-access-choice">
                <legend>{t("Wer hat Zugriff?", "Who has access?")}</legend>
                <label className={`subspace-access-option${visibility === "team" ? " chosen" : ""}`}>
                  <input type="radio" name="subspace-visibility" checked={visibility === "team"} onChange={() => setVisibility("team")} disabled={busy} />
                  <span>
                    <strong>{t(`Wie „${parentName ?? ""}“`, `Like “${parentName ?? ""}”`)}</strong>
                    <small>{t("Alle, die den übergeordneten Bereich sehen – Änderungen dort gelten auch hier", "Everyone who sees the parent space – changes there apply here too")}</small>
                  </span>
                </label>
                <label className={`subspace-access-option${visibility === "private" ? " chosen" : ""}`}>
                  <input type="radio" name="subspace-visibility" checked={visibility === "private"} onChange={() => setVisibility("private")} disabled={busy} />
                  <span>
                    <strong>{t("Eigene Rechte", "Own access")}</strong>
                    <small>{t(`Nur die unten Genannten – auch wer „${parentName ?? ""}“ sieht, sieht „${space.name}“ nicht`, `Only those listed below – even someone who sees “${parentName ?? ""}” does not see “${space.name}”`)}</small>
                  </span>
                </label>
              </fieldset>
            ) : (
            <label>
              {t("Sichtbarkeit", "Visibility")}
              <Select
                value={visibility}
                onChange={(event) =>
                  setVisibility(event.target.value as Space["visibility"])
                }
                disabled={busy}
              >
                <option value="team">{t("Gesamtes Team", "Whole team")}</option>
                <option value="private">{t("Nur Berechtigte", "Only people with access")}</option>
              </Select>
            </label>
            )}
            {!duplicating && sub && visibility === "private" && space.visibility === "private" && <SpaceAccess spaceId={space.id} spaceName={space.name} visibility="private" onError={setError} />}
            {!duplicating && sub && visibility === "private" && space.visibility !== "private" && (
              <p className="muted">{t("Nach dem Speichern fügst du hier Personen und Gruppen hinzu.", "After saving you add people and groups here.")}</p>
            )}
            {!duplicating && sub && (
              <>
                <label>
                  {t("Beschreibung", "Description")}
                  <textarea rows={2} maxLength={2000} value={description} disabled={busy} onChange={(event) => setDescription(event.target.value)} />
                </label>
                <fieldset className="subspace-overview-choice">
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
                {overview === "page" && (
                  <label>
                    {t("Seite als Übersicht", "Page as overview")}
                    <Select value={overviewPage} disabled={busy} onChange={(event) => setOverviewPage(event.target.value)}>
                      {pages.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title || t("Ohne Titel", "Untitled")}
                        </option>
                      ))}
                    </Select>
                  </label>
                )}
              </>
            )}
            {!duplicating && !sub && manageAccess && <SpaceAccess spaceId={space.id} spaceName={space.name} visibility={visibility === "private" ? "private" : "team"} onError={setError} />}
            {!duplicating && (
              <SpaceAppearance
                icon={icon}
                color={color}
                disabled={busy}
                onChange={(nextIcon, nextColor) => {
                  setIcon(nextIcon);
                  setColor(nextColor);
                }}
              />
            )}
            {!duplicating && !sub && (
              // "Als Bibliothek anzeigen" (#329, lib/library.ts).
              <label className="checkbox-label space-library-toggle">
                <input type="checkbox" checked={library} disabled={busy} onChange={(event) => setLibrary(event.target.checked)} />
                <span>
                  {t("Als Bibliothek anzeigen", "Show as library")}
                  <small>
                    {t(
                      "Seiten oben im Bereich werden zu Büchern, ihre Unterseiten zu Kapiteln. In der Seitenleiste steht dann nur „Bibliothek öffnen“ – der Seitenbaum bleibt aufklappbar.",
                      "Pages at the top of the space become books, their sub-pages chapters. The sidebar then shows just “Open library” – the page tree can still be expanded.",
                    )}
                  </small>
                  {space.own_library !== undefined && (
                    <small className="space-library-workspace">
                      {t(
                        "Der Arbeitsbereich zeigt gerade alle Bereiche als Bibliothek. Deine Wahl hier gilt, sobald das ausgeschaltet ist.",
                        "The workspace currently shows every space as a library. Your choice here applies once that is switched off.",
                      )}
                    </small>
                  )}
                </span>
              </label>
            )}
            {!duplicating && (
              <label>
                {t("Seiten in diesem Bereich öffnen zum", "Open pages in this space for")}
                <Select value={pageMode} disabled={busy} onChange={(event) => setPageMode(event.target.value as SpacePageMode)}>
                  <option value="personal">{t("Wie in den persönlichen Einstellungen", "As in the personal settings")}</option>
                  <option value="read">{t("Lesen", "Reading")}</option>
                  <option value="edit">{t("Bearbeiten", "Editing")}</option>
                </Select>
                <small className="muted">
                  {t(
                    "Für alle, die hier bearbeiten dürfen. „Lesen“ passt zu einem Wiki: Dokumente und Einträge öffnen im Lesemodus, der Lesemodus-Knopf schaltet zum Bearbeiten. Neu angelegte Seiten öffnen zum Bearbeiten.",
                    "For everyone who may edit here. “Reading” suits a wiki: documents and records open in reading mode, the reading mode button switches to editing. Newly created pages open for editing.",
                  )}
                </small>
              </label>
            )}
            {!duplicating && <AiBlockToggle targetId={space.id} kind="space" onError={setError} />}
            {!duplicating && <SpaceGitExport spaceId={space.id} onError={setError} />}
            {!duplicating && <SpaceProtection spaceId={space.id} onError={setError} />}
            {!duplicating && (
              <div className="lifecycle-buttons ws-modal-more" role="group" aria-label={t("Weitere Aktionen", "More actions")}>
                {/* The space's content upkeep (#806, components/content-manager.tsx). */}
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
                <button
                  type="button"
                  className="button danger"
                  onClick={() => setRemoving(true)}
                  disabled={busy}
                >
                  {sub ? t("Unterbereich löschen", "Delete sub-space") : t("Bereich löschen", "Delete space")}
                </button>
              </div>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="lifecycle-error">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={onClose}
          >
            {t("Abbrechen", "Cancel")}
          </button>
          <button
            className={`button ${removing ? "danger" : "primary"}`}
            disabled={
              busy || (removing ? confirmation !== space.name : !name.trim())
            }
          >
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
        </div>
      </form>
    </Modal>
  );
}
