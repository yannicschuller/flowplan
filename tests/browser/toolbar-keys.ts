import { expect, type Locator } from "@playwright/test";

// A bar of buttons (components/toolbar-keys.ts) is one Tab stop: the arrow
// keys go to the next button and back, Home and End to the first and last.
// The last key before this has to be one of the keyboard: after a click the
// arrow keys still are the surface's around some bars.
export async function walksBar(bar: Locator, next = "ArrowRight", back = "ArrowLeft") {
  const { keyboard } = bar.page();
  const at = () => bar.evaluate((el) => [...el.querySelectorAll("button")].indexOf(document.activeElement as HTMLButtonElement));
  await expect(bar).toBeVisible();
  const stop = bar.locator("button[tabindex='0']");
  await expect(stop).toHaveCount(1);
  await stop.focus();
  await keyboard.press("Home");
  const first = await at();
  expect(first).toBeGreaterThanOrEqual(0);
  await keyboard.press(next);
  expect(await at(), next).toBeGreaterThan(first);
  await expect(stop).toBeFocused();
  await keyboard.press(back);
  expect(await at(), back).toBe(first);
  await keyboard.press("End");
  expect(await at(), "End").toBeGreaterThan(first);
  await expect(stop).toBeFocused();
}
