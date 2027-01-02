// Text direction (lib/text-direction.ts) in text shown without the editor.
export type BlockDirection = "ltr" | "rtl";
const RTL_LETTER =
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}\p{Script=Adlam}\p{Script=Hanifi_Rohingya}]/u;
// The direction of the first letter of a text; null when it has none.
export function strongDirection(text: string): BlockDirection | null {
  const letter = /\p{L}/u.exec(text);
  if (!letter) return null;
  return RTL_LETTER.test(letter[0]) ? "rtl" : "ltr";
}
export const textDirection = (value: unknown): BlockDirection | null =>
  value === "ltr" || value === "rtl" ? value : null;

// For HTML shown without the editor (read-only pages, exports):
// blocks without a set direction get the one of their text where it differs.
const DOM_BLOCKS = "p,h1,h2,h3,h4,h5,h6,blockquote,aside,details,ul,ol,li,table,td,th";
export function applyTextDirections(root: HTMLElement) {
  const inherited = (element: Element): BlockDirection => {
    for (let el = element.parentElement; el && el !== root.parentElement; el = el.parentElement) {
      const dir = textDirection(el.getAttribute("dir"));
      if (dir) return dir;
    }
    return "ltr";
  };
  for (const element of root.querySelectorAll<HTMLElement>(DOM_BLOCKS)) {
    if (element.hasAttribute("dir") && element.getAttribute("dir") !== "auto") continue;
    const parent = inherited(element);
    const own = strongDirection(element.textContent || "") || parent;
    if (own !== parent) element.setAttribute("dir", own);
    else if (element.getAttribute("dir") === "auto") element.removeAttribute("dir");
  }
}
