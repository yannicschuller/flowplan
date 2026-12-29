import { test, expect, type Page } from "@playwright/test";

// Tape in notebooks (#814, components/notebook/sheet-tapes.tsx): stick a
// strip with the tape tool, it is saved with the sheet, a tap (lasso in
// hand) reveals and covers it, and "alles aufdecken" opens every strip.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    if (!response.ok()) throw new Error(await response.text());
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const id = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Vokabeln ${Date.now()}`, kind: "notebook" })).id as string;
  return { id };
}

test("stick tape on a sheet, tap to reveal and cover it", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Dragging with the mouse runs on the desktop project.");
  const { id } = await setup(page);
  await page.goto(`/#page=${id}`);
  const sheet = page.locator(".notebook-sheet").first();
  await expect(sheet).toBeVisible({ timeout: 30_000 });
  const controls = page.getByRole("toolbar", { name: "Notizbuch" });
  await controls.getByRole("button", { name: "Klebeband" }).click();
  await expect(page.getByRole("toolbar", { name: "Klebeband" })).toBeVisible();
  // Drag a strip over the sheet.
  const box = (await sheet.boundingBox())!;
  await page.mouse.move(box.x + 80, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, box.y + 140, { steps: 6 });
  await page.mouse.move(box.x + 320, box.y + 160, { steps: 6 });
  await page.mouse.up();
  const strip = sheet.getByRole("button", { name: "Klebeband 1 auswählen" });
  await expect(strip).toBeVisible();
  // Saved with the sheet.
  await expect
    .poll(async () => {
      const data = await (await page.request.get(`/api/pages/${id}`)).json();
      return data.notebook.sheets[0].tapes?.length ?? 0;
    })
    .toBe(1);
  await page.getByRole("toolbar", { name: "Klebeband" }).getByRole("button", { name: "Fertig" }).click();
  // With the lasso in hand a tap reveals the strip, another covers it.
  await page.getByRole("toolbar", { name: "Schreibwerkzeuge" }).getByRole("radio", { name: "Lasso" }).click();
  const tape = sheet.getByRole("button", { name: "Klebeband 1 aufdecken" });
  await tape.click();
  const open = sheet.getByRole("button", { name: "Klebeband 1 verdecken" });
  await expect(open).toHaveAttribute("aria-pressed", "true");
  await open.click();
  await expect(sheet.getByRole("button", { name: "Klebeband 1 aufdecken" })).toHaveAttribute("aria-pressed", "false");
  // "Alles aufdecken" in the menu opens every strip – only for this viewer.
  await controls.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitem", { name: "Klebeband: alles aufdecken" }).click();
  await expect(sheet.getByRole("button", { name: "Klebeband 1 verdecken" })).toBeVisible();
  // After a reload the strip is there again, covered.
  await page.reload();
  await expect(page.locator(".notebook-sheet").first().locator(".notebook-tape")).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator(".notebook-tape.is-revealed")).toHaveCount(0);
});

test("an almost level stroke sticks a strip too", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Dragging with the mouse runs on the desktop project.");
  const { id } = await setup(page);
  await page.goto(`/#page=${id}`);
  const sheet = page.locator(".notebook-sheet").first();
  await expect(sheet).toBeVisible({ timeout: 30_000 });
  await page.getByRole("toolbar", { name: "Notizbuch" }).getByRole("button", { name: "Klebeband" }).click();
  const box = (await sheet.boundingBox())!;
  await page.mouse.move(box.x + 80, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 300, box.y + 121, { steps: 6 });
  await page.mouse.up();
  await expect(sheet.getByRole("button", { name: "Klebeband 1 auswählen" })).toBeVisible();
});
