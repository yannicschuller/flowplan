// Browser events may target a Window or a text node as well as an element.
export function nodeOf(target: EventTarget | null | undefined) {
  const Node = globalThis.document?.defaultView?.Node;
  return Node && target instanceof Node ? target : null;
}

export function elementOf(target: EventTarget | null | undefined) {
  const Element = globalThis.document?.defaultView?.Element;
  return Element && target instanceof Element ? target : null;
}

export function htmlElementOf(target: EventTarget | null | undefined) {
  const HTMLElement = globalThis.document?.defaultView?.HTMLElement;
  return HTMLElement && target instanceof HTMLElement ? target : null;
}

export function inputElementOf(target: EventTarget | null | undefined) {
  const HTMLInputElement = globalThis.document?.defaultView?.HTMLInputElement;
  return HTMLInputElement && target instanceof HTMLInputElement ? target : null;
}
