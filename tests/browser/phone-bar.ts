import { expect, type Locator, type Page } from "@playwright/test";
import { DEFAULT_HIDDEN, DEFAULT_TOOLBAR_ORDER } from "../../modules/shared/toolbar-layout";

const onPhone = (page: Page) => (page.viewportSize()?.width ?? 1440) < 768;
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// On a phone the formatting bar shows only while one writes: the caret goes
// into the text, where it was. Elsewhere nothing happens.
export async function startWriting(page: Page, scope: Page | Locator = page) {
  if (!onPhone(page)) return;
  const text = scope.getByLabel("Dokumentinhalt", { exact: true }).first();
  await expect(text).toHaveAttribute("contenteditable", "true", { timeout: 30_000 });
  await text.focus();
  await expect(scope.getByRole("toolbar", { name: "Textformatierung" })).toBeVisible();
}

// A bar of one's own is not shortened on a phone: every button is on it, as
// on a computer (only "Autoren anzeigen" is hidden, so it is not the
// default). `null` goes back to the default.
export async function wholeBar(page: Page, on: boolean) {
  if (!onPhone(page)) return;
  await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "profile.toolbarLayout", toolbarLayout: on ? { order: DEFAULT_TOOLBAR_ORDER, hidden: [...DEFAULT_HIDDEN, "authors"] } : null },
  });
}
