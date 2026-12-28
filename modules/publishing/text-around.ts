// A sentence with an element in the middle of it: `DAY` stands in the text
// where it goes, wherever the language puts it.
import { createElement, Fragment, type ReactNode } from "react";

export const DAY = "\u0001";
export function around(text: string, element: ReactNode): ReactNode {
  const [before, ...after] = text.split(DAY);
  return createElement(Fragment, null, before, after.length ? element : null, after.join(""));
}
