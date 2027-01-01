import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "@playwright/test";
import { press } from "./phone-bar";
import { openSidebarTool } from "./sidebar-tools";

const png = readFileSync(join(process.cwd(), "tests/fixtures/scan.png"));

test("workspaces get an emoji or an image as their symbol", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const icon = async () =>
    (await (await page.request.get("/api/bootstrap")).json()).workspace.icon;
  const previous = boot.workspace.icon;
  // Unsafe values are refused.
  const bad = await page.request.post("/api/command", {
    headers: { origin },
    data: {
      action: "workspace.update",
      workspaceId: boot.workspace.id,
      icon: "<script>",
    },
  });
  expect(bad.status()).toBe(400);
  await page.goto("/");
  // The sidebar comes from the server: pressed before the workspace has
  // hydrated, "Einstellungen" and the drawer's button do nothing (#1249).
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __flowplanWorkspaceRenders?: number }).__flowplanWorkspaceRenders ?? -1), { timeout: 20_000 })
    .toBeGreaterThan(0);
  if (info.project.name === "mobile") await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen" }).click();
  await openSidebarTool(page, "Einstellungen");
  // Name and icon of the workspace: Settings → Arbeitsbereich → Allgemein.
  await page.getByRole("navigation", { name: "Bereiche der Einstellungen" }).getByRole("link", { name: /^Allgemein/ }).click();
  await page.getByRole("button", { name: "Emoji oder Symbol" }).click();
  const picker = page.getByRole("dialog", {
    name: "Symbol für den Arbeitsbereich",
  });
  await picker.getByPlaceholder(/Rakete/).fill("Rakete");
  await press(picker.getByRole("button", { name: /🚀/ }).first());
  await expect.poll(icon).toBe("🚀");
  await expect(
    page.locator(".workspace-switch .workspace-letter"),
  ).toContainText("🚀");
  // Symbols come from the icon library (#788), not from the emoji tab.
  await page.getByRole("button", { name: "Emoji oder Symbol" }).click();
  await expect(picker.getByText("Symbole statt Emojis")).toHaveCount(0);
  await expect(picker.getByRole("tab")).toHaveText(["Emoji", "Symbole"]);
  await press(picker.getByRole("tab", { name: "Symbole", exact: true }));
  await press(picker.getByRole("radio", { name: "Farbe Grün" }));
  await press(picker.getByRole("option", { name: "Symbol Rakete" }));
  await expect.poll(icon).toBe("icon:Rocket:#448361");
  await expect(
    page.locator('.workspace-switch .workspace-letter svg[fill="#448361"]'),
  ).toBeVisible();
  await page.getByLabel("Bild für den Arbeitsbereich").setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: png,
  });
  await expect.poll(icon).toMatch(/^data:image\/(webp|png);base64,/);
  await expect(
    page.locator(".workspace-switch .workspace-letter img"),
  ).toBeVisible();
  // Exact: pages of other specs in the sidebar (“Termin entfernen …”) match too.
  await page.getByRole("button", { name: "Entfernen", exact: true }).click();
  await expect.poll(icon).toBe("");
  await expect(page.locator(".workspace-switch .workspace-letter")).toHaveText(
    boot.workspace.name.slice(0, 1).toUpperCase(),
  );
  await page.request.post("/api/command", {
    headers: { origin },
    data: {
      action: "workspace.update",
      workspaceId: boot.workspace.id,
      icon: previous && /^[A-Za-z]$/.test(previous) ? "" : previous,
    },
  });
  expect(errors).toEqual([]);
});
