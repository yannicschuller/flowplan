import { test, expect } from "@playwright/test";

// #752: the emoji picker under a comment closes on a press elsewhere and on
// Escape, which gives the focus back to the smiley.
test("the reaction picker closes on a press outside and on Escape", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const pageId = (
    await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Reaktionsauswahl ${info.project.name} ${Date.now()}`, kind: "document" })
  ).id;
  await command({ action: "comment.create", pageId, body: "Bitte reagieren" });
  await page.goto(`/#page=${pageId}`);
  await page.getByRole("button", { name: "Kommentare" }).first().click();
  await page.getByRole("menuitem", { name: "Alle anzeigen" }).click();
  const comment = page.locator(".comment", { hasText: "Bitte reagieren" });
  const smiley = comment.getByRole("button", { name: "Reaktion hinzufügen" });
  const picker = comment.getByRole("group", { name: "Emoji wählen" });

  // A press outside closes it.
  await smiley.click();
  await expect(smiley).toHaveAttribute("aria-expanded", "true");
  await expect(picker).toBeVisible();
  await page.locator(".comments-panel h3").click();
  await expect(picker).toHaveCount(0);
  await expect(smiley).toHaveAttribute("aria-expanded", "false");

  // The smiley toggles it as before.
  await smiley.click();
  await expect(picker).toBeVisible();
  await smiley.click();
  await expect(picker).toHaveCount(0);

  // Escape, with the focus on an emoji: closed, the focus on the smiley,
  // the comments stay open.
  await smiley.click();
  await picker.getByRole("button", { name: "Mit 🎉 reagieren" }).focus();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(smiley).toBeFocused();
  await expect(page.locator(".comments-panel")).toBeVisible();

  // Choosing an emoji still works.
  await smiley.click();
  await picker.getByRole("button", { name: "Mit 👍 reagieren" }).click();
  await expect(picker).toHaveCount(0);
  await expect(comment.getByRole("button", { name: "👍 1 Reaktion" })).toHaveAttribute("aria-pressed", "true");
  expect(errors).toEqual([]);
});
