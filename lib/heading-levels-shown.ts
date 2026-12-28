// The heading levels screen readers get (lib/heading-levels.ts), for a
// document shown without the editor (components/read-only-document.tsx):
// apart from the editor's part, which would come along.
export const below = (level: number) => String(Math.min(level + 1, 6));

export function applyHeadingLevels(root: HTMLElement) {
  if (!root.querySelector("h1")) return;
  for (const heading of root.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")) heading.setAttribute("aria-level", below(Number(heading.tagName.slice(1))));
}
