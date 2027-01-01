import { expect, test, type Page } from "@playwright/test";

// This spec answers requests itself: in WebKit those of a page with a service
// worker pass Playwright's routes by, even the ones the worker leaves alone.
test.use({ serviceWorkers: "block" });

// Quick capture save failures (#751): a refused capture must surface through
// the workspace error path, while keeping the capture sheet open with the
// entered text intact.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
test.setTimeout(120_000);

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const tag = Date.now();
  const inbox = (await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Eingang ${tag}`,
    kind: "database",
  })).id as string;
  await command({ action: "capture.target", workspaceId: boot.workspace.id, pageId: inbox });
  return { tag };
}

test("quick capture: a refused save shows an error alert and keeps the sheet open", async ({ page }) => {
  const { tag } = await setup(page);
  await page.goto("/#capture");

  const sheet = page.getByRole("dialog", { name: "Erfassen" });
  await expect(sheet).toBeVisible({ timeout: 30_000 });

  const title = `Gedanke ${tag}`;
  await sheet.getByLabel("Titel", { exact: true }).fill(title);
  await expect(sheet.getByRole("button", { name: "Erfassen", exact: true })).toBeEnabled({ timeout: 30_000 });

  await page.route("**/api/command", async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    if (body?.action === "capture.record") {
      return route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ error: "Keine Berechtigung" }),
      });
    }
    return route.continue();
  });

  await sheet.getByRole("button", { name: "Erfassen", exact: true }).click();

  await expect(sheet.getByRole("alert")).toBeVisible({ timeout: 10_000 });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel("Titel", { exact: true })).toHaveValue(title);

  // Not saved: a tap beside it asks first. Without any text it just closes.
  const question = page.getByRole("alertdialog", { name: /^Verwerfen\?/ });
  await page.mouse.click(5, 5);
  await question.getByRole("button", { name: "Weiter bearbeiten" }).click();
  await expect(sheet.getByLabel("Titel", { exact: true })).toHaveValue(title);
  await sheet.getByLabel("Titel", { exact: true }).fill("");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
});
