import { test, expect, type Page } from "@playwright/test";
import { switchOn } from "./workspace-modules";

// What does not come says so in its own place, with "Erneut versuchen" –
// the page itself, "Meine Aufgaben", a chat channel – instead of a bare
// line, placeholders for good or an empty list; and what takes longer than
// eight seconds says that too (components/load-state.tsx).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const broken = { status: 500, contentType: "application/json", body: '{"error":"boom"}' };

async function workspace(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = async (title: string) => (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title })).id as string;
  return { boot, command, create };
}

test("a page that cannot be loaded names itself and loads on another try", async ({ page }, info) => {
  const { create } = await workspace(page);
  const title = `Protokoll ${info.project.name} ${Date.now()}`;
  const id = await create(title);
  let failing = true;
  await page.route(`**/api/pages/${id}*`, (route) => (failing ? route.fulfill(broken) : route.continue()));
  await page.goto(`/#page=${id}`);
  const failed = page.locator(".load-failed");
  await expect(failed.getByRole("heading")).toHaveText(title, { timeout: 30_000 });
  await expect(failed).toContainText("Konnte nicht geladen werden.");
  await expect(page.locator(".breadcrumb")).toContainText(title);
  await expect(page.locator(".toast-error")).toHaveCount(0);
  failing = false;
  await failed.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(page.locator("textarea.page-title")).toHaveValue(title);
  await expect(failed).toHaveCount(0);
});

test("a page that takes long says so after eight seconds", async ({ page }) => {
  const { create } = await workspace(page);
  const id = await create(`Langsam ${Date.now()}`);
  let holding = true;
  await page.route(`**/api/pages/${id}*`, (route) => (holding ? undefined : route.continue()));
  await page.goto(`/#page=${id}`);
  const slow = page.locator(".load-slow-card");
  await expect(slow).toContainText("Dauert länger als sonst.", { timeout: 30_000 });
  holding = false;
  await slow.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(page.locator("textarea.page-title")).toHaveValue(/^Langsam/);
  await expect(slow).toHaveCount(0);
});

test("„Meine Aufgaben“ that cannot be loaded offers another try", async ({ page }) => {
  await workspace(page);
  let failing = true;
  await page.route(/\/api\/(tasks|records)\b/, (route) => (failing ? route.fulfill(broken) : route.continue()));
  await page.goto("/#tasks");
  const failed = page.locator("main .load-failed");
  await expect(failed).toContainText("Konnte nicht geladen werden.", { timeout: 30_000 });
  failing = false;
  await failed.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(failed).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("Konnte nicht geladen werden.");
});

test("a chat channel that cannot be loaded offers another try", async ({ page }, info) => {
  const { boot, command } = await workspace(page);
  const switchBack = await switchOn(page.request, boot.workspace.id, ["chat"]);
  try {
    const { id } = await command({ action: "chat.channel.create", spaceId: boot.spaces[0].id, name: `laden-${info.project.name}-${Date.now()}` });
    let failing = true;
    await page.route(`**/api/chat/messages?*channel=${id}*`, (route) => (failing ? route.fulfill(broken) : route.continue()));
    await page.goto(`/#chat/${id}`);
    const failed = page.locator("main .load-failed");
    await expect(failed).toContainText("Konnte nicht geladen werden.", { timeout: 30_000 });
    failing = false;
    await failed.getByRole("button", { name: "Erneut versuchen" }).click();
    await expect(failed).toHaveCount(0);
  } finally {
    await switchBack();
  }
});
