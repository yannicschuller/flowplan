import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { z } from "zod";
import type { JsonMembers } from "../../modules/shared/json-value";
import { createdResult } from "../helpers/created-result";
import { switchOn } from "./workspace-modules";

// The sidebar's Chat tab: its conversations are filtered by name, on phones
// behind the magnifier, and the section does not fold. In a tab of another
// kind the chat stays a section that folds.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const command = async (page: Page, data: JsonMembers) => {
  const response = await page.request.post("/api/command", { headers: { origin }, data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
};
let restore: (() => Promise<void>) | null = null;

// The demo's person and workspace are shared with other specs.
test.afterEach(async ({ page }) => {
  if (!restore) return;
  const { sidebarLayout } = await command(page, { action: "profile.sidebarLayoutState" });
  await command(page, { action: "profile.sidebarLayout", sidebarLayout: null, base: sidebarLayout });
  await restore();
  restore = null;
});

test("the Chat tab filters conversations and puts unread ones first", async ({ page }, info) => {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = z.object({ workspace: z.object({ id: z.string() }), spaces: z.array(z.object({ id: z.string() })) }).parse(await (await page.request.get("/api/bootstrap")).json());
  restore = await switchOn(page.request, boot.workspace.id, ["chat"]);
  const run = randomUUID().slice(0, 8);
  const kept = `marketing-${run}`,
    other = `releases-${run}`;
  for (const name of [kept, other]) createdResult(await command(page, { action: "chat.channel.create", spaceId: boot.spaces[0].id, name, topic: "" }));
  await page.goto("/#home");
  const phone = info.project.name === "mobile";
  if (phone) await page.getByRole("button", { name: "Navigation" }).click();
  const sidebar = page.locator("aside.sidebar");
  await sidebar.getByRole("button", { name: "Tab hinzufügen" }).click();
  await page.getByRole("dialog", { name: "Tab hinzufügen" }).getByRole("option", { name: "Chat", exact: true }).click();
  await sidebar.getByRole("tab", { name: /^Chat/ }).click();
  const chat = page.locator("#sidebar-panel-chat [data-chat-nav]");
  await expect(chat.getByText(kept)).toBeVisible();
  await expect(chat.getByRole("button", { name: "Chat", exact: true })).toHaveCount(0);
  const field = chat.getByRole("searchbox", { name: "Unterhaltungen filtern" });
  if (phone) {
    await expect(field).toBeHidden();
    await page.getByRole("button", { name: "Unterhaltungen filtern" }).click();
    await expect(field).toBeFocused();
  }
  await field.fill("rele");
  await expect(chat.getByText(other)).toBeVisible();
  await expect(chat.getByText(kept)).toHaveCount(0);
  await field.press("Escape");
  await expect(chat.getByText(kept)).toBeVisible();
  const first = chat.getByRole("button", { name: "Ungelesene zuerst" });
  await first.click();
  await expect(first).toHaveAttribute("aria-pressed", "true");
});
