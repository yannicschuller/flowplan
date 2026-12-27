// A polite line for screen readers about something that only shows on the
// screen. It goes away again after a moment, so it leaves nothing behind in
// the page. An open dialog makes the page around it inert: pass the element
// it is about, and the line is written into its dialog.
export function announce(text: string, near?: Element | null) {
  const region = document.createElement("div");
  region.className = "sr-only";
  region.setAttribute("aria-live", "polite");
  (near?.closest("dialog, [aria-modal='true']") ?? document.body).append(region);
  setTimeout(() => (region.textContent = text), 50);
  setTimeout(() => region.remove(), 3000);
}
