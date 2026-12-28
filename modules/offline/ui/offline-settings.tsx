"use client";
import { ConfirmButton } from "@/modules/ui/ui/confirm-button";
import { useSubscription } from "@/modules/ui/ui/effects";
import { observeOfflineRead } from "./offline-read";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { ANDROID_APK_URL, APP_STORE_URL, DOWNLOAD_URL } from "@/modules/shared/app-links";
import { friendlyError } from "@/modules/ui/ui/ui";
import { useId, useRef, useState, type ReactNode } from "react";
import { CircleNotch } from "@phosphor-icons/react";
import { ago } from "@/modules/ui/ui/format";
import {
  SettingGroup,
  SettingRow,
  SwitchRow,
} from "@/modules/settings-kit/ui/settings-ui";
import {
  CONTROL,
  ResponsiveTable,
  StatusBadge,
  Switch,
  UsageMeter,
} from "@/modules/ui/ui/form-primitives";
import { bytes } from "@/modules/admin/ui/admin-storage";
import { Select } from "@/modules/ui/ui/select";
import {
  OFFLINE_SYNC,
  budgetOf,
  enableOffline,
  offlinePlatform,
  offlineRefreshing,
  persistOffline,
  refreshOffline,
  setOfflineBudget,
  setOfflineKeep,
  setOfflineRecords,
  type OfflinePersistence,
} from "./offline";
import { offlineMarker, offlineSupported, type OfflineMarker } from "@/modules/ui/offline-marker";
import { disableOffline } from "@/modules/ui/offline-disable";
import { useOfflineMarker } from "./use-offline-keep";
import { exportOfflineCopy, pickRescueFile, rescueFileName, rescueWay, type RescueOutcome, type RescueProgress, type RescueWay } from "./offline-rescue";
import { refreshProblem, storageText } from "./offline-messages";
import { offlineUnsupportedReason } from "@/modules/ui/native-app";
import { appOfflineBridge, isStorageRefusal } from "@/modules/ui/offline-store";
import { defaultBudget, isKept, shownBudgetChoices, type KeepItem, type SpaceUsage } from "@/modules/shared/offline-keep";
import { missedItems, type Missed } from "@/modules/offline/offline-missed";
import type { Page, Space } from "@/modules/shared/types";

// Pages named in the line about what is missing (#1741); the rest is a number.
const MISSED_NAMES = 5;

// Settings → Offline & Geräte. Opt-in per device: the copies contain the
// workspace's private content.
export function OfflineSettings({
  userId,
  workspaceId,
  workspaceName = "",
  spaces = [],
  pages = [],
  appsExtra,
}: {
  userId: string;
  workspaceId: string;
  workspaceName?: string;
  // More rows for "Apps" (#1374: the sidebar's "App installieren" hint).
  appsExtra?: ReactNode;
  // For the storage per space and the kept items (#417).
  spaces?: Space[];
  pages?: Page[];
}) {
  const t = useT();
  const locale = useLocale();
  const { marker, setMarker, reload: load } = useOfflineMarker(userId);
  const [supported, setSupported] = useState(true),
    [busy, setBusy] = useState(false),
    [progress, setProgress] = useState<[number, number] | null>(null),
    [message, setMessage] = useState(""),
    // The iPhone and iPad app keeps the copy (modules/ui/offline-store.ts).
    [inApp, setInApp] = useState(false),
    // Persistent storage (#417): asked for when offline use is on.
    [persisted, setPersisted] = useState<OfflinePersistence>("unknown"),
    // A refresh this tab runs that the settings did not start (#644), e.g.
    // the one on opening the app.
    [refreshing, setRefreshing] = useState(false),
    // "Export the offline copy" (#795): how this device saves it (null: an
    // app that cannot take a file), how far it is and how it ended.
    [way, setWay] = useState<RescueWay | null>(null),
    [exporting, setExporting] = useState<RescueProgress | null>(null),
    [exported, setExported] = useState("");
  const waitId = useId();
  // The status line in "Offline copy" scrolled out of view (#644): a copy of
  // it stays at the top of the pane while a sync runs.
  const copyStatus = useRef<HTMLSpanElement>(null),
    setupStatus = useRef<HTMLSpanElement>(null),
    [statusHidden, setStatusHidden] = useState(false);
  useSubscription(() => {
    if (!offlineSupported()) {
      setSupported(false);
      return () => {};
    }
    setInApp(!!appOfflineBridge());
    setWay(rescueWay());
    const sync = () => setRefreshing(offlineRefreshing());
    sync();
    window.addEventListener(OFFLINE_SYNC, sync);
    return () => window.removeEventListener(OFFLINE_SYNC, sync);
  }, []);
  const enabled = !!marker;
  useSubscription(() => {
    const cancel = marker ? observeOfflineRead(persistOffline({ ask: false }), setPersisted) : null;
    return () => cancel?.();
  }, [marker]);

  const pagesText = (n: number) => (n === 1 ? t("1 Seite", "1 page") : t(`${n} Seiten`, `${n} pages`));
  // With items missing the line below names them (missedText).
  const updatedText = (result: { failed?: unknown[] }) =>
    result.failed?.length
      ? t("Offline-Kopie aktualisiert.", "Offline copy updated.")
      : t("Offline-Kopie ist auf dem neuesten Stand.", "Offline copy is up to date.");
  // What the last sync could not store, with the pages it belongs to (#1741).
  const missedNames = (missed: Missed) => {
    const names = missed.pages.slice(0, MISSED_NAMES).map((item) => {
      const page = item.page === null ? null : pages.find((p) => p.id.toLowerCase() === item.page);
      const name = item.page === null ? t("die App selbst", "the app itself") : page?.title || t("Ohne Titel", "Untitled");
      return item.status ? `${name} (${t(`Fehler ${item.status}`, `error ${item.status}`)})` : name;
    });
    const more = missed.pages.length - names.length;
    return names.join(", ") + (more > 0 ? ` ${t(`und ${more} weitere`, `and ${more} more`)}` : "");
  };
  const openText = (missed: Missed) =>
    (missed.count === 1
      ? t("1 Inhalt konnte nicht gespeichert werden:", "1 item could not be stored:")
      : t(`${missed.count} Inhalte konnten nicht gespeichert werden:`, `${missed.count} items could not be stored:`)) +
    ` ${missedNames(missed)}. ` +
    t("Die nächste Aktualisierung versucht es erneut.", "The next update tries again.");
  const largeText = (missed: Missed) =>
    (missed.count === 1
      ? t("1 Inhalt ist größer als 25 MB und braucht in der App eine Verbindung:", "1 item is larger than 25 MB and needs a connection in the app:")
      : t(`${missed.count} Inhalte sind größer als 25 MB und brauchen in der App eine Verbindung:`, `${missed.count} items are larger than 25 MB and need a connection in the app:`)) + ` ${missedNames(missed)}.`;
  async function enable() {
    setBusy(true);
    setMessage("");
    try {
      const result = await enableOffline(userId, workspaceId, (done, total) =>
        setProgress([done, total]),
      );
      const n = (await offlineMarker())?.pages ?? result.fetched;
      setMessage(
        refreshProblem(t, result.status, true) ??
          t(`${pagesText(n)} auf diesem Gerät offline verfügbar.`, `${pagesText(n)} available offline on this device.`),
      );
    } catch (error) {
      setMessage(isStorageRefusal(error) ? storageText(t) : friendlyError(error));
    } finally {
      setBusy(false);
      setProgress(null);
      load();
    }
  }
  async function update(again = false) {
    setBusy(true);
    setMessage("");
    try {
      const result = await refreshOffline({
        full: true,
        again,
        onProgress: (done, total) => setProgress([done, total]),
      });
      setMessage(refreshProblem(t, result.status) ?? updatedText(result));
      return result.status === "done" && !result.failed?.length;
    } catch (error) {
      setMessage(isStorageRefusal(error) ? storageText(t) : friendlyError(error));
      return false;
    } finally {
      setBusy(false);
      setProgress(null);
      load();
    }
  }
  // A choice the device did not store (#417): said so, and the settings
  // show again what is stored – not the choice as if it had been kept.
  function unsaved(cause: unknown) {
    setMessage(
      isStorageRefusal(cause)
        ? t(
            "Die Einstellung konnte auf diesem Gerät nicht gespeichert werden – zu wenig Speicher frei. Gib etwas Speicher frei und versuche es erneut.",
            "The setting could not be saved on this device – too little storage left. Free up some space and try again.",
          )
        : friendlyError(cause),
    );
    load();
  }
  async function records(on: boolean) {
    setBusy(true);
    setMessage("");
    setMarker((m) => (m ? { ...m, includeRecords: on } : m));
    try {
      await setOfflineRecords(on);
      load();
      // Fetches the records and files right away – after a refresh that
      // already runs (it read the setting before).
      if (on) await update(true);
    } catch (error) {
      unsaved(error);
    } finally {
      setBusy(false);
    }
  }
  // The budget for record contents and files on this device and the items
  // kept offline (#417): the copy follows at once (only what changed).
  async function follow() {
    if (!navigator.onLine) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await refreshOffline({ again: true, onProgress: (done, total) => setProgress([done, total]) });
      setMessage(refreshProblem(t, result.status) ?? updatedText(result));
    } catch (error) {
      setMessage(isStorageRefusal(error) ? storageText(t) : friendlyError(error));
    } finally {
      setBusy(false);
      setProgress(null);
      load();
    }
  }
  async function budget(value: number) {
    setMarker((m) => (m ? { ...m, budget: value } : m));
    try {
      await setOfflineBudget(value);
    } catch (error) {
      return unsaved(error);
    }
    load();
    await follow();
  }
  async function keep(item: KeepItem, on: boolean) {
    try {
      await setOfflineKeep(item, on);
    } catch (error) {
      return unsaved(error);
    }
    load();
    await follow();
  }
  async function disable() {
    setBusy(true);
    try {
      await disableOffline();
      setMarker(null);
      setMessage(
        t(
          "Offline-Kopien auf diesem Gerät wurden entfernt.",
          "Offline copies on this device were removed.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  const exportedText = (outcome: RescueOutcome) => {
    if (outcome.status === "refused")
      return t(
        "Diese Offline-Kopie gehört nicht zu dir oder zu diesem Arbeitsbereich – nichts exportiert.",
        "This offline copy does not belong to you or to this workspace – nothing exported.",
      );
    const many = outcome.parts > 1;
    // A browser says nothing about finished downloads: they are requested.
    const done =
      outcome.status === "app-refused"
        ? t(
            `Die App hat keine Datei mehr angenommen: ${outcome.handed} von ${outcome.parts} Teilen übergeben. Bitte erneut exportieren.`,
            `The app stopped taking files: ${outcome.handed} of ${outcome.parts} parts handed over. Please export again.`,
          )
        : outcome.status === "saved"
          ? many
            ? t(
                `Teil 1 von ${outcome.parts} gespeichert, die übrigen Teile werden heruntergeladen – prüfe, ob alle angekommen sind.`,
                `Part 1 of ${outcome.parts} saved, the other parts are being downloaded – check that all of them arrived.`,
              )
            : t("Offline-Kopie als ZIP gespeichert.", "Offline copy saved as a ZIP.")
          : outcome.status === "handed"
            ? many
              ? t(`Offline-Kopie als ZIP in ${outcome.parts} Teilen an die App übergeben.`, `Offline copy handed to the app as a ZIP in ${outcome.parts} parts.`)
              : t("Offline-Kopie als ZIP an die App übergeben.", "Offline copy handed to the app as a ZIP.")
            : many
              ? t(
                  `Offline-Kopie als ZIP in ${outcome.parts} Teilen zum Herunterladen gegeben – prüfe, ob alle angekommen sind.`,
                  `Offline copy sent to download as a ZIP in ${outcome.parts} parts – check that all of them arrived.`,
                )
              : t("Offline-Kopie als ZIP zum Herunterladen gegeben.", "Offline copy sent to download as a ZIP.");
    return outcome.tooLarge
      ? `${done} ${t(`${outcome.tooLarge} zu große Dateien fehlen (siehe README.txt).`, `${outcome.tooLarge} files too large are left out (see README.txt).`)}`
      : done;
  };
  async function exportCopy() {
    if (!way) return;
    setExported("");
    // The place first: the click's permission for the picker ends soon.
    const handle = way === "picker" ? await pickRescueFile(rescueFileName(workspaceName, new Date().toISOString().slice(0, 10))) : undefined;
    if (way === "picker" && !handle) return;
    setExporting({ phase: "pages", done: 0, total: 0 });
    try {
      setExported(exportedText(await exportOfflineCopy({ userId, workspaceId, way, ...(handle && { handle }), lang: locale, t, onProgress: setExporting })));
    } catch (error) {
      setExported(isStorageRefusal(error) ? storageText(t) : friendlyError(error));
    } finally {
      setExporting(null);
    }
  }
  const updated = marker?.lastRefresh;
  const missed = missedItems(marker?.failed);
  // The sync status (#644), in one place: the first line of "Offline copy"
  // – while a sync runs, what it does and how far it is instead of when the
  // copy was updated, afterwards the result of the run.
  const syncing = busy || refreshing;
  const syncText = (
    <>
      <CircleNotch size={14} aria-hidden className="spin flex-none text-primary" />
      <span>
        {!updated
          ? t("Offline-Kopie wird erstellt …", "Creating the offline copy …")
          : t("Offline-Kopie wird aktualisiert …", "Updating the offline copy …")}
        {progress && ` ${progress[0]} ${t("von", "of")} ${progress[1]}`}
      </span>
    </>
  );
  const statusLine = enabled ? copyStatus : setupStatus;
  const syncStatus = (
    <span ref={statusLine} className={syncing ? "flex items-center gap-1.5 text-foreground empty:hidden" : "flex items-center gap-1.5 empty:hidden"} role="status" data-testid="offline-sync">
      {syncing ? syncText : message}
    </span>
  );
  // Below the sticky "back" bar on phones (53 px), at the top elsewhere.
  useSubscription(() => {
    const line = statusLine.current;
    if (!syncing || !line || globalThis.IntersectionObserver === undefined) {
      setStatusHidden(false);
      return () => {};
    }
    const observer = new IntersectionObserver(([entry]) => setStatusHidden(!entry.isIntersecting && entry.boundingClientRect.top < (entry.rootBounds?.top ?? 53)), {
      rootMargin: "-53px 0px 0px 0px",
    });
    observer.observe(line);
    return () => observer.disconnect();
  }, [syncing, statusLine]);
  // What waits for a sync these settings run (one at a time): the budget,
  // "Also store …", "Keep offline", "Update now" and removing the copy. It
  // is disabled until then, and says why. The first note (the budget's)
  // has the id the disabled controls point to.
  const withWait = (text: string, first = false) =>
    busy ? (
      <>
        {text}
        <span className="mt-1 block text-muted-foreground italic" id={first ? waitId : undefined} data-testid="offline-wait">
          {updated
            ? t("Wieder verfügbar, sobald die Aktualisierung fertig ist.", "Available again once the update is done.")
            : t("Wird verfügbar, sobald die Offline-Kopie fertig ist.", "Available once the offline copy is ready.")}
        </span>
      </>
    ) : (
      text
    );
  // #417: the budget, the kept pages and the storage per space.
  const platform = offlinePlatform();
  const limit = budgetOf(marker);
  const keptPages = (marker?.keep || []).filter((item) => item.kind === "page");
  const empty: SpaceUsage = { pages: 0, records: 0, files: 0 };
  const spaceRows = spaces
    .filter((sp) => !sp.deleted_at)
    .map((sp) => ({ id: sp.id, name: sp.name, encrypted: "encrypted" in sp && !!sp.encrypted, usage: marker?.spaces?.[sp.id] || empty }));
  // The app's own files (#47): stored completely for this version or not yet.
  const appState = ({ app }: OfflineMarker) =>
    !app
      ? t(
          "App-Dateien werden beim nächsten Aktualisieren gespeichert.",
          "The app's files are stored with the next update.",
        )
      : app.complete
        ? `${t(`Die App ist für die Offline-Nutzung gespeichert (Version ${app.version || "?"})`, `The app is stored for offline use (version ${app.version || "?"})`)} · ${bytes(app.bytes)}`
        : app.space
          ? t(
              `Zu wenig Speicherplatz für die App (${bytes(app.bytes)}) – Teile, die du nie online geöffnet hast, fehlen offline.`,
              `Not enough storage for the app (${bytes(app.bytes)}) – parts you never opened online are missing offline.`,
            )
          : t(
              `App erst teilweise gespeichert: ${app.stored} von ${app.total} Dateien (Version ${app.version || "?"})`,
              `App only partly stored: ${app.stored} of ${app.total} files (version ${app.version || "?"})`,
            );
  return (
    <>
      <SettingGroup
        id="offline"
        title={t("Offline-Nutzung", "Offline use")}
        description={t(
          "Speichert die ganze App (einmal je Version, etwa 60 MB) und die Seiten dieses Arbeitsbereichs auf diesem Gerät, damit du sie ohne Verbindung öffnen kannst. Solange die App geöffnet ist, hält sie die Kopie aktuell. Nur auf eigenen Geräten aktivieren: Die Kopien bleiben bis zum Abmelden oder Ausschalten erhalten.",
          "Stores the whole app (once per version, about 60 MB) and this workspace's pages on this device so you can open them without a connection. While the app is open it keeps the copy current. Only enable on your own devices: the copies stay until you sign out or turn this off.",
        )}
      >
        {!supported ? (
          offlineUnsupportedReason() === "ios-app" ? (
            <SettingRow
              label={t("In der App", "In the app")}
              description={t(
                "Diese Version der K-Note-App für iPhone und iPad kann Inhalte noch nicht offline speichern. Aktualisiere die App, um Seiten und Datenbanken auch ohne Verbindung zu öffnen.",
                "This version of the K-Note app for iPhone and iPad cannot store content offline yet. Update the app to open pages and databases without a connection.",
              )}
            >
              <StatusBadge tone="off">
                {t("App aktualisieren", "Update the app")}
              </StatusBadge>
            </SettingRow>
          ) : (
            <SettingRow
              label={t("Auf diesem Gerät", "On this device")}
              description={
                // Plain http (#62): the browser allows no service worker there.
                globalThis.window !== undefined && !window.isSecureContext
                  ? t(
                      "Die Offline-Kopie braucht HTTPS – diese Instanz läuft ohne.",
                      "The offline copy needs HTTPS – this instance runs without it.",
                    )
                  : t(
                      "Dieser Browser unterstützt keine Offline-Nutzung (sichere Verbindung und Service Worker erforderlich).",
                      "This browser does not support offline use (secure connection and service worker required).",
                    )
              }
            >
              <StatusBadge tone="off">
                {t("Nicht unterstützt", "Not supported")}
              </StatusBadge>
            </SettingRow>
          )
        ) : enabled ? (
          <>
            <SettingRow
              label={t("Offline-Kopie", "Offline copy")}
              description={
                <span data-testid="offline-state">
                  {!syncing && (
                    <span className="block" data-testid="offline-updated">
                      {updated
                        ? t("Offline-Kopie aktualisiert", "Offline copy updated") +
                          " " +
                          ago(updated, Date.now(), locale)
                        : t(
                            "Offline-Kopie noch nicht vollständig",
                            "Offline copy not complete yet",
                          )}
                      {marker.pages !== undefined &&
                        ` · ${pagesText(marker.pages)}`}
                      {marker.bytes !== undefined && ` · ${bytes(marker.bytes)}`}
                    </span>
                  )}
                  {syncStatus}
                  {!syncing && missed.open.count > 0 && <span className="block" data-testid="offline-missed">{openText(missed.open)}</span>}
                  {!syncing && missed.large.count > 0 && <span className="block" data-testid="offline-too-large">{largeText(missed.large)}</span>}
                  <span className="block" data-testid="offline-app">
                    {appState(marker)}
                  </span>
                  {inApp && (
                    <span className="block" data-testid="offline-in-app">
                      {t(
                        "In der K-Note-App gespeichert: Ohne Verbindung öffnet die App diese Kopie, Änderungen werden danach abgeglichen.",
                        "Stored in the K-Note app: without a connection the app opens this copy, changes are synced afterwards.",
                      )}
                    </span>
                  )}
                </span>
              }
            >
              <StatusBadge tone={updated ? "ok" : "warn"}>
                {t("An", "On")}
              </StatusBadge>
              <ConfirmButton className="button" disabled={busy} done={t("Aktualisiert", "Updated||offline copy")} aria-describedby={busy ? waitId : undefined} onClick={() => update()}>
                {t("Jetzt aktualisieren", "Update now")}
              </ConfirmButton>
            </SettingRow>
            {syncing && (
              <div className="position-sticky top-0 z-4 h-0 main-phone:top-13.25" aria-hidden="true">
                {statusHidden && (
                  <span
                    className="absolute inset-x-0 top-0 flex items-center gap-1.5 border-y border-y-border bg-background px-5.5 py-2.5 text-md text-foreground shadow-sync-float"
                    data-testid="offline-sync-float"
                  >
                    {syncText}
                  </span>
                )}
              </div>
            )}
            {persisted !== "unknown" && (
              <SettingRow
                label={t("Speicher auf diesem Gerät", "Storage on this device")}
                description={
                  <span data-testid="offline-persisted">
                    {persisted === "persisted"
                      ? t("Dauerhaft gespeichert", "Stored permanently")
                      : t("Kann vom Browser bei Platzmangel gelöscht werden", "May be cleared by the browser when space runs low")}
                  </span>
                }
              >
                <StatusBadge tone={persisted === "persisted" ? "ok" : "warn"}>
                  {persisted === "persisted" ? t("Dauerhaft", "Permanent") : t("Vorläufig", "Temporary")}
                </StatusBadge>
              </SettingRow>
            )}
            <SettingRow
              label={t("Speicherbudget", "Storage budget")}
              description={withWait(
                t(
                  `Für Eintragsinhalte und Dateien auf diesem Gerät – zuerst für das, was du offline behältst. Standard hier: ${bytes(defaultBudget(platform, marker.desktopLimit))}. Der freie Platz des Geräts begrenzt es zusätzlich.`,
                  `For record contents and files on this device – first for what you keep offline. Default here: ${bytes(defaultBudget(platform, marker.desktopLimit))}. The device's free space limits it as well.`,
                ),
                true,
              )}
            >
              <Select
                className={CONTROL.sm}
                aria-label={t("Speicherbudget", "Storage budget")}
                aria-describedby={busy ? waitId : undefined}
                value={limit}
                disabled={busy}
                onChange={(e) => { budget(Number(e.currentTarget.value)).catch(unsaved); }}
              >
                {shownBudgetChoices(platform, limit).map((choice) => (
                  <option key={choice} value={choice}>
                    {bytes(choice)}
                  </option>
                ))}
              </Select>
            </SettingRow>
            <div className="px-5.5 pt-0 pb-3.5" data-testid="offline-budget">
              <UsageMeter used={Math.min(marker.budgetUsed ?? 0, limit)} limit={limit} label={t("Im Speicherbudget belegt", "Used of the storage budget")} format={bytes} />
            </div>
            <SwitchRow
              label={t(
                "Auch Eintragsinhalte und Dateien speichern",
                "Also store record contents and files",
              )}
              description={withWait(
                t(
                  `Alle, bis zum Speicherbudget (${bytes(limit)}); sonst nur, was du schon geöffnet hast oder offline behältst.`,
                  `All of them, up to the storage budget (${bytes(limit)}); otherwise only what you have opened or keep offline.`,
                ),
              )}
              checked={!!marker.includeRecords}
              disabled={busy}
              describedBy={busy ? waitId : undefined}
              onChange={(on) => { records(on).catch(unsaved); }}
            />
            <SettingRow
              label={t("Offline behalten", "Keep offline")}
              description={withWait(
                t(
                  "Bereiche, Seiten mit ihren Unterseiten und Datenbanken, deren Eintragsinhalte und Dateien dieses Gerät immer speichert – auch nie geöffnete. Wähle sie unten oder im Menü „⋯“ eines Bereichs oder einer Seite.",
                  "Spaces, pages with their sub-pages and databases whose record contents and files this device always stores – even ones never opened. Choose them below or in the “⋯” menu of a space or page.",
                ),
              )}
            >
              {null}
            </SettingRow>
            {keptPages.map((item) => {
              const page = pages.find((p) => p.id === item.id);
              return (
                <SettingRow
                  key={item.id}
                  label={page ? page.title || t("Ohne Titel", "Untitled") : t("Seite nicht mehr lesbar", "Page no longer readable")}
                  description={
                    page?.kind === "database"
                      ? t("Datenbank mit allen Einträgen", "Database with every record")
                      : t("Seite mit ihren Unterseiten", "Page with its sub-pages")
                  }
                >
                  <button className="button" disabled={busy} aria-describedby={busy ? waitId : undefined} onClick={() => { keep(item, false).catch(unsaved); }}>
                    {t("Nicht mehr offline behalten", "Stop keeping offline")}
                  </button>
                </SettingRow>
              );
            })}
            <div className="overflow-x-auto border-t border-t-border px-5.5 py-3 [&_.responsive-table]:w-full" data-testid="offline-spaces">
              <ResponsiveTable
                label={t("Speicher je Bereich", "Storage per space")}
                rows={spaceRows}
                rowKey={(row) => row.id}
                columns={[
                  { key: "name", header: t("Bereich", "Space"), primary: true, render: (row) => row.name },
                  { key: "pages", header: t("Seiten", "Pages"), align: "end", render: (row) => bytes(row.usage.pages) },
                  { key: "records", header: t("Einträge", "Records"), align: "end", render: (row) => bytes(row.usage.records) },
                  { key: "files", header: t("Dateien", "Files"), align: "end", render: (row) => bytes(row.usage.files) },
                  {
                    key: "keep",
                    header: t("Offline behalten", "Keep offline"),
                    render: (row) =>
                      row.encrypted ? (
                        <span className="text-sm-plus whitespace-nowrap text-muted-foreground" title={t("Verschlüsselte Bereiche bleiben nur online.", "Encrypted spaces stay online-only.")}>
                          {t("Nur online", "Online only")}
                        </span>
                      ) : (
                        <Switch
                          checked={isKept(marker.keep, { kind: "space", id: row.id })}
                          disabled={busy}
                          describedBy={busy ? waitId : undefined}
                          label={t(`${row.name} offline behalten`, `Keep ${row.name} offline`)}
                          onChange={(on) => { keep({ kind: "space", id: row.id }, on).catch(unsaved); }}
                        />
                      ),
                  },
                ]}
              />
              <p className="setting-note mx-0 mt-2.5 mb-0 text-md text-secondary-text" data-testid="offline-budget-left">
                {t(
                  `Noch frei im Speicherbudget: ${bytes(Math.max(0, limit - (marker.budgetUsed ?? 0)))} von ${bytes(limit)}`,
                  `Left in the storage budget: ${bytes(Math.max(0, limit - (marker.budgetUsed ?? 0)))} of ${bytes(limit)}`,
                )}
              </p>
            </div>
            {way && (
              <SettingRow
                label={t("Offline-Kopie exportieren", "Export the offline copy")}
                description={
                  <>
                    {t(
                      "Speichert, was dieses Gerät offline hat, als ZIP – ohne den Server, etwa wenn er nicht mehr erreichbar ist.",
                      "Saves what this device has offline as a ZIP – without the server, for example when it can no longer be reached.",
                    )}
                    <span className="block empty:hidden" role="status" data-testid="offline-export-status">
                      {exporting
                        ? exporting.phase === "pages"
                          ? t(`Seiten ${exporting.done} / ${exporting.total}`, `Pages ${exporting.done} / ${exporting.total}`)
                          : t(`Einträge im ZIP ${exporting.done} / ${exporting.total}`, `Entries in the ZIP ${exporting.done} / ${exporting.total}`)
                        : exported}
                    </span>
                  </>
                }
              >
                <button className="button" disabled={!!exporting} data-testid="offline-export" onClick={() => { exportCopy().catch(unsaved); }}>
                  {t("Exportieren", "Export")}
                </button>
              </SettingRow>
            )}
            <SettingRow
              label={t("Offline-Kopien entfernen", "Remove offline copies")}
              description={t(
                "Löscht die Kopien auf diesem Gerät. Du kannst sie jederzeit neu laden.",
                "Deletes the copies on this device. You can load them again at any time.",
              )}
            >
              <button
                className="button danger"
                disabled={busy}
                aria-describedby={busy ? waitId : undefined}
                onClick={disable}
              >
                {t("Offline-Kopien entfernen", "Remove offline copies")}
              </button>
            </SettingRow>
          </>
        ) : (
          <SettingRow
            label={t("Auf diesem Gerät", "On this device")}
            description={t(
              "Aus. Inhalte brauchen eine Verbindung.",
              "Off. Content needs a connection.",
            )}
          >
            <StatusBadge tone="off">{t("Aus", "Off")}</StatusBadge>
            <button className="button primary" disabled={busy} onClick={enable}>
              {t(
                "Auf diesem Gerät offline verfügbar machen",
                "Make available offline on this device",
              )}
            </button>
          </SettingRow>
        )}
        {supported && !enabled && (syncing || message) && <p className="setting-note">{syncStatus}</p>}
        <SettingRow
          label={t("Synchronisierung", "Sync||noun")}
          description={t(
            "Dokumente und Whiteboards werden zusätzlich auf diesem Gerät gespeichert und nach Wiederherstellung der Verbindung zusammengeführt. Einträge in Datenbanken lassen sich offline erstellen, ändern und löschen; Konflikte kannst du danach auflösen.",
            "Documents and whiteboards are also stored on this device and merged once the connection is back. Database records can be created, changed and deleted offline; you can resolve conflicts afterwards.",
          )}
        >
          {null}
        </SettingRow>
      </SettingGroup>
      {!inApp && (
        <SettingGroup
          id="apps"
          title={t("Apps", "Apps")}
          description={t(
            "K-Note auf weiteren Geräten – angemeldet bei derselben Instanz.",
            "K-Note on more devices – signed in to the same instance.",
          )}
        >
          {/* Computers first, then Android, then iPhone and iPad (#1374). */}
          <SettingRow
            label={t("Windows, macOS und Linux", "Windows, macOS and Linux")}
            description={t(
              "Desktop-App mit Schnellerfassung von überall.",
              "Desktop app with quick capture from anywhere.",
            )}
          >
            <a
              className="button"
              href={DOWNLOAD_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t("Herunterladen", "Download")}
            </a>
          </SettingRow>
          <SettingRow
            label="Android"
            description={t(
              "App direkt von flowplan.org, ohne Play Store: die Datei öffnen und installieren; neue Versionen findet die App selbst.",
              "App straight from flowplan.org, without the Play Store: open the file and install it; the app finds new versions by itself.",
            )}
          >
            <a
              className="button"
              href={ANDROID_APK_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t("Herunterladen", "Download")}
            </a>
          </SettingRow>
          <SettingRow
            label={t("iPhone und iPad", "iPhone and iPad")}
            description={t(
              "Im App Store erhältlich – mit Widgets, Siri und Kurzbefehlen und Teilen aus jeder App.",
              "Available on the App Store – with widgets, Siri and Shortcuts and sharing from any app.",
            )}
          >
            <a
              className="button"
              href={APP_STORE_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t("Im App Store laden", "Download on the App Store")}
            </a>
          </SettingRow>
          {appsExtra}
        </SettingGroup>
      )}
    </>
  );
}
