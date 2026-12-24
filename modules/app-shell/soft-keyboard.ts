// Whether the on-screen keyboard is (very likely) open, from the sizes of the
// window (modules/app-shell/ui/mobile-tab-bar.tsx measures, this decides). Plain
// numbers, no DOM.
//
// The keyboard shows as a visual viewport clearly shorter than the tallest
// seen at this width, or – on touch screens, where browsers do not always
// resize – as a focused text field. Only a touch screen has an on-screen
// keyboard (#682): a narrow desktop window resized to be lower is not a
// keyboard, and the tab bar stayed hidden until the width changed. Without
// a touch screen the tallest height simply follows the window, so a device
// that turns into one (a convertible) starts from its current height; with
// one it starts over when the width changes (a rotation, a resized window).
//
// In the iPhone, iPad and Android app a touch screen counts even when the
// system names another pointer first (#1567: Android with a mouse, a pen or
// an emulator's pointer says "fine"): the app makes its web view shorter for
// the keyboard, and the tab bar stayed above it with the formatting toolbar
// floating over the bar. There a field with the focus and a clearly shorter
// window have to come together – neither alone says so with a mouse.

export type KeyboardViewport = { width: number; tallest: number };

export type KeyboardMeasure = {
  // innerWidth and the visual viewport's height.
  width: number;
  height: number;
  // A coarse (touch) pointer, and a text field with the focus.
  coarse: boolean;
  typing: boolean;
  // The app on a device with a touch screen that is not its first pointer.
  touchApp?: boolean;
};

export const keyboardViewport = (width: number, height: number): KeyboardViewport => ({ width, tallest: height });

// Updates `viewport` with the measurement and says whether the keyboard is
// open.
export function softKeyboardOpen(viewport: KeyboardViewport, m: KeyboardMeasure) {
  const touch = m.coarse || !!m.touchApp;
  if (m.width !== viewport.width || !touch) {
    viewport.width = m.width;
    viewport.tallest = m.height;
  }
  viewport.tallest = Math.max(viewport.tallest, m.height);
  if (!touch) return false;
  const shrunk = m.height < viewport.tallest * 0.8 && viewport.tallest - m.height > 120;
  return m.coarse ? shrunk || m.typing : shrunk && m.typing;
}
