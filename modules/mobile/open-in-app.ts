// "In der App öffnen" (#972): a page of this instance, opened in a browser
// on a phone, tablet or computer where the person also uses the iPhone,
// iPad or Android app or the desktop app, offers to open it there – through
// the apps' own link flowplan://open?url=<this address>, which every
// installed app takes: the iPhone/Android app (flowplan-app, 1.3 and newer)
// and the desktop app (flowplan-desktop) open it in the profile of this
// instance and ask before adding an instance they do not know yet.
//
// Whether the app is installed cannot be told from a page. The offer comes
// only with a hint that the person uses it:
//
// - the instance knows of a signed-in app session of the account – the
//   iPhone/Android app or the desktop app signed in (modules/mobile/app-usage.ts,
//   GET /api/app-usage), or
// - this browser remembers that the person opened a page in the app from
//   here once (localStorage, never a cookie; nothing is sent).
//
// "Immer in der App öffnen" is remembered in this browser only: the next
// page load goes to the app on its own after a short notice (two seconds,
// "Im Browser bleiben" stops it). Inside the apps' own web views and the
// desktop app nothing of it ever shows. Pure, for the tests; the banner is
// modules/mobile/ui/open-in-app.tsx.
import { z } from "zod";
import type { DeviceOS } from "@/modules/shared/device-os";

export type AppKind = "mobile" | "desktop";
export type AppUsage = { mobile: boolean; desktop: boolean };

// What this browser remembers (localStorage, per device): opened in the app
// once, "always", the banner closed (it stays away for a while).
export const OPEN_IN_APP_KEY = "flowplan-open-in-app";
// This tab: the automatic opening ran or was stopped (sessionStorage) – a
// reload does not start it again, also when no app took the link.
export const OPEN_IN_APP_TAB_KEY = "flowplan-open-in-app-tab";
export type OpenInAppPref = { used?: boolean; always?: boolean; closedAt?: number };
// How long the closed banner stays away.
export const CLOSED_FOR_MS = 30 * 86_400_000;
// The notice before the automatic opening.
export const REDIRECT_DELAY_MS = 2000;

const closedTime = z.number();
export function parsePref(raw: string | null | undefined): OpenInAppPref {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (!z.util.isObject(value)) return {};
    const { used, always } = value;
    const closedAt = closedTime.safeParse(value.closedAt).data;
    return {
      ...(used === true && { used: true }),
      ...(always === true && { always: true }),
      ...(closedAt !== undefined && { closedAt }),
    };
  } catch {
    return {};
  }
}

// The link the apps open: only an https address of a page (not an API
// address or another file), without credentials. The apps check it again.
export function openInAppLink(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  if (url.pathname !== "/") return null;
  return `flowplan://open?${new URLSearchParams({ url: url.href })}`;
}

// Which app could open this browser's pages: the iPhone/iPad/Android app
// on phones and tablets, the desktop app on computers; nothing elsewhere
// (Chrome OS, unknown).
export function appKindFor(os: DeviceOS): AppKind | null {
  if (os === "ios" || os === "ipados" || os === "android") return "mobile";
  if (os === "macos" || os === "windows" || os === "linux") return "desktop";
  return null;
}

export type OpenInAppInput = {
  // Inside an app's web view or the desktop app (modules/ui/native-app.ts →
  // flowplanAppHost): never.
  inApp: boolean;
  kind: AppKind | null;
  href: string;
  pref: OpenInAppPref;
  // The instance's hint; null while it is not known (yet).
  usage: AppUsage | null;
  // This tab already went to the app (or stayed).
  tabDone: boolean;
  now: number;
};
export type OpenInAppOffer = "none" | "banner" | "redirect";

export function openInAppOffer(input: OpenInAppInput): OpenInAppOffer {
  if (input.inApp || !input.kind || !openInAppLink(input.href)) return "none";
  if (input.pref.always) return input.tabDone ? "none" : "redirect";
  const hint = !!input.pref.used || !!input.usage?.[input.kind];
  if (!hint) return "none";
  if (input.pref.closedAt && input.now - input.pref.closedAt < CLOSED_FOR_MS) return "none";
  return "banner";
}

// The preference after a choice in the banner or the notice.
export function nextPref(pref: OpenInAppPref, choice: "open" | "always" | "close" | "not-always", now: number): OpenInAppPref {
  if (choice === "open") return { ...pref, used: true };
  if (choice === "always") return { used: true, always: true };
  if (choice === "not-always") return { used: true, closedAt: now };
  return { ...pref, closedAt: now };
}

// Whether a session's user agent is the iPhone/Android app or the desktop
// app (both name themselves, modules/auth/session-policy.ts → isAppAgent).
export function appKindOfAgent(agent: string | null | undefined): AppKind | null {
  if (/\bFlowplanMobile\//.test(agent || "")) return "mobile";
  if (/\bFlowplanDesktop\//.test(agent || "")) return "desktop";
  return null;
}
