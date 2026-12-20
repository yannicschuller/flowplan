import { test, expect, type Page } from "@playwright/test";
import { openPageMenu } from "./page-top-bar";
import { createdResult } from "../helpers/created-result";

// The new-comment field (modules/comments/ui/page-comment-field.tsx) stays a
// plain field until the formatted composer has loaded: what is typed right
// after focusing it, while the composer still loads, all reaches the composer.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function holdComposerLoad(page: Page) {
  let release = () => {};
  const typed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/*.js", async (route) => {
    await typed;
    await route.continue();
  });
  return release;
}

test("typing right after focusing the comment field keeps every key while the composer loads", async ({ page }, info) => {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = createdResult(
    await (
      await page.request.post("/api/command", {
        headers: { origin },
        data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Schnell ${info.project.name} ${Date.now()}` },
      })
    ).json(),
  );
  await page.goto(`/#page=${created.id}`);
  await (await openPageMenu(page)).getByRole("menuitem", { name: "Kommentare", exact: true }).click();
  const plain = page.getByPlaceholder("Kommentar hinzufügen …");
  await expect(plain).toBeVisible({ timeout: 20_000 });
  // Every script from now on waits until the first keys are typed: the
  // composer's chunk is still loading meanwhile. Then the typing goes on,
  // key by key without waiting, while the chunk arrives and the composer
  // takes the field over.
  const release = await holdComposerLoad(page);
  await plain.focus();
  await page.keyboard.type("Schnell getippt, ");
  release();
  await page.keyboard.type("auch während der Übergabe fehlt kein Zeichen", { delay: 15 });
  const field = page.locator(".comments-panel .comment-input");
  await expect(field).toBeFocused({ timeout: 20_000 });
  await expect(field).toHaveText("Schnell getippt, auch während der Übergabe fehlt kein Zeichen");
  // The plain field is gone; the composer is shown.
  await expect(plain).toHaveCount(0);
  await expect(field).toBeVisible();
});

test("the hidden composer takes no focus while the caret holds the takeover", async ({ page }, info) => {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = createdResult(
    await (
      await page.request.post("/api/command", {
        headers: { origin },
        data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Versteckt ${info.project.name} ${Date.now()}` },
      })
    ).json(),
  );
  await page.goto(`/#page=${created.id}`);
  await (await openPageMenu(page)).getByRole("menuitem", { name: "Kommentare", exact: true }).click();
  const plain = page.getByPlaceholder("Kommentar hinzufügen …");
  await expect(plain).toBeVisible({ timeout: 20_000 });
  const release = await holdComposerLoad(page);
  await plain.focus();
  await page.keyboard.type("Entwurf");
  // The caret before the end keeps the takeover waiting.
  await page.keyboard.press("ArrowLeft");
  release();
  const field = page.locator(".comments-panel .comment-input");
  await expect(field).toHaveCount(1, { timeout: 20_000 });
  await expect(plain).toBeVisible();
  await page.keyboard.press("Shift+Tab");
  await expect(field).not.toBeFocused();
  await plain.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("!");
  await expect(field).toBeFocused({ timeout: 20_000 });
  await expect(field).toHaveText("Entwurf!");
});
