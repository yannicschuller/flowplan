"use client";
// Signing out on this device (#501): the one step every way out runs before
// the session ends – the account menu and "End demo"
// (components/workspace-app.tsx), "Sign out on this device" in Signed-in
// devices (components/my-sessions.tsx), the two-factor screen
// (components/two-factor.tsx) and deleting the own account
// (components/delete-own-account.tsx). The server answers the sign-out with
// Clear-Site-Data: "cache" as well (lib/sign-out.ts).
//
// Removed: the offline copy – Cache Storage with the app, the workspace and
// its pages, the marker and the periodic sync (disableOffline), in the
// desktop app the mail accounts it watches while Flowplan is closed – and what
// the tab keeps of the person: recent pages, the Ask-AI conversation and
// the history titles (clearAppCache, lib/tab-storage.ts), and the permission
// to submit to the marketplace (lib/marketplace-connect.ts); chat messages
// typed but not sent (lib/chat-drafts.ts) and the conversations one was in
// last (lib/chat-kept.ts).
//
// Kept: work the server does not have yet. The offline queue, the changes
// noted as unsent (components/unsent-store.ts, #1561), the uploads
// made offline (components/offline-uploads.ts), today's journal entry and
// the handwriting written offline, flashcard ratings (lib/study-offline.ts),
// notebook recordings (components/notebook/audio-store.ts) and the editors'
// IndexedDB stores hold only – or may hold – changes not sent yet; the app
// has no record of which editor store is fully saved. Removing them would
// lose that work, so they stay as before: each is kept per account, offered
// only to that account and sent once it signs in here again.
import { forgetChatDrafts } from "@/lib/chat-drafts";
import { forgetConversations } from "@/lib/chat-kept";
import { clearAppCache } from "@/lib/swr-cache";
import { forgetDesktopMailWatch } from "@/lib/mail-desktop-watch";
import { forgetAllGrants } from "@/lib/marketplace-connect";
import { disableOffline } from "./offline";

export async function clearAccountData() {
  await disableOffline().catch(() => undefined);
  // The desktop app's mail watch: the sign-ins it keeps go (lib/mail-desktop-watch.ts).
  await forgetDesktopMailWatch();
  // The connections with the marketplace (#1542).
  forgetAllGrants();
  clearAppCache();
  // Chat messages typed but not sent, of everyone on this device.
  forgetChatDrafts();
  forgetConversations();
}

// Signing out on this device from a button (the workspace menu and Settings →
// Konto & Sicherheit → Konto, #1374): the data above, then the session; a
// reverse proxy's portal signs out as well.
export async function signOutHere() {
  await clearAccountData();
  const done = await fetch("/api/auth/logout", { method: "POST" })
    .then((r) => r.json() as Promise<{ redirect?: string }>)
    .catch(() => ({}) as { redirect?: string });
  location.href = done.redirect || "/";
}
