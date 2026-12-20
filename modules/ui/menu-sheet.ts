// The title of a menu shown as a sheet on phones (modules/ui/ui/menu-sheet.tsx,
// #1354): what the code names it, else the menu's own label, else the name
// of the button that opened it, else the fallback ("Menü"). Pure, for the
// tests.
export function menuSheetTitle(
  from: { sheetTitle?: string | null; label?: string | null; trigger?: string | null },
  fallback: string,
): string {
  for (const candidate of [from.sheetTitle, from.label, from.trigger]) {
    const text = candidate?.replace(/\s+/g, " ").trim();
    if (text) return text.length > 60 ? `${text.slice(0, 59)}…` : text;
  }
  return fallback;
}
