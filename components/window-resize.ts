// A menu that closes when the window gets another size. On a phone or tablet
// the on-screen keyboard resizes the window too (Android's web view, Chrome
// with interactive-widget=resizes-content), but only its height: a menu whose
// own search field opened the keyboard – or that opened while it was going
// away – would close itself. Only another width (a turned device, a window
// pulled smaller) closes; another height places it again
// (tests/window-resize.test.ts).
export function onWindowResize({ close, place }: { close: () => void; place?: () => void }): () => void {
  const width = window.innerWidth;
  const resized = () => (window.innerWidth === width ? place?.() : close());
  window.addEventListener("resize", resized);
  return () => window.removeEventListener("resize", resized);
}
