"use client";
// The shared month grid (modules/ui/ui/calendar-grid.tsx, #1137) in a popover
// that is built without React – the date picker of a task in the editor
// (modules/editor-kit/task-due-picker.ts): mounted into its element, unmounted with it.
import { createRoot } from "react-dom/client";
import { LocaleProvider } from "@/modules/i18n/ui/i18n";
import { CalendarGrid } from "./calendar-grid";
import { PAGE_LOCALE } from "@/modules/i18n/locale-tag";

export function mountCalendar(
  element: HTMLElement,
  props: { selected: string | null; today: string; onSelect: (day: string) => void; onEscape?: () => void; label?: string },
) {
  const root = createRoot(element);
  root.render(
    <LocaleProvider locale={PAGE_LOCALE}>
      <CalendarGrid {...props} />
    </LocaleProvider>,
  );
  return () => root.unmount();
}
