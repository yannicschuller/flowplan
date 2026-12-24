import type { Dispatch, SetStateAction } from "react";
import type { Command } from "@/modules/app-shell/optimistic-commands";
import type { useT } from "@/modules/i18n/ui/i18n";
import type { Bootstrap } from "@/modules/shared/types";
import { type useE2ee, loadIdentity, createEncryptedSpace, openSpace } from "@/modules/auth/ui/e2ee-store";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import { Modal } from "@/modules/ui/ui/ui";
import { backgroundFailure } from "./background-tasks";
import { SpaceAppearance } from "@/modules/workspaces/ui/space-appearance";
import { LockKey } from "@phosphor-icons/react";
export function NewSpaceDialog({
  newSpace,
  setNewSpace,
  t,
  encryptedSpace,
  boot,
  setE2eeDialog,
  e2eeState,
  spaceName,
  spaceIcon,
  spaceColor,
  encryptTitles,
  setEncryptedSpace,
  refresh,
  notifyError,
  act,
  privateSpace,
  setSpaceName,
  setSpaceIcon,
  setSpaceColor,
  setPrivateSpace,
  setEncryptTitles,
}: {
  newSpace: boolean;
  setNewSpace: Dispatch<SetStateAction<boolean>>;
  t: ReturnType<typeof useT>;
  encryptedSpace: boolean;
  boot: Bootstrap;
  setE2eeDialog: Dispatch<SetStateAction<"setup" | "unlock" | null>>;
  e2eeState: ReturnType<typeof useE2ee>;
  spaceName: string;
  spaceIcon: string;
  spaceColor: string;
  encryptTitles: boolean;
  setEncryptedSpace: Dispatch<SetStateAction<boolean>>;
  refresh: (only?: { boot?: boolean; page?: boolean }) => Promise<void>;
  notifyError: (cause: unknown, retry?: () => void) => void;
  act: (b: Command, retry?: () => void) => Promise<CommandAnswer | null>;
  privateSpace: boolean;
  setSpaceName: Dispatch<SetStateAction<string>>;
  setSpaceIcon: Dispatch<SetStateAction<string>>;
  setSpaceColor: Dispatch<SetStateAction<string>>;
  setPrivateSpace: Dispatch<SetStateAction<boolean>>;
  setEncryptTitles: Dispatch<SetStateAction<boolean>>;
}) {
  return (
    <>
    <Modal sheet
      open={newSpace}
      onClose={() => setNewSpace(false)}
      title={t("Bereich hinzufügen", "Add space")}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (encryptedSpace) {
            // Keys first: set up or unlock, then the space key is made here.
            try {
              const identity = await loadIdentity(boot.user.id);
              if (identity === undefined) return;
              if (!identity) return setE2eeDialog("setup");
              if (!e2eeState.unlocked) return setE2eeDialog("unlock");
              const id = await createEncryptedSpace({
                workspaceId: boot.workspace.id,
                name: spaceName,
                icon: spaceIcon,
                iconColor: spaceColor,
                encryptTitles,
              });
              setNewSpace(false);
              setEncryptedSpace(false);
              await refresh();
              openSpace(id).catch(backgroundFailure("space key preload"));
            } catch (error) {
              notifyError(error);
            }
            return;
          }
          const r = await act({
            action: "space.create",
            workspaceId: boot.workspace.id,
            name: spaceName,
            private: privateSpace,
            icon: spaceIcon,
            iconColor: spaceColor,
          });
          if (r) setNewSpace(false);
        }}
      >
        <label>
          {t("Name", "Name")}
          <input
            autoFocus
            required
            value={spaceName}
            onChange={(e) => setSpaceName(e.target.value)}
          />
        </label>
        <SpaceAppearance
          icon={spaceIcon}
          color={spaceColor}
          onChange={(icon, color) => {
            setSpaceIcon(icon);
            setSpaceColor(color);
          }}
        />
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={privateSpace}
            onChange={(e) => setPrivateSpace(e.target.checked)}
          />
          {t("Privater Bereich", "Private space")}
        </label>
        <p className="muted">
          {t("Private Bereiche sind nur für dich und ausdrücklich berechtigte Mitglieder sichtbar.", "Private spaces are only visible to you and members with explicit access.")}
        </p>
        <label className="checkbox-label">
          <input
            type="checkbox"
            name="encrypted-space"
            checked={encryptedSpace}
            onChange={(e) => setEncryptedSpace(e.target.checked)}
          />
          <LockKey size={14} /> {t("Verschlüsselter Bereich", "Encrypted space")}
        </label>
        {encryptedSpace && (
          <div className="e2ee-create-note flex flex-col gap-fixed-8">
            <label className="checkbox-label">
              <input type="checkbox" checked={encryptTitles} onChange={(e) => setEncryptTitles(e.target.checked)} />
              {t("Titel verschlüsseln", "Encrypt titles")}
            </label>
            <p className="muted">
              {t(
                "Ende-zu-Ende-verschlüsselt: Inhalte, Dateien und auf Wunsch Titel werden im Browser verschlüsselt; der Server und Sicherungen enthalten nur Chiffretext. Sichtbar bleiben Seitenstruktur, Größen, Zeitpunkte und Mitglieder. Nur Dokumente und Ordner – keine Datenbanken, Kommentare, Suche, KI, Freigabelinks oder Veröffentlichung.",
                "End-to-end encrypted: content, files and optionally titles are encrypted in the browser; the server and backups hold only ciphertext. Page structure, sizes, times and members stay visible. Documents and folders only – no databases, comments, search, AI, share links or publishing.",
              )}
            </p>
            <p className="e2ee-warning flex gap-fixed-8 items-start m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] rounded-[theme(--spacing-fixed-8)]">
              {t(
                "Wer Passphrase und Wiederherstellungsschlüssel verliert, verliert den Zugang zu den Daten. Niemand kann sie wiederherstellen.",
                "Whoever loses passphrase and recovery key loses access to the data. Nobody can restore it.",
              )}
            </p>
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="button" onClick={() => setNewSpace(false)}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary">{t("Bereich erstellen", "Create space")}</button>
        </div>
      </form>
    </Modal>
    </>
  );
}
