import { expect, test } from "@playwright/test";

test("Property opens creation directly until a reusable definition is available", async ({ page }) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  // A shared test account may already have properties in its default workspace.
  const workspace = await command({ action: "workspace.create", name: `Eigenschaften ${Date.now()}` });
  const boot = await (await page.request.get(`/api/bootstrap?workspace=${workspace.id}`)).json();
  const scope = { workspaceId: workspace.id, spaceId: boot.spaces[0].id };
  const doc = await command({ action: "page.create", ...scope, title: "Projekt", kind: "document" });
  await page.goto(`/#page=${doc.id}`);
  const bar = page.getByRole("region", { name: "Tags und Eigenschaften" });
  const property = bar.getByRole("button", { name: "Eigenschaft", exact: true });
  const dialog = page.getByRole("dialog", { name: "Neue Eigenschaft", exact: true });
  await expect(property).toHaveAttribute("aria-haspopup", "dialog");
  await property.press("Enter");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(property).toBeFocused();
  await command({ action: "property.save", ...scope, name: "Budget", type: "number" });
  await page.reload();
  await expect(property).toHaveAttribute("aria-haspopup", "menu");
  await property.click();
  await expect(page.getByRole("menuitem", { name: "Neue Eigenschaft …" })).toBeVisible();
  await page.getByRole("menuitem", { name: /Budget/ }).click();
  await expect(bar.locator(".page-property dt")).toContainText("Budget");
  await expect(property).toHaveAttribute("aria-haspopup", "dialog");
  await property.click();
  await expect(dialog).toBeVisible();
});
