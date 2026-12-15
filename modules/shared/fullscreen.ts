// Full screen that never throws (#533). requestFullscreen/exitFullscreen
// return a promise in today's browsers, but extensions that wrap them may
// return nothing or throw (seen: "Could not find the element that wants to
// be fullscreened", then "Cannot read properties of undefined (reading
// 'catch')"); an element no longer in the document is refused. Either way
// the presentation goes on in the window.
type Maybe = Promise<void> | void | undefined;
const settle = (run: () => Maybe) => {
  try {
    const result = run();
    if (result && typeof result.catch === "function") result.catch((error) => {
      if (error instanceof TypeError || error?.name === "NotAllowedError" || error?.name === "AbortError") return;
      console.debug("Fullscreen change failed");
    });
  } catch {}
};
export function enterFullscreen(el: Element | null | undefined) {
  if (!el || !el.isConnected || typeof el.requestFullscreen !== "function") return;
  settle(() => el.requestFullscreen());
}
export function leaveFullscreen() {
  if (typeof document === "undefined" || !document.fullscreenElement || typeof document.exitFullscreen !== "function") return;
  settle(() => document.exitFullscreen());
}

// Safari before 16.4 (iPad) only knows the webkit-prefixed calls.
type WebkitElement = Element & { webkitRequestFullscreen?: () => Maybe };
type WebkitDocument = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Maybe };

// What is full screen now (standard or webkit), or null.
export function fullscreenElement(): Element | null {
  if (typeof document === "undefined") return null;
  const d: WebkitDocument = document;
  return d.fullscreenElement || d.webkitFullscreenElement || null;
}

// Asks for full screen and waits for the answer: true only once the
// browser granted it (#730). A refusal, a throw or a call that returns
// nothing (an old webkit or an extension's wrapper) is no grant – whoever
// asked tracks the real state with fullscreenchange from then on.
export async function requestFullscreen(el: Element | null | undefined): Promise<boolean> {
  if (!el || !el.isConnected) return false;
  const w: WebkitElement = el;
  const request =
    typeof w.requestFullscreen === "function"
      ? () => w.requestFullscreen()
      : typeof w.webkitRequestFullscreen === "function"
        ? () => w.webkitRequestFullscreen!()
        : null;
  if (!request) return false;
  try {
    const result = request();
    if (!result || typeof result.then !== "function") return false;
    await result;
    return true;
  } catch {
    return false;
  }
}

// leaveFullscreen() with the webkit fallback.
export function exitAnyFullscreen() {
  if (typeof document === "undefined") return;
  const d: WebkitDocument = document;
  if (d.fullscreenElement) return leaveFullscreen();
  if (d.webkitFullscreenElement && typeof d.webkitExitFullscreen === "function") settle(() => d.webkitExitFullscreen!());
}
