// Which keys a drawing surface (the whiteboard) leaves to a button, link,
// menu or dialog inside it that has the focus. Pure, so it can be tested
// without a browser.

export const SURFACE_CONTROLS =
  "button, a[href], summary, [role='button'], [role='link'], [role^='menuitem'], [role='option'], [role='tab'], [role='radio'], [role='checkbox'], [role='switch'], [role='slider'], [role='combobox'], [role='menu'], [role='listbox'], [role='dialog']";
// Controls the arrow keys belong to.
const STEPPED = /^(menuitem.*|option|tab|radio|slider|combobox|menu|listbox)$/;
const STEPS = /^(Arrow|Page|Home$|End$)/;

// `clicked`: the pointer gave the control its focus. Someone who clicked a
// colour goes on with the surface's letters, arrows and Delete; someone who
// went to the control by Tab means the control with every key but Escape and
// the shortcuts with Ctrl or ⌘ (these never delete or step from a control
// that has such keys itself). `pans`: Space held after a click on a
// tool moves the surface.
export function controlTakesKey(
  e: { key: string; ctrlKey: boolean; metaKey: boolean },
  control: { role: string | null; clicked: boolean; pans?: boolean },
): boolean {
  if (e.key === "Escape") return false;
  if (e.key === " ") return !control.pans;
  if (e.key === "Enter" || e.key === "Tab") return true;
  if (STEPPED.test(control.role || "") && STEPS.test(e.key)) return true;
  return !control.clicked && (!(e.ctrlKey || e.metaKey) || e.key === "Delete" || e.key === "Backspace");
}
