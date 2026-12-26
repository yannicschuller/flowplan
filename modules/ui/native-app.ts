import { useSyncExternalStore } from "react";
import type { DeviceOS } from "@/modules/shared/device-os";
import { z } from "zod";

// The apps for iPhone, iPad and Android (flowplan-app) put `window.FlowplanApp`
// into their web view. The page tells the app when something changed, so its
// widgets, badge and Live Activity follow at once, and hands files to it,
// because the web views cannot download them. Everything is optional: in a
// browser, or with an older app, nothing happens.
declare global {
  interface Window {
    FlowplanApp?: FlowplanApp;
    FlowplanDesktop?: FlowplanDesktop;
  }
  interface Navigator { standalone?: boolean }
}

type FlowplanApp = {
  ai?: unknown;
  // Speech recognition on the device (modules/ui/native-speech.ts).
  speech?: unknown;
  offline?: import("./offline-store").AppOfflineBridge;
  platform: "ios" | "android";
  version: string;
  // Re-reads the summary (unread notifications, tasks, running timer).
  refresh?: () => void;
  // Shows the system share sheet ("Save to Files", AirDrop, other apps).
  saveFile?: (name: string, base64: string, type: string) => void;
  // A short vibration for confirmations.
  haptic?: (kind: "light" | "success" | "warning" | "error") => void;
  // The app's own settings (server, notifications, app lock).
  openSettings?: () => void;
  // The app's profiles: switch to or add another instance, or change the
  // address of one never signed in (#69; app 1.1 and newer).
  openProfiles?: () => void;
  // The app's own sheet of its profiles (name, address, the active one
  // checked; add and manage): "Profil wechseln …" in the workspace menu and
  // a long press on the own account row. Takes nothing and answers nothing –
  // the page never learns the person's other instances.
  openProfileSwitcher?: () => void;
  // Whether "back" (window.FlowplanNavigation, modules/settings-kit/app-back.ts) would do
  // something: the app offers its back gesture only then.
  backState?: (canGoBack: boolean) => void;
  // iPhone and iPad (apps newer than 1.0.12, #285): what the swipe from the
  // left edge does – "drawer" turns the app's back swipe off (the page opens
  // the sidebar from the very edge), "back" keeps it (modules/app-shell/edge-swipe.ts).
  // Apps without it keep their back swipe.
  edgeSwipe?: (mode: "drawer" | "back", options?: { android?: boolean }) => void;
  // Whether the swipe from the right edge would go forward now (#647,
  // modules/app-shell/forward-swipe.ts; apps 1.1.11 and newer): on Android the app then
  // keeps a strip of the right edge from the system's back gesture, so the
  // swipe reaches the page. Its presence says the app does that.
  forwardState?: (canGoForward: boolean) => void;
  // iPhone and iPad (#1315; flowplan-app with the edge hold): while true,
  // the app's back swipe from the left edge leaves the finger to the page –
  // a block handle held at the screen's edge drags its block. The page sends
  // false when the finger lets go; the app also lets go by itself after a
  // while. Apps without it keep their back swipe as before.
  edgeHold?: (held: boolean) => void;
  // iPhone and iPad: the camera's document scanner. The app saves the scan
  // as a PDF with the text it recognised at the end of this page (or
  // record), through its own API (modules/mobile/mobile-capture.ts); the open editor
  // gets it like any change from elsewhere.
  scanDocument?: (target: { pageId: string; rowId?: string }) => void;
  // The app's own capture sheet (flowplan#1042; apps newer than 1.3.1): the
  // one that opens from the widgets, offline too, with the shorthand chips
  // (POST /api/mobile/capture/parse) and the target search. Quick capture
  // (⌘⇧N, the palette, the start page, the #capture quick action) opens it
  // instead of the page's own dialog (nativeQuickCapture); browsers and
  // older apps keep the dialog.
  quickCapture?: () => void;
  // Opens an address of this instance in Safari / the browser (a
  // configuration profile installs only from there: modules/calendar/ui/caldav-profile.tsx).
  openInBrowser?: (url: string) => void;
  // Records a voice note in the app, transcribed on the device where it can
  // (modules/mobile/native-voice.ts).
  recordVoiceNote?: (request: { id: string; summarize: boolean; serverTranscription: boolean }) => void;
  // The global shortcuts for the hardware keyboard: the app makes key
  // commands of them (modules/mobile/app-shortcuts.ts).
  shortcuts?: (commands: unknown[]) => void;
  // iPad: a page of the instance in a window of its own (only offered where
  // the app can open windows).
  openWindow?: (url: string) => void;
  // iPhone and iPad: handwriting recognition on the device; answers with
  // the event "flowplan:ink-recognized" (contract: modules/notebooks/ink/recognition.ts).
  recognizeInk?: (request: import("@/modules/shared/native-app-types").InkRecognitionRequest) => void;
  // Sign-in with passkeys ("passkey" is null) or SSO through the system's
  // sheet, answered with the event "flowplan:sign-in" (modules/auth/app-sign-in.ts;
  // apps newer than 1.0.5, #109).
  signIn?: (via: "sso" | null) => void;
  // Adding a passkey in the system's sign-in sheet (apps newer than 1.0.17):
  // the one-time link of /api/auth/passkey-app-link, answered with the
  // event "flowplan:passkey" ({ status: "added" | "cancelled" | "failed" };
  // modules/auth/app-passkey.ts).
  addPasskey?: (url: string) => void;
  // This device's key for this instance (apps newer than 1.0.5): the
  // password form sends it, so the sign-in lasts as long as the app's
  // (modules/auth/app-devices.ts).
  deviceKey?: AppDeviceKey;
  // Where offline use stands on this device (apps newer than 1.0.11): the
  // app offers to switch it on once and shows it in its settings; it asks
  // with the events "flowplan:offline-enable" / "flowplan:offline-status"
  // (modules/mobile/app-offline-offer.ts).
  offlineStatus?: (status: import("@/modules/shared/native-app-types").AppOfflineStatus) => void;
  // Printing (#424; apps newer than 1.1.2): their web views ignore
  // window.print(), so the page hands its lean print copy – styles and
  // pictures inside, at most modules/shared/print-way.ts APP_PRINT_MAX_CHARS – to the
  // app, which opens the system's print dialog (a printer or "Save as PDF").
  print?: (request: import("@/modules/shared/native-app-types").AppPrintRequest) => void;
  // Calls (#955; apps newer than 1.2.2): the app runs a call natively
  // (WebRTC in the app, CallKit / Android's call notification, the
  // microphone in the background, picture in picture). `join` hands the
  // call of a page, conversation or meeting to it; false when the app does
  // not take it now (the page then runs the call itself). `token` and
  // `expiresAt`: a call token for the app's own requests of this call only
  // (modules/calls/app-tokens.ts) – the app never reads the page's session.
  calls?: { join: (context: { kind: string; id: string; token?: string; expiresAt?: number }) => boolean };
  // The system's text size as a factor from 1 to 1.5 (#1570; apps newer than
  // 1.6.0): read in <head>, a change comes as the event
  // "flowplan:text-scale" (modules/shared/app-text-scale.ts).
  textScale?: number;
  // Face ID, Touch ID or the fingerprint for the locks (flowplan-app's
  // biometric unlock; modules/ui/app-biometric.ts): secrets the page made, kept in
  // the keychain / Keystore behind the biometrics, per slot.
  biometricUnlock?: import("@/modules/shared/native-app-types").AppBiometricBridge;
};
// Made by the app per instance on first launch, kept in the system's key
// store: a public id and its secret.
export type AppDeviceKey = { id: string; secret: string };

export function nativeApp(): FlowplanApp | undefined {
  if (typeof window === "undefined") return undefined;
  return window.FlowplanApp;
}

// Opens the app's own settings, where the calendars of this phone or tablet
// are chosen (app 1.6 and newer); undefined anywhere else (#1756).
export function deviceCalendarSettings(app = nativeApp()): (() => void) | undefined {
  const [major = 0, minor = 0] = (app?.version ?? "").split(".").map((n) => Number.parseInt(n, 10) || 0);
  if (!app?.openSettings || major < 1 || (major === 1 && minor < 6)) return undefined;
  return () => app.openSettings?.();
}

// Opens the phone app's own settings; false outside it.
export function openMobileSettings(app = nativeApp()): boolean {
  if (typeof app?.openSettings !== "function") return false;
  app.openSettings();
  return true;
}
// For rendering: false on the server and in the first render.
export function useMobileSettings(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => typeof nativeApp()?.openSettings === "function",
    () => false,
  );
}

// A held handle keeps the app's back swipe away (#1315, FlowplanApp.edgeHold).
export function holdAppEdge(held: boolean) {
  try {
    nativeApp()?.edgeHold?.(held);
  } catch {}
}

// The desktop app (flowplan-desktop) puts `window.FlowplanDesktop` into the
// pages of its own instance. Electron has no Web Push, so the desktop app
// fetches new notifications itself (GET /api/notifications) and shows them as
// system notifications with the badge on its icon. Older versions of the app
// have no bridge; they still name themselves in the user agent.
// What the desktop app's test notification did: whether the system has
// notifications at all, whether it took this one (Windows reports a failure;
// a notification it drops silently still counts as shown), whether the app's
// notifications are on, and whether it was refused for coming too soon.
export type DesktopNotificationTestResult = { supported: boolean; shown: boolean; enabled: boolean; throttled?: boolean };
type FlowplanDesktop = {
  ai?: unknown;
  speech?: unknown;
  platform: "desktop";
  version: string;
  notifications?: {
    enabled: () => Promise<boolean>;
    setEnabled: (on: boolean) => Promise<boolean>;
    // Asks again at once (the badge after reading notifications).
    refresh?: () => void;
    // One system notification on this computer (desktop 1.5.1 and newer,
    // flowplan#1241): the push test does not reach the desktop app.
    test?: () => Promise<DesktopNotificationTestResult>;
  };
  // The app's spell checker (Electron's, in the languages chosen in the
  // app): the text menu offers its suggestions for a misspelled word – the
  // editor keeps its own right-click menu, so the app's native one with the
  // suggestions does not appear there (desktop 1.1 and newer).
  spelling?: {
    check: (word: string) => { misspelled: boolean; suggestions: string[] };
    addWord: (word: string) => Promise<boolean>;
  };
  // Cut, copy and paste as the app's own commands on this page (desktop
  // newer than 1.5.0): the text menu's right-click row – paste gets the real
  // clipboard, HTML and images too. Only right after the person's click;
  // true when it ran (modules/ui/text-menu-clipboard.ts).
  edit?: import("./text-menu-clipboard").DesktopEdit;
  // A page of this instance in a window of its own (desktop 1.1 and newer).
  openWindow?: (url: string) => void;
  // Back and forward (#125, modules/settings-kit/history-nav.ts): the page reports whether
  // there is a step (the menu items' state) and runs the app's commands –
  // the menu items, the trackpad's swipe, the mouse's side buttons.
  history?: import("@/modules/shared/native-app-types").DesktopHistory;
  // This computer's key for this instance (desktop newer than 1.3.0),
  // like FlowplanApp.deviceKey.
  deviceKey?: AppDeviceKey;
  // Where passkeys sign in (#165, desktop newer than 1.3.1): "window" – the
  // page's own WebAuthn, Windows Hello over the app (Windows) – or
  // "browser", the hand-off to the system browser (macOS, Linux).
  passkeys?: "window" | "browser";
  // The operating system (desktop newer than 1.3.12): "darwin", "win32" or
  // "linux". Older apps: the user agent tells (desktopOnMac).
  os?: string;
  // "Im Marketplace veröffentlichen …" (desktop newer than 1.3.7): the page
  // arms its next window.open to the marketplace (the configured origin),
  // which then opens in a window of the app with window.opener for the
  // hand-over (modules/shared/marketplace-handover.ts) – older apps send every other
  // site to the system browser, without an opener.
  marketplaceWindow?: boolean;
  armMarketplaceWindow?: (origin: string) => boolean;
  // "Passkey hinzufügen" through the default browser (desktop newer than
  // 1.3.11, macOS): opens the one-time link of /api/auth/passkey-app-link
  // there (only on the window's own instance); true when it opened. The
  // window learns the result from passkey-app-status (modules/auth/app-passkey.ts).
  addPasskeyInBrowser?: (url: string) => Promise<boolean>;
  // An incoming ring (#955; desktop newer than 1.4.4): the app shows a system
  // notification with Accept / Decline while its window is not in front.
  // The ring as JSON text ({ call, context, by, at, quiet }); the answer
  // comes back as the window event "flowplan:call-answer" with the detail
  // JSON text { call, accept } (text, so it crosses the app's isolated world).
  callRing?: (ring: string) => void;
  // A call runs in this page (true) or ended (false): the app's own global
  // shortcut "Stummschalten im Anruf" is active only meanwhile; pressed, it
  // sends the window event "flowplan:call-mute" (modules/calls/ui/
  // call-view-controls.tsx).
  callActive?: (on: boolean) => void;
  // The window's frame (desktop 1.5.0, its README "Window frame", contract
  // version 1; modules/ui/desktop-chrome.ts): the page opts in on every
  // load – it leaves room for the traffic lights in its top bar (macOS), for
  // the window buttons over its right end (Windows and Linux, `overlay`,
  // #1374) and lets Mica show through its sidebar (Windows 11). The state
  // comes as attributes on <html> (data-desktop-titlebar="inset" | "overlay",
  // data-desktop-material="mica", data-desktop-fullscreen) and the custom
  // properties --desktop-titlebar-inset-left / --desktop-titlebar-height.
  windowChrome?: {
    get?: () => DesktopWindowChrome;
    optIn: (features: { titleBar?: boolean; material?: boolean; overlay?: boolean }) => void;
    onChange?: (callback: (chrome: DesktopWindowChrome) => void) => void;
  };
  // false when the app's setting "Restore windows and tabs" is off: the
  // tabs start without the layout kept on this device (modules/app-shell/ui/frame-tabs.tsx).
  restoreLayout?: boolean;
  // "Available offline" (desktop 1.5.0, its README; modules/offline/ui/offline.ts):
  // the pages the app wants kept besides the person's own "Keep offline"
  // (newest first) and its limit for record contents and files in bytes;
  // the page reports its copy back – on or off, the kept items and the
  // bytes per page where known. The menu item "File → Available Offline"
  // sends the window event "flowplan:offline-keep" (DESKTOP_OFFLINE_KEEP).
  offline?: {
    version: 1;
    pages(): Promise<{ version: 1; limit: number; pages: string[] }>;
    report(state: { enabled: boolean; keep: import("@/modules/shared/offline-keep").KeepItem[]; sizes?: Record<string, number> }): void;
  };
  // The instance rail (desktop 1.5.0, its README "Instance rail", contract
  // version 1; modules/workspaces/desktop-identity.ts): the workspace in front reports its
  // symbol and accent and whether the signed-in person is in a call or has
  // do-not-disturb on – the profile's tile and its dots. Nothing about
  // anyone else.
  identity?: import("@/modules/shared/native-app-types").DesktopIdentityBridge;
  // Touch ID for the mail vault (Mac app newer than 1.5.1; its touch-id.js,
  // contract version 1; modules/ui/app-biometric.ts).
  touchId?: import("@/modules/shared/native-app-types").DesktopTouchId;
  // The app's own settings window at one of its sections (flowplan#1191,
  // desktop newer than 1.5.0; modules/ui/desktop-settings.ts).
  openAppSettings?: (section?: import("./desktop-settings").DesktopSettingsSection) => void;
};
export type DesktopWindowChrome = {
  version: 1;
  titleBar: "inset" | "overlay" | "native";
  insetLeft: number;
  height: number;
  fullScreen: boolean;
  material: "mica" | "none";
  restoreLayout: boolean;
};
export function desktopApp(host: (Partial<Window> & { FlowplanDesktop?: FlowplanDesktop }) | undefined = typeof window === "undefined" ? undefined : window): FlowplanDesktop | undefined {
  return host?.FlowplanDesktop;
}
// Passkeys right here in the desktop app's window (#165): only where the app
// says so – on Windows, where Chromium hands WebAuthn to Windows Hello.
// Older apps and the app on macOS and Linux hand passkeys to the browser
// (modules/auth/desktop-sign-in.ts).
export function desktopPasskeysInWindow(
  app: { passkeys?: unknown } | undefined = desktopApp(),
  agent: string = typeof navigator === "undefined" ? "" : navigator.userAgent,
): boolean {
  return /FlowplanDesktop\//.test(agent) && app?.passkeys === "window";
}
// The desktop app on a Mac: the bridge says so (os, desktop newer than
// 1.3.12), older apps by their user agent (Electron's "Macintosh").
export function desktopOnMac(
  app: { os?: unknown } | undefined = desktopApp(),
  agent: string = typeof navigator === "undefined" ? "" : navigator.userAgent,
): boolean {
  if (!/FlowplanDesktop\//.test(agent)) return false;
  const os = z.string().min(1).safeParse(app?.os).data;
  if (os) return os === "darwin";
  return /\bMacintosh\b|\bMac OS X\b/.test(agent);
}
// How the sign-in page offers passkeys in the desktop app: "browser" – the
// hand-off only (macOS without Touch ID, Linux, older apps); "window" – the
// page's own WebAuthn, Windows Hello over the app (#165); "keychain" – a Mac
// whose window has Touch ID (#356): that authenticator only sees passkeys
// made in the app, never the iCloud Keychain, so "Mit Passkey anmelden" is
// the hand-off (the browser has the Keychain) and the app's Touch ID the
// second way. null: not the desktop app.
export type DesktopPasskeySignIn = "browser" | "window" | "keychain";
export function desktopPasskeySignIn(
  app: { passkeys?: unknown; os?: unknown } | undefined = desktopApp(),
  agent: string = typeof navigator === "undefined" ? "" : navigator.userAgent,
): DesktopPasskeySignIn | null {
  if (!/FlowplanDesktop\//.test(agent)) return null;
  if (!desktopPasskeysInWindow(app, agent)) return "browser";
  return desktopOnMac(app, agent) ? "keychain" : "window";
}
// The desktop app where its window cannot create or use passkeys (macOS and
// Linux, and older apps): Electron offers no authenticator there, so
// navigator.credentials never answers. Adding one goes through the browser.
export function desktopPasskeysInBrowser(
  app: { passkeys?: unknown } | undefined = desktopApp(),
  agent: string = typeof navigator === "undefined" ? "" : navigator.userAgent,
): boolean {
  return /FlowplanDesktop\//.test(agent) && !desktopPasskeysInWindow(app, agent);
}
// The desktop app can open "Passkey hinzufügen" in the default browser
// (addPasskeyInBrowser): on a Mac the passkey then lands in the iCloud
// Keychain instead of only this app's Touch ID. Older apps keep their way.
export function desktopPasskeyLink(
  app: { addPasskeyInBrowser?: unknown } | undefined = desktopApp(),
  agent: string = typeof navigator === "undefined" ? "" : navigator.userAgent,
): boolean {
  return /FlowplanDesktop\//.test(agent) && typeof app?.addPasskeyInBrowser === "function";
}
// The iPhone, iPad and Android app: its web view offers passkeys only for
// domains built into the app, never for a self-hosted instance, so adding
// one fails there ("Passkey wurde nicht angelegt"). Signing in already goes
// through the system browser (modules/auth/desktop-sign-in.ts); adding one does too.
// "open": the app can open the page in the browser (openInBrowser),
// "note": an older app – say where to do it; null: not in the app. Apps with
// addPasskey make it in the sign-in sheet instead (modules/auth/app-passkey.ts).
export function appPasskeysInBrowser(
  app: { platform?: string; openInBrowser?: unknown } | undefined = nativeApp(),
  agent: string = typeof navigator === "undefined" ? "" : navigator.userAgent,
): "open" | "note" | null {
  const inApp = !!app || /\bFlowplanMobile\//.test(agent);
  if (!inApp) return null;
  return typeof app?.openInBrowser === "function" ? "open" : "note";
}
// The device key of the app the page runs in, if it has one (checked; the
// server checks again). Without one – a browser, or an older app – a
// password sign-in lasts like a browser's.
const deviceKeyOf = z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/), secret: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/) });
export function appDeviceKey(
  app: { deviceKey?: unknown } | undefined = nativeApp() ?? desktopApp(),
): AppDeviceKey | null {
  return deviceKeyOf.safeParse(app?.deviceKey).data ?? null;
}
export const inDesktopApp = () => typeof navigator !== "undefined" && /FlowplanDesktop\//.test(navigator.userAgent);

// Inside one of the Flowplan apps – iPhone, iPad, Android (FlowplanApp) or
// the desktop app (FlowplanDesktop) – rather than a browser: by the bridge
// or, for older apps without one, the user agent. Texts that speak of "the
// browser" say "the device" there. Pure, for the tests.
export function flowplanAppHost(
  host: { FlowplanApp?: unknown; FlowplanDesktop?: unknown } | undefined = typeof window === "undefined" ? undefined : window,
  agent: string = typeof navigator === "undefined" ? "" : navigator.userAgent,
): boolean {
  return !!host?.FlowplanApp || !!host?.FlowplanDesktop || /\bFlowplan(Mobile|Desktop)\//.test(agent);
}
// The same for rendering: false on the server and in the first render,
// so hydration matches; the app's answer right after.
const noChange = () => () => {};
export function useInFlowplanApp(): boolean {
  return useSyncExternalStore(noChange, () => flowplanAppHost(), () => false);
}

// How "Im Marketplace veröffentlichen …" reaches the marketplace's submit
// page. "handover": window.open with an opener and the package by
// postMessage – in a browser, and in a desktop app that opens the
// marketplace in a window of its own (marketplaceWindow). "desktop-file":
// older desktop apps open other sites in the system browser, without an
// opener; "app-file": the iPhone, iPad and Android app's web view does the
// same. Both get the package as a file and the marketplace's submit page
// to upload it.
export type MarketplacePublishWay = "handover" | "desktop-file" | "app-file";
export function marketplacePublishWay(
  desktop: { marketplaceWindow?: unknown; armMarketplaceWindow?: unknown } | undefined = desktopApp(),
  app: { platform?: string } | undefined = nativeApp(),
  agent: string = typeof navigator === "undefined" ? "" : navigator.userAgent,
): MarketplacePublishWay {
  if (app?.platform === "ios" || app?.platform === "android" || /\bFlowplanMobile\//.test(agent)) return "app-file";
  if (desktop || /FlowplanDesktop\//.test(agent))
    return desktop?.marketplaceWindow === true && typeof desktop.armMarketplaceWindow === "function" ? "handover" : "desktop-file";
  return "handover";
}
// Arms the desktop app's marketplace window right before window.open (a
// no-op elsewhere); false when the app did not arm it.
export function armDesktopMarketplace(origin: string, desktop: Pick<FlowplanDesktop, "marketplaceWindow" | "armMarketplaceWindow"> | undefined = desktopApp()) {
  try {
    return desktop?.marketplaceWindow === true && desktop.armMarketplaceWindow?.(origin) === true;
  } catch {
    return false;
  }
}

// A page in a window of its own: the iPad app and the desktop app can.
export function openInWindow(): ((url: string) => void) | undefined {
  const app = nativeApp()?.openWindow;
  if (app) return app;
  const desktop = desktopApp()?.openWindow;
  return desktop ? (url) => desktop(url) : undefined;
}

// "Open in desktop app": the page as a knote://open link, which the
// desktop app (installed on macOS, Windows or Linux) opens in the profile of
// this instance – or asks before adding the instance. Offered in a browser
// on a computer only: not inside the desktop app itself, not in the mobile
// apps, not on phones and tablets.
export function desktopPageLink(origin: string, pageId: string, rowId?: string | null) {
  const params = new URLSearchParams({ instance: origin, page: pageId });
  if (rowId) params.set("row", rowId);
  return `knote://open?${params}`;
}
export function offerDesktopApp(os: DeviceOS, inDesktop: boolean, app: { platform?: string } | undefined) {
  return !inDesktop && !app && (os === "macos" || os === "windows" || os === "linux");
}

// Why this device cannot keep an offline copy: the iPhone and iPad app's
// web view (WKWebView) runs no service worker for an instance's address –
// iOS allows them in apps only for a fixed list of domains – so the
// browser's way does not work there; elsewhere the browser lacks it (no
// secure connection, no service worker).
export function offlineUnsupportedReason(
  app: { platform?: string } | undefined = nativeApp(),
  agent: string = typeof navigator === "undefined" ? "" : navigator.userAgent,
): "ios-app" | "browser" {
  if (app?.platform === "ios") return "ios-app";
  if (!app && /FlowplanMobile\//.test(agent) && /iPhone|iPad|iPod|Macintosh/.test(agent)) return "ios-app";
  return "browser";
}

// "Switch profile" at the bottom of the sign-in pages (#69):
// inside the iPhone, iPad and Android app the way to its profiles – another
// instance, or another address for this one before signing in. "bridge":
// the app's openProfiles (app 1.1+, which brings the person back to this
// page on Cancel); "link": older apps, whose web view hands the link
// flowplan://change-server to the app (every version since 1.0.1 opens its
// profiles with it, the same as the icon's quick action). Nothing in a
// browser or the desktop app, which keeps its instances itself.
export const APP_PROFILES_LINK = "flowplan://change-server";
export function appProfilesAction(
  app: { platform?: string; openProfiles?: unknown } | undefined = nativeApp(),
  agent: string = typeof navigator === "undefined" ? "" : navigator.userAgent,
): "bridge" | "link" | null {
  if (app && typeof app.openProfiles === "function") return "bridge";
  if (app?.platform === "ios" || app?.platform === "android" || /\bFlowplanMobile\//.test(agent)) return "link";
  return null;
}
export function openAppProfiles() {
  try {
    nativeApp()?.openProfiles?.();
  } catch {}
}

// "Profil wechseln …" in the workspace menu and the long press on the own
// account row: inside the iPhone, iPad and Android app only. "switcher": the
// app's own sheet of its profiles (openProfileSwitcher); "profiles": older
// apps with openProfiles only get their profile screen; null: nothing (a
// browser, the desktop app with its own menu and ⇧⌘P, apps before
// openProfiles). Pure, for the tests.
export type ProfileSwitcherWay = "switcher" | "profiles";
export function profileSwitcherWay(
  app: { openProfileSwitcher?: unknown; openProfiles?: unknown } | undefined = nativeApp(),
): ProfileSwitcherWay | null {
  if (typeof app?.openProfileSwitcher === "function") return "switcher";
  if (typeof app?.openProfiles === "function") return "profiles";
  return null;
}
// The same for rendering: null on the server and in the first render.
export function useProfileSwitcherWay(): ProfileSwitcherWay | null {
  return useSyncExternalStore(noChange, () => profileSwitcherWay(), () => null);
}
export function openProfileSwitcher(app: Pick<FlowplanApp, "openProfileSwitcher" | "openProfiles"> | undefined = nativeApp()) {
  const way = profileSwitcherWay(app);
  try {
    if (way === "switcher") app?.openProfileSwitcher?.();
    else if (way === "profiles") app?.openProfiles?.();
  } catch {}
  return way;
}

// Whether the app here can scan documents (newer iOS apps).
export const nativeScanAvailable = () => typeof nativeApp()?.scanDocument === "function";
export function nativeScan(pageId: string, rowId?: string) {
  try {
    nativeApp()?.scanDocument?.({ pageId, ...(!!rowId && { rowId }) });
  } catch {}
}

// Quick capture in the app's own sheet (flowplan#1042): true when the app
// took it – the page then opens no dialog of its own.
export function nativeQuickCapture() {
  const app = nativeApp();
  if (typeof app?.quickCapture !== "function") return false;
  const open = app.quickCapture;
  try {
    open();
    return true;
  } catch {
    return false;
  }
}

let refreshTimer: ReturnType<typeof setTimeout> | undefined;
// Several changes in a row lead to one refresh.
export function nativeRefresh() {
  const app = nativeApp(),
    desktop = desktopApp()?.notifications;
  if (!app?.refresh && !desktop?.refresh) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    try {
      app?.refresh?.();
    } catch {}
    try {
      desktop?.refresh?.();
    } catch {}
  }, 800);
}

// Signed in on this page, which now loads again: the app registers this device
// with every page load, but the one right after a password sign-in was seen to
// be missing (an iPhone). The page then says once more that there is
// something new, and an app without its device token registers.
const SIGNED_IN = "flowplan-signed-in";
export function markSignedIn() {
  if (!nativeApp()?.refresh) return;
  try {
    sessionStorage.setItem(SIGNED_IN, "1");
  } catch {}
}
export function nativeSignedIn() {
  try {
    if (!sessionStorage.getItem(SIGNED_IN)) return;
    sessionStorage.removeItem(SIGNED_IN);
  } catch {
    return;
  }
  nativeRefresh();
}

// Hands a file to the app; false when there is no app to take it.
export async function nativeSaveFile(name: string, blob: Blob) {
  const app = nativeApp();
  if (!app?.saveFile) return false;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  app.saveFile(name, btoa(binary), blob.type || "application/octet-stream");
  return true;
}
