import { test, expect } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

// A failed library search (#735) is not "Nichts gefunden.": it says the
// search failed and can be tried again – in the library's start (all
// shelves) and in one shelf.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("a failed library search shows an error with a retry, not empty results", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  const tag = `${info.project.name}${Date.now()}`;
  const name = `Wissen ${tag}`;
  const spaceId = createdResult(await command({ action: "space.create", workspaceId: boot.workspace.id, name, private: false })).id;
  await command({ action: "space.update", spaceId, name, private: false, library: true });
  await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId, title: `Anleitung ${tag}` });

  // All shelves: the first request fails, the retry goes through.
  let failing = true;
  await page.route("**/api/library/search?*", (route) => (failing ? route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"boom"}' }) : route.continue()));
  await page.goto("/#library");
  await page.getByRole("searchbox", { name: "In allen Regalen suchen" }).fill(`Anleitung ${tag}`);
  const results = page.getByRole("region", { name: "Suchergebnisse" });
  await expect(results.getByRole("alert")).toContainText("Die Suche hat nicht geklappt.");
  await expect(results).not.toContainText("Nichts gefunden.");
  failing = false;
  await results.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(results.getByRole("alert")).toHaveCount(0);
  await expect(results).toContainText(`Anleitung ${tag}`);

  // One shelf: its own search, the same way.
  failing = true;
  await page.route("**/api/search?*", (route) => (failing ? route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"boom"}' }) : route.continue()));
  await page.goto(`/#library/${spaceId}`);
  await page.getByPlaceholder("In der Bibliothek suchen …").fill("Anleitung");
  const shelf = page.getByRole("region", { name: "Suchergebnisse" });
  await expect(shelf.getByRole("alert")).toContainText("Die Suche hat nicht geklappt.");
  await expect(shelf).not.toContainText("Nichts gefunden.");
  failing = false;
  await shelf.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(shelf.getByRole("alert")).toHaveCount(0);
  await expect(shelf.locator("p.muted", { hasText: "Wird gesucht" })).toHaveCount(0);
  expect(errors).toEqual([]);
});
