import { test, expect, type Page } from "@playwright/test";

// The link just made offers "Link kopieren" in words, apart from the page's
// internal link below. When the browser refuses the clipboard, the link
// stands in a calm notice, selected, to copy by hand – never in a red error.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function shareDialog(page: Page, refuse: boolean) {
  await page.addInitScript((refuse) => {
    const copied: string[] = [];
    (window as unknown as { copied: string[] }).copied = copied;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (refuse) throw new DOMException("Refused.", "NotAllowedError");
          copied.push(text);
        },
      },
    });
  }, refuse);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => (await page.request.post("/api/command", { headers: { origin }, data })).json();
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Link ${Date.now()}` });
  await page.goto(`/#page=${id}`);
  await expect(page.locator("textarea.page-title")).toBeVisible({ timeout: 30_000 });
  if ((page.viewportSize()?.width ?? 1440) > 767) await page.locator(".topbar .share-button").click();
  else {
    await page.getByRole("button", { name: "Seitenaktionen" }).click();
    await page.getByRole("menuitem", { name: "Teilen", exact: true }).click();
  }
  return { id, dialog: page.getByRole("dialog", { name: "Seite teilen" }) };
}

test("a new link offers to copy it in words", async ({ page }) => {
  const { dialog } = await shareDialog(page, false);
  await dialog.getByRole("tab", { name: /Links/ }).click();
  await dialog.getByRole("button", { name: "Neuer Link" }).click();
  await dialog.getByLabel("Linkname").fill("Familie");
  await dialog.getByRole("button", { name: "Link erstellen" }).click();
  const copy = dialog.locator(".sh-link").getByRole("button", { name: "Link kopieren", exact: true });
  await expect(copy).toBeFocused();
  await expect(copy).toHaveText("Link kopieren");
  await copy.click();
  await expect(copy).toHaveText("Kopiert");
  const copied = await page.evaluate(() => (window as unknown as { copied: string[] }).copied);
  expect(copied).toHaveLength(1);
  expect(copied[0]).toMatch(/\/share\/[\w-]+$/);
  // The page's own address has another name.
  await expect(dialog.getByRole("button", { name: "Interner Link (nur Mitglieder)" })).toBeVisible();
});

test("a refused copy shows the link to select, not an error", async ({ page }) => {
  const { id, dialog } = await shareDialog(page, true);
  await dialog.getByRole("button", { name: "Interner Link (nur Mitglieder)" }).click();
  const notice = dialog.locator(".dialog-notice");
  await expect(notice).toContainText("Kopieren ging nicht. Markiere den Link:");
  const field = notice.getByRole("textbox", { name: "Zum Kopieren" });
  await expect(field).toHaveValue(new RegExp(`#page=${id}$`));
  await expect(field).toBeFocused();
  expect(await field.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(await field.inputValue());
  await expect(dialog.locator(".error-alert:not(.dialog-notice)")).toHaveCount(0);
});
