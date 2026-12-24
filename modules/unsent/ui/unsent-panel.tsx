"use client";
// The list behind "Nicht gesendet" (modules/unsent/ui/unsent-note.tsx, #1561): what
// each page waits for, and what can be done. Not loaded on
// demand: it is needed most without a connection.
import { useState } from "react";
import { waitsForUnlock, type UnsentReason, type WaitingPage } from "@/modules/unsent/unsent";
import { ENCRYPTED_TITLE } from "@/modules/auth/e2ee";
import { useT } from "@/modules/i18n/ui/i18n";
import { showToast } from "@/modules/ui/ui/toast";
import { Modal, reportError } from "@/modules/ui/ui/ui";
import { discardUnsent } from "./unsent-store";
import { sendUnsentNow, unsentText } from "./unsent-sync";

export type UnsentPanelProps = {
  userId: string;
  waiting: WaitingPage[];
  online: boolean;
  titleOf: (pageId: string) => string | undefined;
  onOpen: (pageId: string, rowId?: string) => void;
  onClose: () => void;
};
export function UnsentPanel({ userId, waiting, online, titleOf, onOpen, onClose }: UnsentPanelProps) {
  const t = useT();
  const [discarding, setDiscarding] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const count = waiting.length;
  const why = (reason: UnsentReason | undefined) => {
    switch (reason) {
      case undefined:
        return online ? t("Wird gleich gesendet", "Will be sent in a moment") : t("Wird gesendet, sobald die Verbindung zurück ist", "Will be sent once the connection is back");
      case "locked":
        return t("Die Seite ist gesperrt. Öffne und entsperre sie, dann wird gesendet.", "The page is locked. Open and unlock it, then the changes are sent.");
      case "key":
        return t("Wartet, bis du den verschlüsselten Bereich entsperrst", "Waits until you unlock the encrypted space");
      case "gone":
        return t("Die Seite wurde gelöscht, oder du hast keinen Zugriff mehr.", "The page was deleted, or you no longer have access.");
      case "readonly":
        return t("Du darfst hier nicht mehr schreiben, oder die Seite ist gesperrt.", "You may no longer write here, or the page is locked.");
      case "replaced":
        return t("Die Seite wurde inzwischen durch eine andere Version ersetzt.", "The page was replaced by another version in the meantime.");
      case "large":
        return t("Die Änderungen sind zu groß.", "The changes are too large.");
      case "other":
        return t("Der Server hat die Änderungen abgelehnt.", "The server refused the changes.");
    }
  };
  async function copy(page: WaitingPage) {
    try {
      const texts = await Promise.all(page.names.map(unsentText));
      await navigator.clipboard.writeText(texts.filter(Boolean).join("\n\n"));
      showToast({ text: t("Text kopiert", "Text copied") });
    } catch {
      showToast({ text: t("Der Text konnte nicht kopiert werden.", "The text could not be copied."), tone: "error" });
    }
  }
  async function send() {
    setBusy(true);
    await sendUnsentNow(userId, true).finally(() => setBusy(false));
  }
  return (
    <Modal open onClose={onClose} title={t("Nicht gesendet", "Not sent")}>
      <p className="muted">
        {count
          ? t("Diese Änderungen sind bisher nur auf diesem Gerät. Sie werden von selbst gesendet, auch wenn die Seite geschlossen ist.", "So far these changes are only on this device. They are sent by themselves, also while the page is closed.")
          : t("Alle Änderungen sind gesendet.", "All changes are sent.")}
      </p>
      <ul className="unsent-list">
        {waiting.map((page) => {
          const stuck = !!page.reason && !waitsForUnlock(page.reason);
          const known = titleOf(page.pageId) || page.title;
          const title = known && known !== ENCRYPTED_TITLE ? known : page.kind === "e2ee" ? t("Verschlüsselte Seite", "Encrypted page") : t("Ohne Titel", "Untitled");
          return (
            <li key={page.id}>
              <div>
                {page.reason === "gone" ? (
                  <strong>{title}</strong>
                ) : (
                  <button
                    type="button"
                    className="unsent-title"
                    onClick={() => {
                      onClose();
                      onOpen(page.pageId, page.rowId);
                    }}
                  >
                    {title}
                  </button>
                )}
                <span>{why(page.reason)}</span>
              </div>
              {stuck && (
                <div className="unsent-actions">
                  {page.names.length > 0 && (
                    <button type="button" className="button" onClick={() => { copy(page).catch(reportError); }}>
                      {t("Text kopieren", "Copy text")}
                    </button>
                  )}
                  {discarding === page.id ? (
                    <button
                      type="button"
                      className="button danger-solid"
                      onClick={() => {
                        setDiscarding(null);
                        discardUnsent(userId, page).catch(reportError);
                      }}
                    >
                      {t("Endgültig verwerfen", "Discard for good")}
                    </button>
                  ) : (
                    <button type="button" className="button" onClick={() => setDiscarding(page.id)}>
                      {t("Verwerfen", "Discard")}
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {count > 0 && (
        <div className="modal-actions">
          <button type="button" className="button primary" disabled={!online || busy} onClick={() => { send().catch(reportError); }}>
            {t("Jetzt senden", "Send now")}
          </button>
        </div>
      )}
    </Modal>
  );
}
