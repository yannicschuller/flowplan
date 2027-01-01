import { test, expect } from "@playwright/test";
import { pageErrors } from "./engines";

// Sheets in a notebook's strip and overview are opened by a click on their
// picture. The button beside the picture covers it with an ::after; pressed
// by a mouse, a button gives a little (`scale`), and a scaled button holds
// its own ::after, which then covered only the caption. The other notebook
// specs emulate touch, where nothing scales.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("a click on a sheet's picture opens or selects the sheet", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Presses with a mouse.");
  const errors = pageErrors(page);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Mit der Maus", kind: "notebook" });
  await command({ action: "notebook.sheet.add", pageId: id, count: 4 });
  await page.goto(`/#page=${id}`);
  await expect(page.locator(".notebook-sheet")).toHaveCount(5, { timeout: 30_000 });
  expect(await page.evaluate(() => matchMedia("(hover: hover) and (pointer: fine)").matches)).toBe(true);

  const controls = page.getByRole("toolbar", { name: "Notizbuch" });
  const strip = page.getByRole("navigation", { name: "Seitenübersicht" });
  if (!(await strip.isVisible())) await controls.getByRole("button", { name: "Seitenübersicht" }).click();
  // Held a moment, as a hand does.
  const picture = { position: { x: 50, y: 50 }, delay: 80 };
  await strip.locator(".notebook-thumb").nth(1).click(picture);
  await expect(controls.getByText("Blatt 2 von 5")).toBeVisible();

  await page.getByRole("button", { name: "Alle Blätter und Inhalt" }).click();
  const overview = page.getByRole("dialog", { name: "Seitenübersicht" });
  await overview.locator('.notebook-cell[data-index="3"]').click(picture);
  await expect(overview).toHaveCount(0);
  await expect(controls.getByText("Blatt 4 von 5")).toBeVisible();

  await page.getByRole("button", { name: "Alle Blätter und Inhalt" }).click();
  await overview.getByRole("button", { name: "Auswählen" }).click();
  await overview.locator('.notebook-cell[data-index="0"]').click(picture);
  await overview.locator('.notebook-cell[data-index="2"]').click({ ...picture, modifiers: ["Shift"] });
  await expect(overview.getByText("3 ausgewählt")).toBeVisible();
  expect(errors).toEqual([]);
});
