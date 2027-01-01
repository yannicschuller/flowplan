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
  let refusing = true;
  let refused = 0;
  await page.route("**/api/command", (route) => {
    if (!refusing || !(route.request().postData() || "").includes('"document.sync"')) return route.fallback();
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
  const words = await state.locator("span span").last().boundingBox();
  expect(words!.width).toBeGreaterThan(60);
  // It keeps trying, and the message stays past the time of other messages.
  const before = refused;
  await expect.poll(() => refused, { timeout: 20_000 }).toBeGreaterThan(before + 3);
  await page.waitForTimeout(5000);
  await expect(message).toHaveCount(1);
  await expect(editor).toContainText("Wichtiger Satz.");
  // Pressed while saves still fail, let go once they work: an automatic try
  // that goes through before the click takes the message with its button away.
  await message.getByRole("button", { name: "Erneut speichern" }).hover();
  await page.mouse.down();
  refusing = false;
  await page.mouse.up();
  await expect(message).toHaveCount(0);
  await expect(state).toHaveCount(0);
  await expect.poll(async () => (await (await page.request.get(`/api/pages/${id}`)).json()).html as string, { timeout: 20_000 }).toContain("Wichtiger Satz.");
});
