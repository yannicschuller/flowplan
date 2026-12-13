import { test, expect } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

test("calendar option checkbox aligns with the compact controls", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The wide calendar toolbar fits on one row.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const created = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `L-24 calendar alignment ${info.project.name} ${Date.now()}`,
    kind: "database",
  });
  const pageId = createdResult(created).id;
  try {
    const read = async () => (await page.request.get(`/api/pages/${pageId}`)).json();
    await command({
      action: "database.update",
      pageId,
      version: (await read()).database.version,
      fields: [
        { id: "title", name: "Name", type: "text" },
        { id: "date", name: "Date", type: "date" },
      ],
      views: [{ id: "cal", name: "Calendar", type: "calendar", filters: [], sorts: [], dateField: "date", calendar: { mode: "month", timeZone: "UTC" } }],
    });
    await page.goto(`/#page=${pageId}`);
    await expect(page.locator(".calendar-view")).toBeVisible();
    const options = page.locator(".calendar-options");
    await expect(options.locator(".fp-select").first()).toBeVisible();
    const centers = await options.evaluate((root) => {
      const box = (selector: string) => {
        const element = root.querySelector<HTMLElement>(selector);
        if (!element) throw new Error(`missing ${selector}`);
        const rect = element.getBoundingClientRect();
        return rect.top + rect.height / 2;
      };
      return {
        view: box(":scope > .fp-select"),
        checkbox: box(":scope > .checkbox-label"),
        checkboxInput: box(":scope > .checkbox-label > input"),
        date: box(":scope > .date-part"),
      };
    });
    for (const [control, center] of Object.entries(centers))
      expect(Math.abs(center - centers.view), `${control} center: ${JSON.stringify(centers)}`).toBeLessThanOrEqual(1);
  } finally {
    await command({ action: "page.delete", pageId });
  }
});
