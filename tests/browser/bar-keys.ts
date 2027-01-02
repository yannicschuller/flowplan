import { expect, type Locator } from "@playwright/test";

// A bar of tools is one Tab stop, the arrow keys, Home and End move between
// its buttons (components/toolbar-keys.ts). `first` and `next` stand beside
// each other.
export async function movesWithArrows(bar: Locator, first: string | RegExp, next: string | RegExp) {
  const stops = bar.locator("button[tabindex='0']");
  const button = (name: string | RegExp) => bar.getByRole("button", typeof name === "string" ? { name, exact: true } : { name });
  await expect(stops).toHaveCount(1);
  await button(first).focus();
  await bar.page().keyboard.press("ArrowRight");
  await expect(button(next)).toBeFocused();
  await bar.page().keyboard.press("ArrowLeft");
  await expect(button(first)).toBeFocused();
  await bar.page().keyboard.press("End");
  await expect(button(first)).not.toBeFocused();
  await expect(bar.locator("button:focus")).toHaveCount(1);
  await expect(stops).toHaveCount(1);
}
