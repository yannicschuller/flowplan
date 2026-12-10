// The destination search of quick capture, with its keys (#1023): the
// desktop app's capture window (flowplan-desktop, pages/capture-page.js)
// and "Aufgabe hinzufügen …" in My tasks (components/my-tasks.tsx) work
// the same way, and this module is that way for the web app.
//
//   in the text field  Tab (without Shift, Alt, Ctrl or ⌘) opens the
//                      search; Alt+↓ / Alt+↑ switch to the next / previous
//                      destination at once
//   in the search      typing filters – every word in the destination's
//                      name or its space, case and accents aside
//                      (lib/task-search.ts matchesSearch) –, ↑ / ↓ move the
//                      highlight (round the end), Enter or Tab takes it,
//                      Esc closes it and goes back to the field
//
// Pure, for the browser and the tests.
import { matchesSearch } from "./task-search";

type Keys = { key: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean; isComposing?: boolean };

// A key in the text field: open the search, or the next / previous destination.
export function captureFieldKey(e: Keys): "open" | "next" | "previous" | null {
  if (e.isComposing) return null;
  if (e.key === "Tab" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) return "open";
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) return e.key === "ArrowDown" ? "next" : "previous";
  return null;
}

// A key in the search field.
export function captureSearchKey(e: Keys): "down" | "up" | "choose" | "close" | null {
  if (e.isComposing) return null;
  if (e.key === "ArrowDown") return "down";
  if (e.key === "ArrowUp") return "up";
  if (e.key === "Enter" || e.key === "Tab") return "choose";
  if (e.key === "Escape") return "close";
  return null;
}

// The destinations the search keeps, in their order.
export function filterCaptureTargets<T>(list: T[], query: string, texts: (item: T) => (string | null | undefined)[]): T[] {
  return list.filter((item) => matchesSearch(query, texts(item)));
}

// The highlight moved by `step`, round the end of a list of `length`.
export function stepCaptureTarget(active: number, step: number, length: number) {
  if (length <= 0) return 0;
  return (((active + step) % length) + length) % length;
}
