import { expect, test, type Locator } from "@playwright/test";
import { openRecord } from "./phone-record";

test("Add sub-page wraps its own icon and label on pages and records", async ({ page }, info) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = async <Input extends { action: string }>(data: Input) => {
    const result = await page.request.post("/api/command", { headers: { origin }, data });
    expect(result.ok(), await result.text()).toBe(true);
    return (await result.json()).id;
  };
  const base = { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  const doc = await create({ ...base, title: "Notes", kind: "document" });
  const db = await create({ ...base, title: "Tasks", kind: "database", databaseKind: "empty" });
  const row = await create({ action: "row.create", pageId: db, cells: { title: "Review" } });

  const check = async (button: Locator) => {
    await expect(button).toBeVisible();
    if (info.project.name === "desktop") await button.hover();
    const metrics = await button.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const parent = el.parentElement!.getBoundingClientRect();
      const icon = el.querySelector("svg")!.getBoundingClientRect();
      const label = document.createRange();
      label.selectNodeContents(el.lastChild!);
      const text = label.getBoundingClientRect();
      return {
        left: box.x - parent.x,
        remaining: parent.width - box.width,
        before: icon.x - box.x,
        after: box.right - text.right,
        gap: text.x - icon.right,
        height: box.height,
      };
    });
    expect(metrics.left).toBe(0);
    expect(metrics.remaining).toBeGreaterThan(0);
    expect(metrics.before).toBe(8);
    expect(metrics.after).toBeCloseTo(8, 0);
    expect(metrics.gap).toBe(6);
    if (info.project.name === "mobile") expect(metrics.height).toBeGreaterThanOrEqual(44);
  };
  await page.goto("/#page=" + doc);
  await check(page.locator(".main .subpages > .text-button"));
  await page.goto("/#page=" + db + "&row=" + row + "&full=1");
  // On a phone the record fills the screen as a dialog (upstream's calmer phone).
  await check(openRecord(page).locator(".record-subpages .text-button"));
});
