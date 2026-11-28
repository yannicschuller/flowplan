// The phone layout's media queries, shared by every script that asks (#680).
// The style sheets switch at "max-width: 767.98px" (#510: fractional widths
// such as 767.2 px – half a screen at 125 % – match neither 767px nor
// 768px); a script that asked for 767px docked the side panel and the Ask
// panel in that gap while the CSS drew a bottom sheet.
export const PHONE_BELOW = 768;
// The phone layout (app/globals.css): drawer, bottom sheets, tab bar.
export const PHONE_MEDIA = "(max-width: 767.98px)";
// From here the sidebar docks (the other side of PHONE_MEDIA).
export const TABLET_UP_MEDIA = `(min-width: ${PHONE_BELOW}px)`;
// A phone held in the hand: a touch screen in the phone layout.
export const TOUCH_PHONE_MEDIA = `(pointer: coarse) and ${PHONE_MEDIA}`;

type MediaWindow = { matchMedia?: (query: string) => MediaQueryList };
const host = (): MediaWindow | undefined => (typeof window === "undefined" ? undefined : window);

// Whether `query` matches right now; false without a window (server).
export function mediaMatches(query: string, win: MediaWindow | undefined = host()) {
  return typeof win?.matchMedia === "function" && win.matchMedia(query).matches;
}

// Whether the phone layout applies right now.
export const isPhoneLayout = (win: MediaWindow | undefined = host()) => mediaMatches(PHONE_MEDIA, win);

// The subscribe/snapshot pair for useSyncExternalStore (components/use-media.ts):
// told on every change of `query`; nothing to watch without a window.
export function mediaStore(query: string, win: MediaWindow | undefined = host()) {
  return {
    subscribe(onChange: () => void) {
      if (typeof win?.matchMedia !== "function") return () => {};
      const media = win.matchMedia(query);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    snapshot: () => mediaMatches(query, win),
  };
}
