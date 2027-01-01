import { test, expect } from "@playwright/test";

// A save the server refuses: the document says that the text is not saved
// and still here, with "Erneut speichern"; the top bar says it in words, on
// phones too. Once it went through, both are gone.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("a document that could not be saved says so until it is", async ({ page }) => {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Nicht gespeichert ${Date.now()}` });
  let refused = 0;
  // Refused until the button is pressed: the document tries again by itself
  // every other second, and one that got through first would take the message
  // and its button away before the press.
  const pressed = () => page.evaluate(() => "retryPressed" in window).catch(() => false);
  await page.route("**/api/command", async (route) => {
    if (!(route.request().postData() || "").includes('"document.sync"') || (await pressed())) return route.fallback();
    refused++;
    return route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"boom"}' });
  });
  await page.goto(`/#page=${id}`);
  const editor = page.locator(".page-content .ProseMirror").first();
  await editor.click({ timeout: 30_000 });
  await page.keyboard.type("Wichtiger Satz.");
  const message = page.locator(".toast-error");
  await expect(message).toContainText("Nicht gespeichert. Dein Text steht noch hier.", { timeout: 20_000 });
  const state = page.locator(".topbar .save-status-alert");
  await expect(state).toHaveText("Nicht gespeichert");
  // With each new try it says "Speichert …" for a moment: measured while the
  // words are there.
  await expect.poll(async () => (await state.locator("span span").last().boundingBox().catch(() => null))?.width ?? 0).toBeGreaterThan(60);
  // It keeps trying, and the message stays past the time of other messages.
  const before = refused;
  await expect.poll(() => refused, { timeout: 20_000 }).toBeGreaterThan(before + 3);
  await page.waitForTimeout(5000);
  await expect(message).toHaveCount(1);
  await expect(editor).toContainText("Wichtiger Satz.");
  const retry = message.getByRole("button", { name: "Erneut speichern" });
  await retry.evaluate((button) => button.addEventListener("click", () => Object.assign(window, { retryPressed: true }), { capture: true }));
  await retry.click();
  await expect(message).toHaveCount(0);
  await expect(state).toHaveCount(0);
  await expect.poll(async () => (await (await page.request.get(`/api/pages/${id}`)).json()).html as string, { timeout: 20_000 }).toContain("Wichtiger Satz.");
});
