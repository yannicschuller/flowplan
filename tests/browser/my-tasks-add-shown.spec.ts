import { test, expect } from "@playwright/test";
import type { JsonMembers } from "../../modules/shared/json-value";

// "Aufgabe hinzufügen" in My tasks shows what became of the task: it is
// scrolled to and highlighted; when a filter leaves it out, a line says
// where it went, with "Anzeigen" (modules/tasks/ui/my-tasks.tsx, addedKey).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("a new task shows itself, or says where it is", async ({ page }, info) => {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: JsonMembers) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
  };
  await command({ action: "profile.onboarded" });
  // (A test server may sign every test in as the same person.)
  await command({ action: "task.target", workspaceId: boot.workspace.id, databaseId: null });
  await page.goto("/#tasks");
  const field = page.getByRole("combobox", { name: "Aufgabe hinzufügen" });
  await expect(field).toBeVisible({ timeout: 30_000 });
  const tag = `${info.project.name} ${Date.now()}`;
  await field.fill(`Blumen gießen ${tag}`);
  await field.press("Enter");
  const row = (text: string) => page.locator(".my-tasks-group li", { hasText: text });
  await expect(row(`Blumen gießen ${tag}`)).toBeInViewport({ timeout: 15_000 });

  // The search leaves the next one out.
  const search = page.getByRole("searchbox", { name: "Aufgaben durchsuchen" });
  if (info.project.name === "mobile") await page.getByRole("button", { name: "Aufgaben durchsuchen" }).click();
  await search.fill(`Blumen gießen ${tag}`);
  await expect(row(`Blumen gießen ${tag}`)).toBeVisible();
  await field.fill(`Post holen ${tag}`);
  await field.press("Enter");
  const line = page.getByText(`„Post holen ${tag}“ ist in „`);
  await expect(line).toBeVisible({ timeout: 15_000 });
  await expect(row(`Post holen ${tag}`)).toHaveCount(0);
  await page.getByRole("button", { name: "Anzeigen", exact: true }).click();
  await expect(row(`Post holen ${tag}`)).toBeInViewport({ timeout: 15_000 });
});
