// Elements without HTML strings: every text goes in as text.
type Child = Node | string | number | null | undefined | false;

export function append(el: Element, children: Child[]) {
  for (const child of children) if (child !== null && child !== undefined && child !== false) el.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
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
// Hides the children that do not fit into their box; how many.
export function fit(box: HTMLElement): number {
  const limit = box.clientHeight + 1,
    top = box.getBoundingClientRect().top;
  const children = Array.from(box.children).filter((child): child is HTMLElement => child instanceof HTMLElement);
  let hidden = 0;
  children.forEach((child, i) => {
    if (i && child.getBoundingClientRect().bottom - top > limit) hidden++;
  });
  for (const child of children.slice(children.length - hidden)) child.hidden = true;
  return hidden;
}
