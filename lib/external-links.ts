// Links to other sites on public pages (#819): a click asks first where it
// leads (components/external-link-guard.tsx, components/link-question.tsx).
// Pure helpers, and the way for code that opens addresses itself
// (window.open, e.g. a whiteboard's link card) to ask too.

// The address to ask about, or null: links to the same origin, mailto:,
// tel: and anything not http(s) open as before.
export function externalTarget(href: string, here: string): string | null {
  let url: URL;
  try {
    url = new URL(href, here);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return url.origin === new URL(here).origin ? null : url.href;
}

export const ASK_LINK_EVENT = "flowplan:ask-link";
let guarded = false;
export const setLinkGuard = (on: boolean) => {
  guarded = on;
};
// true: the page's guard asks (and opens) – the caller does nothing more.
export function askBeforeOpening(href: string): boolean {
  if (!guarded || typeof window === "undefined") return false;
  const target = externalTarget(href, location.href);
  if (!target) return false;
  window.dispatchEvent(new CustomEvent(ASK_LINK_EVENT, { detail: target }));
  return true;
}
