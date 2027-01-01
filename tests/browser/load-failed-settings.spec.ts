import { test, expect, type Page } from "@playwright/test";

// Settings that cannot be loaded or saved say so where it happened (#2027):
// an instance section offers "Erneut versuchen" instead of loading for ever
// or showing an empty list, a banner that was refused is not "Gespeichert",
// a change of the meeting settings is confirmed in its group, and a
// published database without records is not a blank page.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const broken = { status: 500, contentType: "application/json", body: '{"error":"boom"}' };

async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
      localStorage.setItem("flowplan-offline-offer", "never");
    } catch {}
  });
}

test("an instance section that cannot be loaded says so and loads on another try", async ({ page }) => {
  await signIn(page);
  let failing = true;
  await page.route("**/api/admin?*", (route) => (failing ? route.fulfill(broken) : route.continue()));
  await page.goto("/#settings/instance/users");
  const failed = page.locator(".load-failed").first();
  await expect(failed).toContainText("Konnte nicht geladen werden.", { timeout: 30_000 });
  // Pressed while the requests still fail, let go once they work: the page asks
  // more than once when it opens, and a late one would load the list first.
  await failed.getByRole("button", { name: "Erneut versuchen" }).hover();
  await page.mouse.down();
  failing = false;
  await page.mouse.up();
  await expect(page.locator(".settings-body").getByText("Alex Morgan").first()).toBeVisible();
  await expect(page.locator(".load-failed")).toHaveCount(0);
});

test("banners: a list that did not load is not empty, a refused banner is not saved", async ({ page }) => {
  await signIn(page);
  const refuse = (action: string) => page.route("**/api/admin/operations", (route) => (route.request().postData()?.includes(`"${action}"`) ? route.fulfill(broken) : route.continue()));
  await refuse("banners.list");
  await page.goto("/#settings/instance/maintenance");
  const group = page.locator("#banners");
  await expect(group.getByRole("button", { name: "Erneut versuchen" })).toBeVisible({ timeout: 30_000 });
  await expect(group).not.toContainText("Noch keine Banner");
  await page.unroute("**/api/admin/operations");
  await group.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(group.getByRole("button", { name: "Erneut versuchen" })).toHaveCount(0);
  await refuse("banners.save");
  await group.getByRole("button", { name: "Neuer Banner" }).click();
  await group.getByRole("button", { name: "Vorlage: Apps" }).click();
  await group.getByRole("button", { name: "Banner veröffentlichen" }).click();
  await expect(group.locator(".save-state.error")).toContainText("Auf dem Server ist etwas schiefgelaufen.");
  await expect(group).not.toContainText("Gespeichert");
  await expect(group.getByRole("button", { name: "Banner veröffentlichen" })).toBeVisible();
});

test("meeting settings confirm a change in its group", async ({ page }) => {
  await signIn(page);
  await page.goto("/#settings/meetings");
  const consent = page.getByRole("switch", { name: "Einwilligung erforderlich" });
  await expect(consent).toBeVisible({ timeout: 30_000 });
  await consent.click();
  await expect(page.locator("#consent")).toContainText("Gespeichert");
  await expect(page.locator("#audio")).not.toContainText("Gespeichert");
  await consent.click();
  await expect(page.locator("#consent")).toContainText("Gespeichert");
});

test("a published database without records says so in every view", async ({ page, browser }) => {
  await signIn(page);
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Leere Liste", kind: "database" })).id as string;
  const { version } = (await (await page.request.get(`/api/pages/${db}`)).json()).database;
  const types = ["table", "list", "gallery", "feed"];
  await command({
    action: "database.update",
    pageId: db,
    version,
    fields: [{ id: "title", name: "Name", type: "text" }],
    views: types.map((type) => ({ id: type, name: type, type, filters: [], sorts: [] })),
  });
  await command({ action: "page.publish", pageId: db, enabled: true });
  const token = (await (await page.request.get(`/api/pages/${db}`)).json()).page.public_token;
  const context = await browser.newContext({ locale: "de-DE" });
  try {
    const visitor = await context.newPage();
    for (const type of types) {
      await visitor.goto(`${origin}/share/${token}?view=${type}`);
      await expect(visitor.locator("main").getByText("Keine Einträge.")).toBeVisible();
    }
  } finally {
    await context.close();
  }
});
