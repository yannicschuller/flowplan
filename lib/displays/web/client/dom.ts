// Elements without HTML strings: every text goes in as text.
type Child = Node | string | number | null | undefined | false;

export function append(el: Element, children: Child[]) {
  for (const child of children) if (child !== null && child !== undefined && child !== false) el.appendChild(typeof child === "object" ? child : document.createTextNode(String(child)));
}
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  append(el, children);
  return el;
}
export function svg(tag: string, attributes: Record<string, string | number>, ...children: Child[]): SVGElement {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const name of Object.keys(attributes)) el.setAttribute(name, String(attributes[name]));
  append(el, children);
  return el;
}
export function clear(el: Element) {
  while (el.firstChild) el.removeChild(el.firstChild);
}
// Hides the children that do not fit into their box; how many. Measured again
// (main.ts, a page turned back to), those hidden before count as well.
export function fit(box: HTMLElement): number {
  const children = Array.from(box.children) as HTMLElement[];
  for (const child of children) child.hidden = false;
  const limit = box.clientHeight + 1,
    top = box.getBoundingClientRect().top;
  let hidden = 0;
  children.forEach((child, i) => {
    if (i && child.getBoundingClientRect().bottom - top > limit) hidden++;
  });
  for (const child of children.slice(children.length - hidden)) child.hidden = true;
  return hidden;
}
