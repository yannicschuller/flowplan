// The height of the app shell in Safari on iPhone and iPad (#777). 100dvh
// follows Safari's toolbars as they collapse and expand, and the whole app
// lays out again with each step – content jumped under the finger. There
// the shell takes the visual viewport's height instead (--shell-height on
// <html>, written by components/mobile-tab-bar.tsx once per frame, only
// when it changed); 100dvh stays the fallback everywhere else. Plain
// values, no DOM (tests/shell-viewport.test.ts).
//
// Not in the iPhone/iPad app or the installed web app (no toolbars there),
// and never while the on-screen keyboard is open: the keyboard handling
// (#120, #181, #682, --keyboard-*) relies on the shell keeping its full
// height, as 100dvh does – the variable is removed then.

/** Whether the shell height follows the visual viewport here: a browser on
 *  iPhone or iPad (all of them WebKit, all with Safari's toolbars; an iPad
 *  names itself a Mac with a touch screen), not the app, not installed. */
export function shellViewportApplies(env: { userAgent: string; maxTouchPoints: number; app: boolean; standalone: boolean }) {
  if (env.app || env.standalone) return false;
  const ios = /iP(hone|ad|od)/.test(env.userAgent) || (/Macintosh/.test(env.userAgent) && env.maxTouchPoints > 1);
  return ios && /AppleWebKit/.test(env.userAgent);
}

export type ShellHeight = { set: number } | "remove" | "keep";

/** What to do with --shell-height after a measurement: the visual
 *  viewport's height, rounded; nothing while zoomed in (that height is the
 *  zoomed part); removed while the keyboard is open. */
export function nextShellHeight(current: number | null, m: { height: number; scale: number; keyboardOpen: boolean }): ShellHeight {
  if (m.keyboardOpen) return current === null ? "keep" : "remove";
  if (!(m.height > 0) || m.scale > 1.01) return "keep";
  const height = Math.round(m.height);
  return height === current ? "keep" : { set: height };
}
