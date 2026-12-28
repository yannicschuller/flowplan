import type { Locator, Page } from "@playwright/test";

// A tool of an office editor's toolbar, in the bar or, where it has no room or
// is seldom used, in the "More tools" menu, which this opens
// (modules/office/ui/tools.tsx).
export async function officeTool(page: Page, name: string | RegExp): Promise<Locator> {
  const bar = page.locator(".office-tools"),
    exact = !(name instanceof RegExp);
  await bar.waitFor();
  const inBar = bar.getByRole("button", { name, exact });
  if (await inBar.count()) return inBar;
  await bar.getByRole("button", { name: /^(Weitere Werkzeuge|More tools)$/ }).click();
  // On a phone the menu slides up and its title moves the entries down: a
  // click before that meets another one.
  const menu = page.getByRole("menu", { name: /^(Weitere Werkzeuge|More tools)$/ });
  if (await menu.evaluate((el) => el.classList.contains("menu-sheet"))) {
    await menu.getByRole("button", { name: /^(Schließen|Close)$/ }).waitFor();
    await menu.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
  }
  return page.getByRole("menuitem", { name, exact }).or(page.getByRole("menuitemcheckbox", { name, exact }));
}
