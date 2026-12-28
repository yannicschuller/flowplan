// Whether the page runs inside the iPhone/iPad/Android app (window.FlowplanApp
// or the app's user agent). Pure, for the tests.
export function isMobileApp(win: { FlowplanApp?: unknown } | undefined, userAgent: string): boolean {
  return !!win?.FlowplanApp || /FlowplanMobile\//.test(userAgent);
}

// The viewport tag of the app: same as the web one, but pinch-to-zoom is off.
// Documents there scroll and reflow, zooming only gets in the way. The web
// keeps zooming for accessibility.
export function appViewportContent(content: string): string {
  const kept = content
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part && !/^(maximum-scale|minimum-scale|user-scalable)\s*=/.test(part));
  return [...kept, "maximum-scale=1", "user-scalable=no"].join(", ");
}

// iPhone and iPad in the browser (an iPad may call itself a Mac): Safari
// zooms the page into any field with text below 16 px the moment it is
// tapped, and leaves it zoomed. `maximum-scale=1` stops only that – pinching
// still zooms there, Safari takes no notice of the limit for it. Never for
// other systems: Chrome on Android would stop pinching too.
export function zoomsIntoFields(userAgent: string, touchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1);
}
export function fieldZoomViewportContent(content: string): string {
  const kept = content
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part && !/^maximum-scale\s*=/.test(part));
  return [...kept, "maximum-scale=1"].join(", ");
}
