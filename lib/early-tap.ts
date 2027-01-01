// On a slow phone the workspace the server drew is on screen seconds before
// its scripts answer. What is tapped in between was lost: the tap is kept
// instead – EARLY_TAP_SCRIPT runs in <head> (app/layout.tsx) and listens from
// the first paint on –, its button looks pressed, and the workspace presses
// it once it has taken over (components/workspace-app.tsx). Only buttons of
// the sidebar, the phone's tab bar and the start page, only a plain tap, and
// of several taps the last one: it says what the person wants now. A later
// tap on anything else that answers by itself – a link, a field – therefore
// drops the kept one too.
//
// A tap React answers itself (it may take over in the middle of one) is not
// kept: kept is what is left once the event is over.
export const EARLY_TAP_BUTTONS = ".sidebar button,.mobile-tab-bar button,.home-screen button";
// The look of a pressed row (app/globals.css, touch screens only).
const PRESSED = "data-pressing";
type Kept = { el: HTMLElement | null; done: boolean };

export const EARLY_TAP_SCRIPT = `(function(){try{var n=0,k=window.__flowplanEarlyTap={el:null,done:false};function put(b){if(k.el)k.el.removeAttribute("${PRESSED}");k.el=b;if(b)b.setAttribute("${PRESSED}","row")}window.addEventListener("click",function f(e){if(k.done){window.removeEventListener("click",f,true);return}var t=e.target,m;if(!t||!t.closest||!t.closest("a,button,input,select,textarea"))return;put(null);m=++n;var b=t.closest("${EARLY_TAP_BUTTONS}");if(!b||e.button||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;setTimeout(function(){if(!k.done&&m===n)put(b)},0)},true)}catch(e){}})()`;

/** The workspace answers from here on: nothing more is kept, and the last
 *  tap from before is carried out – unless its button is gone or something
 *  lies over it by now (the introduction, a dialog the address opened). */
export function replayEarlyTap() {
  const kept = (window as unknown as { __flowplanEarlyTap?: Kept }).__flowplanEarlyTap;
  if (!kept || kept.done) return;
  kept.done = true;
  const el = kept.el;
  kept.el = null;
  if (!el) return;
  el.removeAttribute(PRESSED);
  // After the effects of this first render.
  setTimeout(() => {
    if (el.isConnected && !el.closest('[inert],[aria-hidden="true"]') && !document.querySelector('[role="dialog"][aria-modal="true"]')) {
      // A menu opens with the press, not with the click after it.
      if (el.getAttribute("aria-haspopup") === "menu") el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerType: "mouse" }));
      el.click();
    }
  }, 0);
}
