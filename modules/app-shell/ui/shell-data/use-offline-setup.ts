import { desktopApp } from "@/modules/ui/native-app";
import { optInDesktopChrome } from "@/modules/ui/desktop-chrome";
import type { KeepItem } from "@/modules/shared/offline-keep";
import { offlineMarker } from "@/modules/ui/offline-marker";
import { appCopyHolds } from "@/modules/offline/offline-assets";
import { BUILD_META } from "@/modules/platform/stale-copy";
import { useOfflineRefresh } from "@/modules/offline/ui/offline-refresh";
import { useDesktopOfflineKeep, useOfflineKeep } from "@/modules/offline/ui/use-offline-keep";
import { useAppOfflineOffer } from "@/modules/mobile/ui/app-offline-offer";
import { useState, useCallback, useSyncExternalStore } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { deviceOffline } from "@/modules/ui/ui/ui";
import { loadCatalog } from "@/modules/templates/template-catalog-client";
import { loadEditor, loadDatabaseView, loadWhiteboard, loadNotebookView, CATALOG_LOCALE } from "../lazy-views";
import { backgroundFailure, preloadFailed, startOfflineSetup } from "../background-tasks";
import type { PageDataState } from "./use-page-data";
import { noIdentityChange, identityRailHere } from "../frames/identity-rail";
export function useOfflineSetup({ core }: { core: PageDataState }) {
  "use no memo";
  const { boot, online, signedOut } = core;
  // The offline copy follows the workspace while the app is open.
  const offlineNotice = useOfflineRefresh(boot.user.id, online, !signedOut);
  // The iPhone, iPad and Android app offers offline use once and switches it
  // on through the page (modules/mobile/app-offline-offer.ts).
  const appOfflineNotice = useAppOfflineOffer(boot.user.id, boot.workspace.id, !!boot.workspace.guest, !!boot.user.demo);
  // "Offline behalten" in the space and page menus while offline use is on (#417).
  const offlineKeep = useOfflineKeep(boot.user.id);
  // The desktop app's "File → Available Offline" (desktop 1.5.0): the same
  // switch; while offline use is off here, the offer to switch it on first,
  // after which the page is kept.
  const [desktopOfflineAsk, setDesktopOfflineAsk] = useState<KeepItem | null>(null);
  useDesktopOfflineKeep(boot.user.id, offlineKeep.toggle, setDesktopOfflineAsk);
  // The desktop app's window frame (desktop 1.5.0, app/desktop-chrome.css):
  // the workspace makes room for it on every load, before the first paint.
  useLayoutSync(() => {
    optInDesktopChrome(desktopApp(window));
  }, []);
  // The desktop app's instance rail (desktop 1.5.0, modules/workspaces/desktop-identity.ts):
  // this profile's tile shows the workspace's symbol on the accent the
  // person sees, and dots for their own call and do-not-disturb. Its code
  // loads only inside an app with the rail (<DesktopIdentity> below); false
  // on the server and in the first render, so hydration matches.
  const identityRail = useSyncExternalStore(noIdentityChange, identityRailHere, () => false);
  // Pages made offline (#370) open in the editor, a database, a board or a
  // notebook. While the device's copy of the app's files does not hold
  // this page's build completely (an update whose files are not stored yet,
  // a device short of room), their code loads ahead in the background once
  // the page is up: a page made offline later in this session opens all the
  // same instead of "Not available offline".
  useSubscription(() => {
    if (!offlineKeep.enabled) return () => {};
    let stopped = false;
    const timer = setTimeout(() => {
      offlineMarker().then((marker) => {
        const build = document.querySelector<HTMLMetaElement>(`meta[name="${BUILD_META}"]`)?.content;
        if (stopped || !marker || deviceOffline() || appCopyHolds(marker.app, build)) return;
        for (const load of [loadEditor, loadDatabaseView, loadWhiteboard, loadNotebookView]) load().catch(preloadFailed);
        loadCatalog(CATALOG_LOCALE).catch(preloadFailed);
      }).catch(preloadFailed);
    }, 4000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [offlineKeep.enabled]);
  // The service worker serves offline copies once enabled in the settings.
  const setUpOffline = useCallback(() => startOfflineSetup(boot.user.id), [boot.user.id]);
  useAbortableTask(setUpOffline, { onError: backgroundFailure("offline setup") });
  return { offlineNotice, appOfflineNotice, offlineKeep, desktopOfflineAsk, setDesktopOfflineAsk, identityRail };
}
export type OfflineSetup = ReturnType<typeof useOfflineSetup>;
