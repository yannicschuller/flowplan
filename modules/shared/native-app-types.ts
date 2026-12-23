// What the bridges to the native app shells carry (modules/ui/native-app.ts):
// the iPhone, iPad and Android app (window.FlowplanApp) and the desktop app
// (window.FlowplanDesktop). Types only, so the bridge knows none of the
// features that use it.

// Handwriting to read (FlowplanApp.recognizeInk, modules/notebooks/ink/recognition.ts).
export type InkRecognitionRequest = {
  id: string;
  width: number;
  height: number;
  strokes: { points: [number, number][] }[];
};

// Where offline use stands here (FlowplanApp.offlineStatus, modules/mobile/app-offline-offer.ts).
export type AppOfflineReason = "unsupported" | "insecure" | "guest" | "demo" | "storage" | "offline";
export type AppOfflineResult = "done" | "incomplete" | "signed-out" | "failed";
export type AppOfflineStatus = {
  version: number;
  // Offline use can be switched on here now.
  available: boolean;
  reason?: AppOfflineReason;
  // On for this person on this device.
  enabled: boolean;
  // Being stored right now (switched on from the app or the settings).
  busy: boolean;
  progress?: [number, number];
  // How the last run started from the app ended.
  result?: AppOfflineResult;
  // From the copy's marker (modules/ui/offline-marker.ts OfflineMarker).
  since?: number;
  lastRefresh?: number;
  pages?: number;
  bytes?: number;
  appBytes?: number;
};

// Printing in the app (modules/shared/print-way.ts).
// What the app's print request carries (FlowplanApp.print).
export type AppPrintRequest = { html: string; title: string; paper: "a4" | "letter" | null };

// Back and forward in the desktop app (FlowplanDesktop.history, modules/settings-kit/history-nav.ts).
export type DesktopHistory = {
  state?: (back: boolean, forward: boolean) => void;
  onCommand?: (callback: (command: string) => void) => void;
};

// The workspace in front, the call and do-not-disturb, reported to the
// desktop app's rail (FlowplanDesktop.identity, modules/workspaces/desktop-identity.ts).
export type DesktopIdentityWorkspace = {
  name: string;
  icon: string | null;
  iconImage?: string;
  iconSvg?: string;
  accent: string | null;
};
export type DesktopIdentity = { version: 1; workspace: DesktopIdentityWorkspace; call: boolean; dnd: boolean };
export type DesktopIdentityBridge = { version: 1; report: (state: DesktopIdentity) => void };

// The biometric unlock bridge of the iPhone, iPad and Android app (modules/ui/app-biometric.ts).
export type AppBiometricSlot = "unlock" | "mail";
export type AppBiometricKind = "face" | "fingerprint" | "iris" | "biometrics";
export type AppBiometricStatus = { available: boolean; kind: AppBiometricKind | null; slots: AppBiometricSlot[] };
export type AppBiometricBridge = {
  version: number;
  status: () => Promise<AppBiometricStatus>;
  save: (slot: AppBiometricSlot, secret: string) => Promise<void>;
  read: (slot: AppBiometricSlot) => Promise<string>;
  remove: (slot: AppBiometricSlot) => Promise<void>;
};

// What the desktop app's bridge answers: an Error would lose its code on
// the way into the page.
export type DesktopAnswer<T> = { ok: true; value: T } | { ok: false; error: string };
export type DesktopTouchId = {
  version: number;
  status: () => Promise<DesktopAnswer<AppBiometricStatus>>;
  save: (slot: AppBiometricSlot, secret: string) => Promise<DesktopAnswer<void>>;
  read: (slot: AppBiometricSlot) => Promise<DesktopAnswer<string>>;
  remove: (slot: AppBiometricSlot) => Promise<DesktopAnswer<void>>;
};
