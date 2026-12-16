import { useSyncExternalStore } from "react";

// The desktop app's own settings (flowplan#1191; flowplan-desktop's README
// "Settings"): on Windows and Linux its menu bar hides until Alt is
// pressed, so "File → Settings…" is easy to miss and people look for the
// instance rail or the tray icon in these settings instead. Inside the app
// (desktop newer than 1.5.0), window.FlowplanDesktop.openAppSettings opens
// its settings window at one of these sections; the app checks the name
// again, and anything else opens the settings as they are. Nothing comes
// back. Browsers and older apps have no such function: then nothing about
// the desktop app shows (Settings → Offline & devices → "Desktop-App", the
// search's desktop entries in modules/settings-kit/settings-sections.ts).
export const DESKTOP_SETTINGS_SECTIONS = ["general", "tray", "start", "calls", "rail", "capture", "search", "notifications", "offline", "data", "spelling", "apple-intelligence", "updates"] as const;
export type DesktopSettingsSection = (typeof DESKTOP_SETTINGS_SECTIONS)[number];

type DesktopBridge = { openAppSettings?: unknown } | null;
type Host = { FlowplanDesktop?: DesktopBridge } | undefined;
function hostWindow(): Host {
  const host: (Window & { FlowplanDesktop?: DesktopBridge }) | undefined = globalThis.window;
  return host;
}

// The app's function, or null outside the desktop app (and in older apps). Pure, for the tests.
export function desktopSettingsOpener(host: Host = hostWindow()): ((section?: DesktopSettingsSection) => void) | null {
  const open = host?.FlowplanDesktop?.openAppSettings;
  if (!(open instanceof Function)) return null;
  return (section) => {
    open.call(host?.FlowplanDesktop, section);
  };
}

// Opens the desktop app's settings (at `section`); false outside the app.
export function openDesktopSettings(section?: DesktopSettingsSection, host: Host = hostWindow()): boolean {
  const open = desktopSettingsOpener(host);
  if (!open) return false;
  try {
    open(section && DESKTOP_SETTINGS_SECTIONS.includes(section) ? section : undefined);
  } catch {
    return false;
  }
  return true;
}

// For rendering: false on the server and in the first render, so hydration
// matches; the bridge's answer right after (it is there before the page runs).
const noChange = () => () => {};
export function useDesktopSettings(): boolean {
  return useSyncExternalStore(noChange, () => !!desktopSettingsOpener(), () => false);
}
