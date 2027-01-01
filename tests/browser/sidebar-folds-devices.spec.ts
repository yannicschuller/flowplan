import { test, expect } from "@playwright/test";

// What is folded in the sidebar follows the account on every device (#97,
// components/sidebar-folds-state.ts). The workspace menu switches without a
// reload: a newer fold in the workspace one leaves says nothing about the
// one entered, whose folds may have come from another device meanwhile.
test("folds made on another device show after switching back to their workspace", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same state in the phone's drawer.");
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
  const stamp = Date.now();
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const spaceId = boot.spaces[0].id as string;
  const otherName = `Zweites Gerät ${stamp}`;
  const other = await command({ action: "workspace.create", name: otherName });
  let folded = false;
  try {
    const otherBoot = await (await page.request.get(`/api/bootstrap?workspace=${other.id}`)).json();
    const create = async (title: string, parentId?: string) =>
      (await command({ action: "page.create", workspaceId: other.id, spaceId: otherBoot.spaces[0].id, title, ...(parentId ? { parentId } : {}) })).id as string;
    const top = await create(`Oben ${stamp}`);
    const below = await create(`Unten ${stamp}`, top);

    const nav = page.locator(".sidebar");
    const entry = (id: string) => nav.locator(`.page-nav[data-page-id="${id}"]`);
    const switchTo = async (name: string) => {
      await page.locator(".workspace-switch").click();
      await page.getByRole("menuitem").filter({ hasText: name }).click();
      await expect(page.locator(".workspace-switch")).toContainText(name);
    };
    await page.goto("/#home");
    await expect(page.locator(".workspace-switch")).toContainText(boot.workspace.name, { timeout: 30_000 });
    // Nothing was ever folded in the other workspace: its pages are closed.
    await switchTo(otherName);
    await expect(entry(top)).toBeVisible();
    await expect(entry(below)).toHaveCount(0);
    await switchTo(boot.workspace.name);

    // Another device unfolds the page there; then this tab folds a space here.
    await command({ action: "sidebar.state", workspaceId: other.id, changes: { [`p:${top}`]: true } });
    const toggle = nav.locator(`.nav-section[data-space-id="${spaceId}"] > .nav-section-title > .space-toggle`);
    folded = (await toggle.getAttribute("aria-expanded")) === "false";
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", String(folded));

    await switchTo(otherName);
    await expect(entry(below)).toBeVisible({ timeout: 15_000 });
    expect(errors).toEqual([]);
  } finally {
    await command({ action: "sidebar.state", workspaceId: boot.workspace.id, changes: { [`s:${spaceId}`]: folded } });
    await command({ action: "workspace.delete", workspaceId: other.id, confirmName: otherName });
  }
});
