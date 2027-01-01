// Normal or full width on published and shared pages (#2084): a reader's own
// choice, next to light and dark. The page starts in the width its owner set
// ("Volle Breite"); the choice is kept on this device for that publication
// (localStorage, no cookie) and holds for all its pages. Going back to the
// width a page has anyway forgets it, so the owner's setting counts again.
//
// publicWidthScript runs as the first thing inside <main>, before its text
// is painted: no flash of the other width. It carries the page's nonce like
// the scripts in <head> (proxy.ts, app/layout.tsx).
export const PUBLIC_WIDE_CLASS = "public-wide";
export type PublicWidth = "wide" | "normal";

// `id`: the publication's top page, or the record it shows.
export const publicWidthKey = (id: string) => `flowplan-public-width:${id}`;
export const publicWidthOf = (value: unknown): PublicWidth | null => (value === "wide" || value === "normal" ? value : null);
// What to keep when the reader wants `wide` on a page that starts `own`.
export const keptWidth = (wide: boolean, own: boolean): PublicWidth | null => (wide === own ? null : wide ? "wide" : "normal");

// Pages whose text has a reading width. Databases always use the window,
// whiteboards and notebooks are pictures of their own size.
export const hasReadingWidth = (kind: string) => !["database", "whiteboard", "notebook", "workflow"].includes(kind);

// A constant inside the script; "<" escaped, so it never ends the tag.
const literal = (value: string) => JSON.stringify(value).replace(/</g, "\\u003c");
export const publicWidthScript = (id: string) =>
  `(function(){try{var w=localStorage.getItem(${literal(publicWidthKey(id))}),m=document.currentScript.parentElement;if(w==="wide"||w==="normal")m.classList.toggle(${literal(PUBLIC_WIDE_CLASS)},w==="wide")}catch(e){}})()`;
