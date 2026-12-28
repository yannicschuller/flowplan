import { test, expect } from "@playwright/test";

// What screen readers hear first: an open page has one main heading, its
// title – also when its text starts with a heading of its own –, and an
// opened record's dialog names the record.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("the main heading is the page's title, a record's dialog names the record", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Once is enough.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const where = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  const doc = (await command({ action: "page.create", ...where, title: "Protokoll der Runde" })).id as string;
  const db = (await command({ action: "page.create", ...where, title: "Vorgänge", kind: "database" })).id as string;
  const row = (await command({ action: "row.create", pageId: db, cells: { title: "Angebot prüfen" } })).id as string;

  // By hand: Playwright reads an <h1> as level 1 even with an aria-level of its own.
  const main = page.locator('[role="heading"][aria-level="1"], h1:not([aria-level])');
  await page.goto(`/#page=${doc}`);
  const text = page.getByLabel("Dokumentinhalt", { exact: true });
  await text.click();
  await page.keyboard.type("# Ergebnisse");
  await expect(text.locator("h1")).toHaveText("Ergebnisse");
  await expect(main).toHaveCount(1);
  await expect(main).toHaveAccessibleName("Protokoll der Runde");
  await expect(text.locator("h1")).toHaveAttribute("aria-level", "2");

  await page.goto(`/#page=${db}`);
  await expect(main).toHaveAccessibleName("Vorgänge");
  await page.goto(`/#page=${db}&row=${row}`);
  await expect(page.getByRole("dialog", { name: "Eintrag „Angebot prüfen“", exact: true })).toBeVisible();
});
