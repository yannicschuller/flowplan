import { reportError, deviceOffline, isTransient } from "@/modules/ui/ui/ui";
import { loadDatabaseView, loadEditor, CATALOG_LOCALE } from "./lazy-views";
import { parsePageLocation } from "@/modules/ui/page-location";
import { loadCatalog } from "@/modules/templates/template-catalog-client";
import { takeOverDeviceChoice } from "@/modules/document-model/discovery-panels-prefs";
import { registerServiceWorker, checkOfflineOwner } from "@/modules/offline/ui/offline";
export function runWorkspaceAction(action: Promise<unknown>) {
  action.catch((cause) => {
    if (cause instanceof Error && cause.name === "AbortError") return;
    reportError(cause);
  });
}

export function backgroundFailure(operation: "refresh" | "preload" | "study sync" | "offline setup" | "discovery preferences" | "space key preload") {
  return (cause: unknown) => {
    if (cause instanceof Error && cause.name === "AbortError") return;
    if (!deviceOffline() && !isTransient(cause)) console.warn("Workspace background task failed", operation);
  };
}
export const preloadFailed = backgroundFailure("preload");
export const refreshFailed = backgroundFailure("refresh");
export async function preloadOpeningPage(kind: string | undefined) {
  const database = kind === "database" ? loadDatabaseView().catch(preloadFailed) : undefined;
  const editor = kind === "document" || (kind === "database" && parsePageLocation(location.hash)?.rowId) ? loadEditor().catch(preloadFailed) : undefined;
  await Promise.all([database, editor]);
}
export async function preloadCatalog() {
  await loadCatalog(CATALOG_LOCALE).catch(preloadFailed);
}
export async function takeOverDiscoveryChoice(...args: Parameters<typeof takeOverDeviceChoice>) {
  await takeOverDeviceChoice(...args).catch(backgroundFailure("discovery preferences"));
}
export async function startOfflineSetup(userId: string) {
  await registerServiceWorker()
    .then(() => checkOfflineOwner(userId))
    .catch(backgroundFailure("offline setup"));
}
