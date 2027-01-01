import { test, expect } from "@playwright/test";

// The issue sync's dialog (components/issue-sync-database.tsx) is there as
// long as its database is open: opened, it suggests a mapping from the
// properties the database has now, not from those it had when the page was
// opened. The connection is answered here; no repository is asked.
test("the issue sync suggests properties added while the database is open and drops deleted ones", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same dialog on phones.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Tickets ${Date.now()}`, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  const setFields = async (fields: Record<string, unknown>[]) =>
    command({
      action: "database.update",
      pageId: db.id,
      version: (await read()).database.version,
      fields: [{ id: "title", name: "Name", type: "text" }, ...fields],
      views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
    });
  const state = { id: "state", name: "Phase", type: "select", options: ["Neu", "Erledigt"] };
  await setFields([]);
  await page.route("**/api/issue-sync**", (route) =>
    route.fulfill({
      json: route.request().method() === "GET" ? { manage: true, connections: [{ id: "c1", provider: "github", baseUrl: "", repo: "acme/app" }], map: null } : { labels: [] },
    }),
  );

  // The tab follows the workspace: changes made below arrive in it.
  let following = false;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/live") following = true;
  });
  await page.goto(`/#page=${db.id}`);
  const header = (id: string) => page.locator(`.data-table thead th[data-field-id="${id}"]`);
  await expect(header("title")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => following, { timeout: 10_000 }).toBe(true);
  await page.waitForTimeout(1000);
  const dialog = page.getByRole("dialog", { name: "Issues synchronisieren" });
  const chosen = (name: string) => dialog.getByRole("combobox", { name, exact: true });
  const open = async () => {
    await page.evaluate((id) => (location.hash = `page=${id}&issueSync=1`), db.id);
    await expect(chosen("Titel")).toHaveValue("title", { timeout: 15_000 });
  };

  // Two properties come while the page is open: both are suggested.
  await setFields([state, { id: "tags", name: "Schlagworte", type: "multiselect", options: ["Rot"] }]);
  await expect(header("tags")).toBeVisible({ timeout: 15_000 });
  await open();
  await expect(chosen("Offen / geschlossen")).toHaveValue("state");
  await expect(chosen("Labels")).toHaveValue("tags");
  // A choice made by hand, not saved.
  await chosen("Beschreibung").selectOption("title");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // The multi-select is deleted: not mapped any more, with a button for a new
  // one; the choice by hand is still there.
  await setFields([state]);
  await expect(header("tags")).toHaveCount(0, { timeout: 15_000 });
  await open();
  await expect(chosen("Labels")).toHaveValue("");
  await expect(dialog.getByRole("row").filter({ has: page.getByRole("combobox", { name: "Labels", exact: true }) }).getByRole("button", { name: "Eigenschaft erstellen" })).toBeVisible();
  await expect(chosen("Offen / geschlossen")).toHaveValue("state");
  await expect(chosen("Beschreibung")).toHaveValue("title");
  expect(errors).toEqual([]);
});
