// Blocks in the editor's HTML and database views for content that comes
// with Flowplan: the built-in templates (modules/templates/template-catalog.ts),
// the sample space, meeting notes and the official Marketplace packages.
import type { View } from "./types";

export const task = (text: string, done = false) =>
  `<li data-type="taskItem" data-checked="${done}"><label><input type="checkbox"${done ? " checked" : ""}></label><div><p>${text}</p></div></li>`;
// An empty draw.io diagram (modules/document-model/drawio-node.ts).
export const drawio = '<div data-drawio="" data-drawio-svg="" class="drawio-block">draw.io</div>';
export const tasks = (...items: string[]) => `<ul data-type="taskList">${items.join("")}</ul>`;
export const callout = (html: string) => `<aside data-callout="true">${html}</aside>`;
export const toggle = (title: string, html: string) => `<details><summary>${title}</summary><div>${html}</div></details>`;
export const table = (rows: string[][]) =>
  `<table><tbody>${rows
    .map((r, i) => `<tr>${r.map((c) => (i === 0 ? `<th><p>${c}</p></th>` : `<td><p>${c}</p></td>`)).join("")}</tr>`)
    .join("")}</tbody></table>`;
export const view = (id: string, name: string, type: View["type"], extra: Partial<View> = {}): View =>
  ({ id, name, type, filters: [], sorts: [], ...extra });
