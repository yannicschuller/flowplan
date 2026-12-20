// One way to tick in the hand (#1354, mobile track): ticking a task, lifting
// and dropping something dragged, deleting, a long press that opens a menu,
// a sheet swiped away. In the iPhone/Android app the page asks the app's
// haptics (window.FlowplanApp.haptic, modules/ui/native-app.ts; flowplan-app maps
// it to expo-haptics). In a browser on a phone (Android's Chrome) a short
// navigator.vibrate stands in; desktop browsers, a mouse and iOS Safari
// (no vibrate) stay quiet.

export type HapticKind = "light" | "success" | "warning" | "error";

// How long the browser's fallback vibrates per kind (ms; patterns for the
// notifications).
export const VIBRATION: Record<HapticKind, number | number[]> = {
  light: 8,
  success: [8, 60, 8],
  warning: [12, 80, 12],
  error: [16, 60, 16, 60, 16],
};

type HapticHost = {
  FlowplanApp?: { haptic?: (kind: HapticKind) => void } | null;
  navigator?: { vibrate?: (pattern: number | number[]) => boolean };
  matchMedia?: (query: string) => { matches: boolean };
};

// Only a touch screen without a mouse vibrates (a phone or tablet, not a
// laptop with a touch screen).
const TOUCH_ONLY = "(pointer: coarse) and (hover: none)";

/** Where a tick goes: "app" (the bridge), "vibrate" (the browser's
 *  fallback) or null (nothing). Pure, for the tests. */
export function hapticRoute(host: HapticHost | undefined): "app" | "vibrate" | null {
  if (!host) return null;
  if (typeof host.FlowplanApp?.haptic === "function") return "app";
  if (typeof host.navigator?.vibrate !== "function" || typeof host.matchMedia !== "function") return null;
  try {
    return host.matchMedia(TOUCH_ONLY).matches ? "vibrate" : null;
  } catch {
    return null;
  }
}

/** A short tick: the app's haptics, else a vibration on touch-only screens. */
export function haptic(kind: HapticKind = "light", host: HapticHost | undefined = typeof window === "undefined" ? undefined : (window as unknown as HapticHost)) {
  try {
    const route = hapticRoute(host);
    if (route === "app") host!.FlowplanApp!.haptic!(kind);
    else if (route === "vibrate") host!.navigator!.vibrate!(VIBRATION[kind]);
  } catch {}
}
