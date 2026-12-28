import { test, expect } from "@playwright/test";
import { switchOn } from "./workspace-modules";

// "Nur lesen" in the same place on every page someone may only read, and a
// switched-off building block that says so, with the way to its switch
// (components/read-only-note.tsx, components/feature-off.tsx).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("every kind of page says “Nur lesen” to whoever may only read it", async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded", workspaceId: boot.workspace.id });
  const tag = `${info.project.name} ${Date.now()}`;
  const note = page.locator(".page-top-actions .read-only-note");
  for (const kind of ["document", "database", "dashboard", "whiteboard"]) {
    const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Lesen ${kind} ${tag}`, kind });
    await page.goto(`/#page=${id}`);
    await expect(page.locator(".page-top-actions .save-status")).toBeAttached({ timeout: 30_000 });
    await expect(note).toHaveCount(0);
    await command({ action: "grant.set", resourceId: id, userId: boot.user.id, role: "viewer" });
    await page.reload();
    await expect(note).toBeVisible({ timeout: 30_000 });
    await expect(note).toHaveText("Nur lesen");
    await expect(page.locator(".page-top-actions .save-status")).toHaveCount(0);
    if (kind === "whiteboard") await expect(page.locator(".whiteboard")).not.toContainText("Gespeichert");
  }
});

test("the chat, switched off: what is off, and for owners the way to switch it on", async ({ page }) => {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded", workspaceId: boot.workspace.id } });
  await page.goto("/#chat");
  const off = page.locator(".ui-empty-state", { hasText: "ist ausgeschaltet" });
  await expect(off).toBeVisible({ timeout: 30_000 });
  await expect(off).toContainText("Chat");
  await off.getByRole("button", { name: "In den Einstellungen einschalten" }).click();
  await expect(page).toHaveURL(/#settings\/workspacefeatures/);
  const back = await switchOn(page.request, boot.workspace.id, ["chat"]);
  try {
    await page.goto("/#chat");
    await page.reload();
    await expect(page.locator(".chat-overview")).toBeVisible({ timeout: 30_000 });
    await expect(off).toHaveCount(0);
  } finally {
    await back();
  }
});
