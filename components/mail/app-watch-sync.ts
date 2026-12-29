// Keeps the app's background check (lib/mail-app/app-watch.ts) in step with
// the vault while the mail client is unlocked: an account removed from the
// vault stops being watched, a changed sign-in (new password, a rotated
// OAuth refresh token) is handed over again, a reset vault takes all
// watches of this person with it. Accounts missing from the vault are only
// dropped a while after unlocking: shared mailboxes come later (as in
// ./desktop-watch.ts). And the person's "Nicht stören" goes to
// the app, which keeps quiet then. Only in the app (window.FlowplanApp.mailWatch).
import { appMailWatch, quietReport, watchChanges, watchPayload } from "@/lib/mail-app/app-watch";
import type { MailRuntime } from "./runtime";

const installed = new WeakSet<MailRuntime>();
// Shared mailboxes are there by then.
const SETTLE = 15_000;

export function installAppWatchSync(runtime: MailRuntime) {
  const bridge = appMailWatch();
  if (!bridge || installed.has(runtime)) return;
  installed.add(runtime);

  let running = false;
  let again = false;
  let lastAccounts: unknown = null;
  let lastPhase = runtime.getSnapshot().phase;
  let unlockedAt = lastPhase === "unlocked" ? Date.now() : 0;
  const sync = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        const snapshot = runtime.getSnapshot();
        // The vault was deleted: nothing of it stays in the app.
        if (snapshot.phase === "none") {
          await bridge.unwatchAll();
          continue;
        }
        if (snapshot.phase !== "unlocked") continue;
        const status = await bridge.status();
        const watched = status.ok ? (status.accounts ?? []) : [];
        if (!watched.length) continue;
        const current = await Promise.all(
          snapshot.accounts.map(async (account) => ({ account, payload: await watchPayload(account, runtime.boot.oauth.microsoft) })),
        );
        const { unwatch, renew } = watchChanges(
          watched,
          current.map((c) => ({ accountId: c.account.id, revision: c.payload?.revision ?? null })),
        );
        // Locked meanwhile: the accounts are gone from memory, not from the vault.
        if (runtime.getSnapshot().phase !== "unlocked") continue;
        if (Date.now() - unlockedAt >= SETTLE) for (const id of unwatch) await bridge.unwatch(id);
        for (const id of renew) {
          const payload = current.find((c) => c.account.id === id)?.payload;
          if (payload) await bridge.watch(payload);
        }
      } while (again);
    } catch {
      // The app did not answer: next time.
    } finally {
      running = false;
    }
  };

  runtime.subscribe(() => {
    const snapshot = runtime.getSnapshot();
    const phaseChanged = snapshot.phase !== lastPhase;
    lastPhase = snapshot.phase;
    if (phaseChanged && snapshot.phase === "unlocked") {
      unlockedAt = Date.now();
      setTimeout(() => void sync(), SETTLE + 500);
    }
    if (!phaseChanged && snapshot.accounts === lastAccounts) return;
    lastAccounts = snapshot.accounts;
    if (snapshot.phase === "unlocked" || snapshot.phase === "none") void sync();
  });
  void sync();
  if (unlockedAt) setTimeout(() => void sync(), SETTLE + 500);

  // "Nicht stören" (by hand or the quiet hours), now and every 10 minutes
  // while the page is open.
  const reportQuiet = async () => {
    try {
      const response = await fetch("/api/chat/status", { cache: "no-store", credentials: "same-origin" });
      if (response.ok) await bridge.quiet(quietReport(await response.json()));
    } catch {}
  };
  void reportQuiet();
  setInterval(() => void reportQuiet(), 10 * 60_000);
}
