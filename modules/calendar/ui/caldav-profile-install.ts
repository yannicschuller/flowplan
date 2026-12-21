// Installing a calendar configuration profile (modules/calendar/ui/caldav-profile.tsx),
// apart from the settings section so a calendar view or the contacts can
// offer it without loading that section.
import { nativeApp } from "@/modules/ui/native-app";
import { api } from "@/modules/ui/ui/ui";

type CalendarRef = { pageId: string; viewId: string };
const appleDevice = () =>
  typeof navigator !== "undefined" && (/iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
// Whether this device can take the profile directly (the app, Safari, a Mac).
export const canInstallProfile = () => !!nativeApp()?.openInBrowser || appleDevice();

// A profile link for these calendars, opened where it installs; the link
// itself when this device cannot install it (shown as QR code).
export async function installProfile(calendars: CalendarRef[]) {
  const { url } = await api<{ url: string }>("/api/calendar-profile", { calendars });
  const app = nativeApp();
  // Profiles install from Safari only, not from the app's web view.
  if (app?.openInBrowser) app.openInBrowser(url);
  else if (appleDevice()) location.assign(url);
  else return url;
  return null;
}

