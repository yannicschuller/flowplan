"use client";
// Signing out on this device (#501): the one step every way out runs before
// the session ends – the account menu and "End demo"
// (modules/app-shell/ui/workspace-app.tsx), "Sign out on this device" in Signed-in
// devices (modules/auth/ui/my-sessions.tsx), the two-factor screen
// (modules/auth/ui/two-factor.tsx) and deleting the own account
// (modules/auth/ui/delete-own-account.tsx). The server answers the sign-out with
// Clear-Site-Data: "cache" as well (modules/auth/sign-out.ts).
//
// Removed: the offline copy – Cache Storage with the app, the workspace and
// its pages, the marker and the periodic sync (disableOffline), in the
// desktop app the mail accounts it watches while Flowplan is closed – and what
// the tab keeps of the person: recent pages, the Ask-AI conversation and
// the history titles (clearAppCache, modules/shared/tab-storage.ts), and the permission
// to submit to the marketplace (modules/ui/marketplace-connect.ts).
//
// Kept: work the server does not have yet. The offline queue, the changes
// noted as unsent (modules/unsent/ui/unsent-store.ts, #1561), the uploads
// made offline (modules/offline/ui/offline-uploads.ts), today's journal entry and
// the handwriting written offline, flashcard ratings (modules/study/study-offline.ts),
// notebook recordings (modules/notebooks/ui/audio-store.ts) and the editors'
// IndexedDB stores hold only – or may hold – changes not sent yet; the app
// has no record of which editor store is fully saved. Removing them would
// lose that work, so they stay as before: each is kept per account, offered
// only to that account and sent once it signs in here again.
import { authMessage } from "./auth-action";
import { showToast } from "@/modules/ui/ui/toast";
import { clearAppCache } from "@/modules/shared/swr-cache";
import { forgetDesktopMailWatch } from "@/modules/ui/desktop-mail-bridge";
import { forgetAllGrants } from "@/modules/ui/marketplace-connect";
import { disableOffline } from "@/modules/ui/offline-disable";

export async function clearAccountData() {
  await disableOffline().catch((cause) => showToast({ tone: "error", text: authMessage(cause) }));
  // The desktop app's mail watch: the sign-ins it keeps go (modules/ui/desktop-mail-bridge.ts).
  await forgetDesktopMailWatch();
  // The connections with the marketplace (#1542).
  forgetAllGrants();
  clearAppCache();
}

// Signing out on this device from a button (the workspace menu and Settings →
// Konto & Sicherheit → Konto, #1374): the data above, then the session; a
// reverse proxy's portal signs out as well.
type LogoutAnswer = { redirect?: string };
export async function signOutHere() {
  await clearAccountData();
  const done = await fetch("/api/auth/logout", { method: "POST" })
    .then((r): Promise<LogoutAnswer> => r.json())
    .catch((): LogoutAnswer => ({}));
  location.href = done.redirect || "/";
}
