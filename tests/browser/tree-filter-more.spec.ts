import { test, expect } from "@playwright/test";

// The page tree's filter in a large workspace: one letter shows the first
// 200 matches, the rest on request, and the focus goes on to the first row
// that came. The pages are put into the server's answer.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("a filter that fits hundreds of pages shows them in steps", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same tree; on phones it is in the drawer.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as { id: string };
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title: "Zimmerliste" });
  const word = `zq${Date.now().toString(36)}`;
  await page.route(
    (url) => url.pathname === "/api/bootstrap",
    async (route) => {
      // The whole list, not what changed in it (lib/page-list.ts).
      const { "if-none-match": _tag, ...headers } = route.request().headers();
      const response = await route.fetch({ url: route.request().url().replace("&pages=slim", ""), headers });
      if (response.status() !== 200) return route.fulfill({ response });
      const data = await response.json();
      const like = data.pages.find((p: { id: string }) => p.id === id);
      for (let i = 0; i < 450; i++) data.pages.push({ ...like, id: `00000000-0000-4000-9000-${String(i).padStart(12, "0")}`, title: `${word} ${i + 1}`, position: 1000 + i });
      await route.fulfill({ response, json: data });
    },
  );
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  await expect(sidebar.getByRole("treeitem", { name: "Zimmerliste" }).first()).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new Event("flowplan:pages-changed")));
  const filter = sidebar.getByRole("searchbox", { name: "Seiten filtern" });
  if (!(await filter.isVisible())) await sidebar.getByRole("button", { name: "Seiten filtern" }).click();
  await filter.fill(word);
  const rows = sidebar.locator('[role="treeitem"]').filter({ hasText: word });
  await expect(rows).toHaveCount(200, { timeout: 20_000 });
  const more = sidebar.getByRole("button", { name: "Weitere 200 von 250 anzeigen" });
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(400);
  await expect(sidebar.locator('[data-tree-id="00000000-0000-4000-9000-000000000200"]')).toBeFocused();
  await sidebar.getByRole("button", { name: "Weitere 50 von 50 anzeigen" }).click();
  await expect(rows).toHaveCount(450);
  await expect(sidebar.getByRole("button", { name: /^Weitere \d+ von/ })).toHaveCount(0);
  // Another filter starts with the first ones again.
  await filter.fill(`${word} `);
  await expect(rows).toHaveCount(200);
});
