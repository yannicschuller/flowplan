"use client";
// The list behind "Nicht gesendet" (modules/unsent/ui/unsent-note.tsx, #1561): what
// each page waits for, and what can be done. Not loaded on
// demand: it is needed most without a connection.
import { useState } from "react";
import { waitsForUnlock, type UnsentReason, type WaitingPage } from "@/modules/unsent/unsent";
import { ENCRYPTED_TITLE } from "@/modules/auth/e2ee";
import { CopyButton } from "@/modules/ui/ui/confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";
import { showToast } from "@/modules/ui/ui/toast";
import { Modal, reportError } from "@/modules/ui/ui/ui";
import { Button } from "@/modules/ui/ui/ui-kit";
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
        return t("Die Seite ist schreibgeschützt. Hebe den Schreibschutz im Seitenmenü auf, dann wird gesendet.", "The page is read-only. Switch that off in the page menu, then the changes are sent.");
      case "key":
        return t("Wartet, bis du den verschlüsselten Bereich entsperrst", "Waits until you unlock the encrypted space");
      case "gone":
        return t("Die Seite wurde gelöscht, oder du hast keinen Zugriff mehr.", "The page was deleted, or you no longer have access.");
      case "readonly":
        return t("Du darfst hier nicht mehr schreiben, oder die Seite ist schreibgeschützt.", "You may no longer write here, or the page is read-only.");
      case "replaced":
        return t("Die Seite wurde inzwischen durch eine andere Version ersetzt.", "The page was replaced by another version in the meantime.");
      case "large":
        return t("Die Änderungen sind zu groß.", "The changes are too large.");
      case "other":
        return t("Der Server hat die Änderungen abgelehnt.", "The server refused the changes.");
    }
  };
  // The page's text; null when it could not be read.
  async function textOf(page: WaitingPage) {
    try {
      return (await Promise.all(page.names.map(unsentText))).filter(Boolean).join("\n\n");
    } catch {
      showToast({ text: t("Der Text konnte nicht kopiert werden.", "The text could not be copied."), tone: "error" });
      return null;
    }
  }
  async function send() {
    setBusy(true);
    await sendUnsentNow(userId, true).finally(() => setBusy(false));
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t("Nicht gesendet", "Not sent")}
      actions={
        count > 0 && (
          <Button variant="primary" disabled={!online || busy} onClick={() => { send().catch(reportError); }}>
            {t("Jetzt senden", "Send now")}
          </Button>
        )
      }
    >
      <p className="m-0 text-md text-muted-foreground">
        {count
          ? t("Diese Änderungen sind bisher nur auf diesem Gerät. Sie werden von selbst gesendet, auch wenn die Seite geschlossen ist.", "So far these changes are only on this device. They are sent by themselves, also while the page is closed.")
          : t("Alle Änderungen sind gesendet.", "All changes are sent.")}
      </p>
      <ul className="unsent-list mx-0 mt-3 mb-0 p-0 list-none">
        {waiting.map((page) => {
          const stuck = !!page.reason && !waitsForUnlock(page.reason);
          const known = titleOf(page.pageId) || page.title;
          const title = known && known !== ENCRYPTED_TITLE ? known : page.kind === "e2ee" ? t("Verschlüsselte Seite", "Encrypted page") : t("Ohne Titel", "Untitled");
          return (
            <li key={page.id} className="flex flex-wrap items-center justify-between gap-2 py-2 border-b border-border last:border-b-0">
              <div className="display-grid min-w-0 flex-[1_1_13.75rem] gap-0.5 wrap-anywhere">
                {page.reason === "gone" ? (
                  <strong className="text-md">{title}</strong>
                ) : (
                  <button
                    type="button"
                    className="max-w-full justify-self-start p-0 text-start text-md font-semibold underline decoration-muted-foreground underline-offset-3 pointer-coarse:min-h-11 hover:bg-transparent hover:decoration-current"
                    onClick={() => {
                      onClose();
                      onOpen(page.pageId, page.rowId);
                    }}
                  >
                    {title}
                  </button>
                )}
                <span className="text-sm text-muted-foreground">{why(page.reason)}</span>
              </div>
              {stuck && (
                <div className="flex flex-wrap gap-1">
                  {page.names.length > 0 && (
                    <CopyButton className="ui-button ui-button-secondary ui-size-sm" value={() => textOf(page)}>
                      {t("Text kopieren", "Copy text")}
                    </CopyButton>
                  )}
                  {discarding === page.id ? (
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => {
                        setDiscarding(null);
                        discardUnsent(userId, page).catch(reportError);
                      }}
                    >
                      {t("Endgültig verwerfen", "Discard for good")}
                    </Button>
                  ) : (
                    <Button variant="ghost" size="sm" onClick={() => setDiscarding(page.id)}>
                      {t("Verwerfen", "Discard")}
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
