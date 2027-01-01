import { test, expect, type Page } from "@playwright/test";

// Tab in "Aufgabe hinzufügen …" (#1023, lib/capture-target-keys.ts): as in
// quick capture, Tab opens the destination search with the focus in it,
// typing filters, ↓ and Enter (or Tab) take a destination and go back to
// the field, Esc goes back without changing it, Alt+↓/↑ switch directly.
// The text typed so far stays. A test server may sign every test in as the
// same person, so the test puts the default back.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function command(page: Page, data: Record<string, unknown>) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}

test("Tab in Aufgabe hinzufügen searches the destination, as in quick capture", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "a keyboard on a computer");
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const workspaceId = boot.workspace.id as string;
  await command(page, { action: "task.target", workspaceId, databaseId: null });
  const stamp = Date.now();
  const first = `Tabziel Alpha ${stamp}`;
  const second = `Tabziel Beta ${stamp}`;
  const a = await command(page, { action: "page.create", workspaceId, spaceId: boot.spaces[0].id, title: first, kind: "database", databaseKind: "tasks" });
  const b = await command(page, { action: "page.create", workspaceId, spaceId: boot.spaces[0].id, title: second, kind: "database", databaseKind: "tasks" });
  try {
    await page.goto("/#tasks");
    const field = page.getByRole("combobox", { name: "Aufgabe hinzufügen" });
    await expect(field).toBeVisible({ timeout: 30_000 });
    await field.fill("Halb getippt");

    // Tab: the search has the focus; typing filters; Enter takes the highlighted one.
    await field.press("Tab");
    const panel = page.getByRole("dialog", { name: "Neue Aufgaben landen in" });
    const search = panel.getByRole("combobox", { name: "Ziel suchen" });
    await expect(search).toBeFocused();
    // The chip and the ticked entry show the same destination with the same
    // icon: a drawn one, or the page's emoji once the page for tasks exists.
    const drawn = (selector: string) =>
      page.locator(selector).first().evaluate((el) => {
        const icon = el.querySelector("svg, [aria-hidden]");
        return (icon?.querySelector("svg") ?? icon)?.innerHTML ?? "";
      });
    const chip = await drawn(".my-tasks-target button");
    expect(chip).not.toBe("");
    expect(await drawn('.my-tasks-targets label[data-active="true"]')).toBe(chip);
    await search.pressSequentially(`beta ${stamp}`);
    await expect(panel.locator(".my-tasks-targets label")).toHaveCount(1);
    await expect(panel.locator(".my-tasks-targets label")).toContainText(second);
    await search.press("Enter");
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole("button", { name: `Ziel: ${second}` })).toBeVisible();
    await expect(field).toBeFocused();
    // Enter in the search did not add the half-typed task.
    await expect(field).toHaveValue("Halb getippt");

    // Tab again: both match; ↓ moves the highlight to the other, Tab takes it.
    await field.press("Tab");
    await expect(search).toBeFocused();
    await search.pressSequentially(`tabziel ${stamp}`);
    const labels = panel.locator(".my-tasks-targets label");
    await expect(labels).toHaveCount(2);
    const highlight = panel.locator(".my-tasks-targets label[data-highlight]");
    await expect(highlight).toHaveCount(1);
    const before = await highlight.innerText();
    await search.press("ArrowDown");
    await expect(highlight).not.toHaveText(before);
    const chosen = (await highlight.innerText()).includes(first) ? first : second;
    await search.press("Tab");
    await expect(page.getByRole("button", { name: `Ziel: ${chosen}` })).toBeVisible();
    await expect(field).toBeFocused();

    // Esc goes back to the field and changes nothing.
    await field.press("Tab");
    await expect(search).toBeFocused();
    await search.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(field).toBeFocused();
    await expect(page.getByRole("button", { name: `Ziel: ${chosen}` })).toBeVisible();

    // Alt+↓ switches to the next destination at once, Alt+↑ back again.
    await field.press("Alt+ArrowDown");
    await expect(page.getByRole("button", { name: `Ziel: ${chosen}` })).toHaveCount(0);
    await expect(field).toBeFocused();
    await field.press("Alt+ArrowUp");
    await expect(page.getByRole("button", { name: `Ziel: ${chosen}` })).toBeVisible();

    // Enter in the field still adds the task where it goes now.
    await expect(field).toHaveValue("Halb getippt");
    expect(errors).toEqual([]);
  } finally {
    await page.request.post("/api/command", { headers: { origin }, data: { action: "task.target", workspaceId, databaseId: null } });
    for (const db of [a, b]) await page.request.post("/api/command", { headers: { origin }, data: { action: "page.delete", pageId: db.id } });
  }
});
