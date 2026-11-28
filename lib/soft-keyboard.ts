// Whether the on-screen keyboard is (very likely) open, from the sizes of the
// window (components/mobile-tab-bar.tsx measures, this decides). Plain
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

export type KeyboardViewport = { width: number; tallest: number };

export type KeyboardMeasure = {
  // innerWidth and the visual viewport's height.
  width: number;
  height: number;
  // A coarse (touch) pointer, and a text field with the focus.
  coarse: boolean;
  typing: boolean;
};

export const keyboardViewport = (width: number, height: number): KeyboardViewport => ({ width, tallest: height });

// Updates `viewport` with the measurement and says whether the keyboard is
// open.
export function softKeyboardOpen(viewport: KeyboardViewport, m: KeyboardMeasure) {
  if (m.width !== viewport.width || !m.coarse) {
    viewport.width = m.width;
    viewport.tallest = m.height;
  }
  viewport.tallest = Math.max(viewport.tallest, m.height);
  if (!m.coarse) return false;
  const shrunk = m.height < viewport.tallest * 0.8 && viewport.tallest - m.height > 120;
  return shrunk || m.typing;
}
