import { createdResult } from "../helpers/created-result";
import { z } from "zod";
import { test, expect } from "@playwright/test";

// K-Note keeps page creation in the toolbar and search in its own navigation row.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("“Neue Seite” and the search field at the top of the sidebar", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "A window with a mouse; phones use the bottom bar.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");

  const search = sidebar.locator(".sidebar-search-nav").getByRole("button", { name: /^Suchen/ });
  await expect(search).toBeVisible({ timeout: 30_000 });
  await expect(search.locator(".keycap")).toHaveText(/K$/);
  await search.click();
  const palette = page.getByRole("dialog", { name: "Schnellsuche" });
  await expect(palette).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);

  const create = sidebar.locator(".sidebar-toolbar .sidebar-new-page");
  await expect(create).toHaveAccessibleName("Neue Seite");
  await create.click({ modifiers: ["Shift"] });
  const dialog = page.getByRole("dialog", { name: "Neue Seite" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  const title = sidebar.locator(".nav-section[data-space-id] > .nav-section-title").first();
  await expect(title.locator(".space-name")).toHaveCSS("font-size", "12px");
  await page.mouse.move(900, 400);
  await expect(title.locator(".nav-section-tools")).toHaveCSS("opacity", "0");
  await title.hover();
  await expect(title.locator(".nav-section-tools")).toHaveCSS("opacity", "1");
  expect(errors).toEqual([]);
});

test("pages in the tree have matching visual and accessible depths", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The tree with a mouse; the drawer shows the same rows.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = z.object({ workspace: z.object({ id: z.string() }), spaces: z.array(z.object({ id: z.string() })).min(1) }).parse(await (await page.request.get("/api/bootstrap")).json());
  const create = async (title: string, parentId: string | null) =>
    createdResult(
      await (
        await page.request.post("/api/command", {
          headers: { origin },
          data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId, kind: "document", title },
        })
      ).json()
    ).id;
  const stamp = Date.now();
  const top = await create(`Ebene 0 ${stamp}`, null);
  const middle = await create(`Ebene 1 ${stamp}`, top);
  const deep = await create(`Ebene 2 ${stamp}`, middle);
  try {
    await page.goto(`/#page=${deep}`);
    const row = (id: string) => page.locator(`aside.sidebar .page-nav[data-page-id="${id}"]`);
    await expect(row(deep)).toBeVisible({ timeout: 30_000 });
    for (const [level, id] of [top, middle, deep].entries()) {
      await expect(row(id)).toHaveAttribute("aria-level", String(level + 1));
      await expect(row(id)).toHaveCSS("--sidebar-tree-level", String(level));
    }
    // The caret turns with the row's aria-expanded.
    await expect(row(middle)).toHaveAttribute("aria-expanded", "true");
    await expect(row(middle).locator(".nav-caret")).not.toHaveCSS("transform", "none");
  } finally {
    await page.request.post("/api/command", { headers: { origin }, data: { action: "page.delete", pageId: top } });
  }
});
