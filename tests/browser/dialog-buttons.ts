import { expect, type Locator } from "@playwright/test";

const BUTTONS = ":is(.button, .ui-button)";

// Every button of a dialog lies inside it and beside its close button. Beside
// the title, two long ones or a long title pushed them out of the dialog and
// under "Schließen": a press on the middle of "Aufnahme starten" closed the
// dialog (#1249). Measured in one go: the dialog may still be coming in.
export async function expectButtonsFree(dialog: Locator) {
  await expect(dialog.locator(BUTTONS).first()).toBeVisible();
  const wrong = await dialog.evaluate((el, buttons) => {
    const outer = el.getBoundingClientRect();
    const close = el.querySelector(".modal-heading > .icon-button")!.getBoundingClientRect();
    return [...el.querySelectorAll(buttons)].flatMap((button) => {
      const box = button.getBoundingClientRect();
      if (box.left < outer.left || box.right > outer.right) return [`${button.textContent?.trim()}: runs out of the dialog`];
      const apart = box.left >= close.right || close.left >= box.right || box.top >= close.bottom || close.top >= box.bottom;
      return apart ? [] : [`${button.textContent?.trim()}: lies under the close button`];
    });
  }, BUTTONS);
  expect(wrong).toEqual([]);
}
