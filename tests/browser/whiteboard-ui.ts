import type { Locator } from "@playwright/test";

// The whiteboard keeps a short tool rail (components/whiteboard/whiteboard.tsx);
// everything else sits behind a button. These open it and pick an entry.

// "Einfügen und mehr" ("+" at the end of the rail) – on phones the same
// entries wait in the sheet behind "Weitere Werkzeuge".
export async function boardInsert(wb: Locator, name: string) {
  // Whichever of the two the layout has (waits for the board to render).
  await wb
    .getByRole("button", { name: "Einfügen und mehr", exact: true })
    .or(wb.getByRole("button", { name: "Weitere Werkzeuge", exact: true }))
    .click();
  await wb.locator(".wb-plus, .wb-sheet").getByRole("button", { name, exact: true }).click();
}

// "Moderation" top right: vote, timer, private mode, estimating, gathering,
// follow me – a panel in the board, on phones the sheet of every menu.
export const moderationPanel = (wb: Locator) => wb.page().getByRole("dialog", { name: "Moderation", exact: true });
export function moderationEntry(wb: Locator, name: string) {
  const panel = moderationPanel(wb);
  return panel.getByRole("button", { name, exact: true }).or(panel.getByRole("menuitem", { name, exact: true })).or(panel.getByRole("menuitemcheckbox", { name, exact: true }));
}
export async function boardModeration(wb: Locator, name: string) {
  await wb.getByRole("button", { name: "Moderation", exact: true }).click();
  await moderationEntry(wb, name).click();
}

// "Ansicht und Aktionen" in the bottom bar (top right on phones).
export async function boardView(wb: Locator, name: string) {
  await wb.getByRole("button", { name: "Ansicht und Aktionen", exact: true }).click();
  await wb.getByRole("dialog", { name: "Ansicht und Aktionen" }).getByRole("button", { name, exact: true }).click();
}

// Pen, eraser and laser share the "Zeichnen" button; its options start with
// a switch between them (pen, highlighter, eraser, laser).
export async function boardDraw(wb: Locator, name: "Stift" | "Textmarker" | "Radierer" | "Laserpointer") {
  const choice = wb.locator(".wb-draw-switch").getByRole("button", { name, exact: true });
  if (!(await choice.isVisible())) await wb.getByRole("button", { name: "Zeichnen", exact: true }).click();
  await choice.click();
}

// The options of the drawing tool again: on touch screens the first touch on
// the board puts them away (#314); a tap on "Zeichnen" brings them back.
export async function boardDrawOptions(wb: Locator) {
  const options = wb.locator(".wb-draw-switch");
  if (!(await options.isVisible())) await wb.getByRole("button", { name: "Zeichnen", exact: true }).click();
  await options.waitFor();
}
