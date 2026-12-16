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
type FullscreenTarget = { isConnected: boolean; requestFullscreen?: () => Maybe; webkitRequestFullscreen?: () => Maybe };
export function enterFullscreen(el: FullscreenTarget | null | undefined) {
  if (!el || !el.isConnected || typeof el.requestFullscreen !== "function") return;
  const request = el.requestFullscreen;
  settle(() => request.call(el));
}
// Safari before 16.4 (iPad) only knows the webkit-prefixed calls.
type FullscreenDocument<E> = {
  fullscreenElement: E | null;
  exitFullscreen?: () => Maybe;
  webkitFullscreenElement?: E | null;
  webkitExitFullscreen?: () => Maybe;
};

export function leaveFullscreen<E>(doc: FullscreenDocument<E>) {
  const exit = doc.exitFullscreen;
  if (!doc.fullscreenElement || !exit) return;
  settle(() => exit.call(doc));
}

// What is full screen now (standard or webkit), or null.
export function fullscreenElement<E>(doc: FullscreenDocument<E>): E | null {
  return doc.fullscreenElement || doc.webkitFullscreenElement || null;
}

// Asks for full screen and waits for the answer: true only once the
// browser granted it (#730). A refusal, a throw or a call that returns
// nothing (an old webkit or an extension's wrapper) is no grant – whoever
// asked tracks the real state with fullscreenchange from then on.
export async function requestFullscreen(el: FullscreenTarget | null | undefined): Promise<boolean> {
  if (!el || !el.isConnected) return false;
  try {
    const result = typeof el.requestFullscreen === "function" ? el.requestFullscreen() : el.webkitRequestFullscreen?.();
    if (!result || typeof result.then !== "function") return false;
    await result;
    return true;
  } catch {
    return false;
  }
}

// leaveFullscreen() with the webkit fallback.
export function exitAnyFullscreen<E>(doc: FullscreenDocument<E>) {
  if (doc.fullscreenElement) return leaveFullscreen(doc);
  const exit = doc.webkitExitFullscreen;
  if (doc.webkitFullscreenElement && exit) settle(() => exit.call(doc));
}
