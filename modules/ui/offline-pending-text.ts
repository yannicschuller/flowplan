// "1 Offline-Änderung wartet …", "3 Offline-Änderungen warten …" (#1583),
// above a database (modules/documents/ui/page-chrome.tsx OfflinePending).
type T = (de: string, en: string) => string;
export const offlinePendingText = (t: T, count: number) =>
  count === 1
    ? t("1 Offline-Änderung wartet auf die Verbindung", "1 offline change is waiting for the connection")
    : t(`${count} Offline-Änderungen warten auf die Verbindung`, `${count} offline changes are waiting for the connection`);
