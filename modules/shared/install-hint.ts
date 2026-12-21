import { z } from "zod";

// "App installieren" (#1374): a small card at the bottom of the sidebar in
// the browser that points to the apps (Settings → Offline & Geräte →
// Apps). Never inside the desktop app or the iPhone/iPad and Android apps.
// Closing it hides it until the next visit; after INSTALL_HINT_LIMIT closes,
// or once switched off in the settings, it never comes back. Stored per
// person on the server as the number of closes (users.install_hint, NULL =
// 0; modules/mobile/user-install-hint.ts), so it holds on every browser.
// Pure: no React, no DOM, no database.
export const INSTALL_HINT_LIMIT = 3;
export const INSTALL_HINT_STEPS = ["dismiss", "never", "show"] as const;
export type InstallHintStep = (typeof INSTALL_HINT_STEPS)[number];
export const installHintStepSchema = z.enum(INSTALL_HINT_STEPS);

// What a stored value means: a whole number from 0 to the limit.
export function installHintCount(value: z.JSONType | undefined): number {
  const n = Math.floor(z.number().safeParse(value).data ?? 0);
  return Math.min(INSTALL_HINT_LIMIT, Math.max(0, n));
}

// The count after a step: one more close, off for good, or on again.
export function nextInstallHintCount(count: number, step: InstallHintStep): number {
  if (step === "never") return INSTALL_HINT_LIMIT;
  if (step === "show") return 0;
  return Math.min(INSTALL_HINT_LIMIT, installHintCount(count) + 1);
}

// Whether the hint is on at all (the settings' switch).
export function installHintOn(count: number | undefined): boolean {
  return installHintCount(count) < INSTALL_HINT_LIMIT;
}

// Whether the card shows: in a browser only (not in an app), not for guests
// or the demo, while it is on and not closed during this visit.
export function showInstallHint(facts: { count: number | undefined; inApp: boolean; guest: boolean; demo: boolean; closed: boolean }): boolean {
  return !facts.inApp && !facts.guest && !facts.demo && !facts.closed && installHintOn(facts.count);
}
