import { test, expect } from "@playwright/test";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("the page icon and Add cover stay centered and keyboard focus reveals the action", async ({ page }) => {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  await command({ action: "profile.pageIcon", pageIcon: "above" });
  const { id } = await command({
    action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title: "Heading · 企画案",
  });
  await page.goto("/#page=" + id);
  const header = page.locator(".split-primary .document-header");
  const icon = header.locator(".large-page-icon");
  // The row "Icon hinzufügen" / "Cover hinzufügen" / "Kommentar hinzufügen"; the first button takes the focus.
  const cover = header.locator(".add-cover");
  const first = cover.getByRole("button").first();
  await expect(icon).toBeVisible();
  const title = header.locator(".page-title");
  const initial = await title.boundingBox();
  await page.mouse.move(0, 0);
  await icon.press("Tab");
  await expect(first).toBeFocused();
  await expect(cover).toHaveCSS("opacity", "1");
  const box = (await icon.boundingBox())!;
  const glyph = (await icon.locator(":scope > *").first().boundingBox())!;
  const action = (await cover.boundingBox())!;
  expect(box.width).toBe(box.height);
  expect(glyph.x + glyph.width / 2).toBeCloseTo(box.x + box.width / 2, 1);
  expect(glyph.y + glyph.height / 2).toBeCloseTo(box.y + box.height / 2, 1);
  expect(action.y + action.height / 2).toBeCloseTo(box.y + box.height / 2, 1);
  expect(await first.evaluate((e) => parseFloat(getComputedStyle(e).paddingInlineStart))).toBeGreaterThan(0);
  await first.hover();
  expect(await title.boundingBox()).toEqual(initial);
});
