import { test, expect } from "@playwright/test";

// A published database with many views (#2060): on phones the tabs stay in
// one row that scrolls sideways, with the shown view in sight.
test("the views of a published database are one row on phones", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "mobile", "On a computer the tabs wrap.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const db = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: `Ansichten ${Date.now()}` })).id;
  const views = ["Alle Projekte", "Diese Woche", "Nach Verantwortung", "Kurzliste", "Neuigkeiten", "Archiv"].map((name, i) => ({ id: `v${i}`, name, type: i % 2 ? "list" : "table", filters: [], sorts: [] }));
  await command({ action: "database.update", pageId: db, version: 1, fields: [{ id: "title", name: "Name", type: "text" }], views });
  await command({ action: "page.publish", pageId: db, enabled: true });
  const token = (await (await page.request.get(`/api/pages/${db}`)).json()).page.public_token;
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "de-DE" });
  const visitor = await context.newPage();
  await visitor.goto(`${origin}/share/${token}?view=v5`);
  const tabs = visitor.getByRole("navigation", { name: "Ansichten" }).getByRole("link");
  await expect(tabs).toHaveCount(6);
  await expect(tabs.last()).toHaveAttribute("aria-current", "page");
  // Not 1: the row scrolls to whole pixels, the tab ends between two.
  await expect(tabs.last()).toBeInViewport({ ratio: 0.9 });
  const tops = await tabs.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  expect(await visitor.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await context.close();
});
