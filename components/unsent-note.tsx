"use client";
// "Nicht gesendet" in the top bar (#1561): the pages whose changes are only
// on this device, with what each one waits for. Sent by
// components/unsent-sync.ts; nothing is shown for the moment a save takes.
import { useState } from "react";
import { CloudArrowUp } from "@phosphor-icons/react";
import { waitsForUnlock, type UnsentReason, type WaitingPage } from "@/lib/unsent";
import { ENCRYPTED_TITLE } from "@/lib/e2ee";
import { useT } from "./i18n";
import { showToast } from "./toast";
import { Modal } from "./ui";
import { discardUnsent, sendUnsentNow, unsentText } from "./unsent-sync";

export function UnsentNote({
  userId,
  waiting,
  online,
  titleOf,
  onOpen,
}: {
  userId: string;
  waiting: WaitingPage[];
  online: boolean;
  titleOf: (pageId: string) => string | undefined;
  onOpen: (pageId: string, rowId?: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [discarding, setDiscarding] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const count = waiting.length;
  const label = count === 1 ? t("Änderungen auf 1 Seite nicht gesendet", "Changes on 1 page not sent") : t(`Änderungen auf ${count} Seiten nicht gesendet`, `Changes on ${count} pages not sent`);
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
    const texts = await Promise.all(page.names.map((name) => unsentText(name).catch(() => "")));
    try {
      await navigator.clipboard.writeText(texts.filter(Boolean).join("\n\n"));
      showToast({ text: t("Text kopiert", "Text copied") });
    } catch {
      showToast({ text: t("Der Text konnte nicht kopiert werden.", "The text could not be copied."), tone: "error" });
    }
  }
  async function send() {
    setBusy(true);
    await sendUnsentNow(userId, true);
    setBusy(false);
  }
  return (
    <>
      <span className="sr-only" role="status">
        {count ? label : ""}
      </span>
      {(count > 0 || open) && (
        <button type="button" className="icon-button unsent-note-button" aria-label={label} title={label} onClick={() => setOpen(true)}>
          <CloudArrowUp size={18} weight="bold" />
          <span aria-hidden="true">{count}</span>
        </button>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={t("Nicht gesendet", "Not sent")}>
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
                        setOpen(false);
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
                      <button type="button" className="button" onClick={() => void copy(page)}>
                        {t("Text kopieren", "Copy text")}
                      </button>
                    )}
                    {discarding === page.id ? (
                      <button
                        type="button"
                        className="button danger-solid"
                        onClick={() => {
                          setDiscarding(null);
                          void discardUnsent(userId, page);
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
            <button type="button" className="button primary" disabled={!online || busy} onClick={() => void send()}>
              {t("Jetzt senden", "Send now")}
            </button>
          </div>
        )}
      </Modal>
    </>
  );
}
