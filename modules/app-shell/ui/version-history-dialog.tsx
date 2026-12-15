import type { Dispatch, SetStateAction } from "react";
import type { Command } from "@/modules/app-shell/optimistic-commands";
import type { useT } from "@/modules/i18n/ui/i18n";
import type { PageData } from "./page-data";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import { Modal } from "@/modules/ui/ui/ui";
import { Plus, Clock } from "@phosphor-icons/react";
import { formatDateTime } from "@/modules/ui/clock";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { displayDateTime } from "@/modules/shared/display-date";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
export function VersionHistoryDialog({
  history,
  setHistory,
  t,
  data,
  act,
  pageId,
  setVersionChanges,
  editable,
  setEpoch,
  notify,
  zone,
}: {
  history: boolean;
  setHistory: Dispatch<SetStateAction<boolean>>;
  t: ReturnType<typeof useT>;
  data: PageData | null;
  act: (b: Command, retry?: () => void) => Promise<CommandAnswer | null>;
  pageId: string | null;
  setVersionChanges: Dispatch<SetStateAction<{ id: string; label: string } | null>>;
  editable: boolean;
  setEpoch: Dispatch<SetStateAction<number>>;
  notify: (s: string, error?: boolean) => void;
  zone: string | undefined;
}) {
  return (
    <>
    <Modal
      open={history}
      onClose={() => setHistory(false)}
      title={t("Versionsverlauf", "Version history")}
      className="version-history"
      sheet
    >
      {data && (
        <>
          <button
            className="button primary"
            onClick={() => act({ action: "page.snapshot", pageId })}
          >
            <Plus />
            {t("Aktuelle Version sichern", "Save current version")}
          </button>
          <div className="version-list mt-fixed-23">
            {data.snapshots.map((s) => (
              <div className="utility-row flex items-center version-row" key={s.id}>
                <Clock />
                <span className="version-text">
                  <strong>{s.title}</strong>
                  <small>
                    {formatDateTime(new Date(s.created_at + "Z"), LOCALE_TAG, { timeZone: zone })}
                    {" · "}
                    {s.kind === "manual"
                      ? t("Manuell gesichert", "Saved manually")
                      : s.kind === "unsent"
                        ? t("Konfliktkopie", "Conflict copy")
                        : t("Automatisch", "Automatic")}
                  </small>
                </span>
                <span className="version-actions">
                <button
                  className="button compact"
                  onClick={() => {
                    // Replace the history dialog; closing returns to it.
                    setHistory(false);
                    setVersionChanges({
                      id: s.id,
                      label: displayDateTime(new Date(s.created_at + "Z"), zone),
                    });
                  }}
                >
                  {t("Änderungen", "Changes")}
                </button>
                <button
                  className="button compact"
                  disabled={!editable}
                  onClick={async () => {
                    // Asked first (#943); the current state is kept as a
                    // version by the server before it is replaced.
                    if (!(await confirmDanger(t("Diese Version wiederherstellen? Der aktuelle Stand wird vorher als Version gesichert.", "Restore this version? The current state is saved as a version first."), t("Wiederherstellen", "Restore")))) return;
                    const r = await act({
                      action: "snapshot.restore",
                      pageId,
                      snapshotId: s.id,
                    });
                    if (r) {
                      setEpoch((x) => x + 1);
                      setHistory(false);
                      notify(t("Version wiederhergestellt", "Version restored"));
                    }
                  }}
                >
                  {t("Wiederherstellen", "Restore")}
                </button>
                </span>
              </div>
            ))}
            {!data.snapshots.length && (
              <p className="muted">{t("Noch keine gesicherten Versionen.", "No saved versions yet.")}</p>
            )}
          </div>
        </>
      )}
    </Modal>
    </>
  );
}
