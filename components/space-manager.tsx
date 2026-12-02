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
import { ownLibrary } from "@/lib/workspace-navigation";
import { api, Modal } from "./ui";
// "Wer hat Zugriff" (#816), for workspace owners: loaded with the dialog.
const SpaceAccess = dynamic(() => import("./space-access"), { ssr: false });
export function SpaceManager({
  space,
  purge = false,
  counts,
  manageAccess = false,
  onClose,
  onDone,
}: {
  space: Space;
  // Whether the caller may change who has access (workspace owners,
  // grant.set): shows "Wer hat Zugriff".
  manageAccess?: boolean;
  purge?: boolean;
  // Pages and journal days of the space (bootstrap pageCounts).
  counts?: { pages: number; days: number };
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  const t = useT();
  const [removing, setRemoving] = useState(purge),
    [duplicating, setDuplicating] = useState(false),
    [icon, setIcon] = useState(space.icon),
    [color, setColor] = useState(space.icon_color || "none"),
    [name, setName] = useState(space.name),
    [visibility, setVisibility] = useState(space.visibility),
    // The space's own choice, also while the workspace shows every space
    // as a library (#564: then `own_library`).
    [library, setLibrary] = useState(ownLibrary(space)),
    [confirmation, setConfirmation] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const title = purge
    ? t("Bereich endgültig löschen", "Delete space permanently")
    : removing
      ? t("Bereich in den Papierkorb verschieben", "Move space to trash")
      : duplicating
        ? t("Bereich duplizieren", "Duplicate space")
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
        confirmName: confirmation,
      });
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
            <p>
              {purge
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
            {!duplicating && manageAccess && <SpaceAccess spaceId={space.id} spaceName={space.name} visibility={visibility === "private" ? "private" : "team"} onError={setError} />}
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
            {!duplicating && (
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
            {!duplicating && <AiBlockToggle targetId={space.id} kind="space" onError={setError} />}
            {!duplicating && <SpaceGitExport spaceId={space.id} onError={setError} />}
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
                  {t("Bereich löschen", "Delete space")}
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
