import { z } from "zod";
import { test, expect } from "@playwright/test";
import { switchOn } from "./workspace-modules";

// #1082: tabs in the sidebar – Pages, Chat (chat on), Calendar (calendar or
// meetings on) below the navigation; clicks, Alt + 1 / 2 / 3 and the arrow
// keys switch them, the Pages tab keeps its state while hidden, the tab is
// remembered on the device, opening a conversation shows the Chat tab, an
// unread message shows as a badge on the inactive Chat tab, and Settings →
// Appearance switches the tabs off.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
let restore: (() => Promise<void>) | null = null;
test.afterEach(async ({ page }) => {
  await restore?.();
  restore = null;
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.sidebarTabs", sidebarTabs: true } });
});

test("sidebar tabs: switching, keys, remembered, chat opens its tab, badge, setting off", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same sidebar slides out on phones (gallery scenes).");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const wid = z.string().parse(boot.workspace.id);
  restore = await switchOn(page.request, wid, ["chat"]);
  await page.goto("/#home");
  await page.evaluate(() => localStorage.removeItem("flowplan.sidebar-tab"));
  await page.reload();

  const sidebar = page.locator("aside.sidebar");
  const tablist = sidebar.getByRole("tablist", { name: "Seitenleiste" });
  const tab = (name: RegExp) => tablist.getByRole("tab", { name });
  await expect(tablist.getByRole("tab")).toHaveCount(3);
  await expect(tab(/^Seiten/)).toHaveAttribute("aria-selected", "true");
  // Above the tabs, always: the navigation.
  await expect(sidebar.getByRole("navigation", { name: "Navigation", exact: true })).toBeVisible();
  const pagesPanel = sidebar.locator("#sidebar-panel-pages");
  await expect(pagesPanel).toBeVisible();

  // The page filter keeps its text while another tab shows (kept mounted).
  // The fork folds the field behind the toolbar's funnel.
  await sidebar.locator(".tree-filter-toggle").click();
  const filter = pagesPanel.getByRole("searchbox", { name: "Seiten filtern" });
  await filter.fill("zzz");

  // Click: Chat, with the conversations.
  await tab(/^Chat/).click();
  await expect(tab(/^Chat/)).toHaveAttribute("aria-selected", "true");
  await expect(pagesPanel).toBeHidden();
  await expect(sidebar.locator("[data-chat-nav]")).toBeVisible({ timeout: 60_000 });
  await expect(sidebar.getByRole("searchbox", { name: "Unterhaltungen filtern" })).toBeVisible();

  // Arrow keys within the row (roving focus), Home and End.
  await tab(/^Chat/).focus();
  await page.keyboard.press("ArrowRight");
  await expect(tab(/^Kalender/)).toHaveAttribute("aria-selected", "true");
  await expect(tab(/^Kalender/)).toBeFocused();
  await expect(tab(/^Kalender/)).toHaveAttribute("tabindex", "0");
  await expect(tab(/^Seiten/)).toHaveAttribute("tabindex", "-1");
  await expect(sidebar.locator(".sidebar-month-grid")).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Home");
  await expect(tab(/^Seiten/)).toHaveAttribute("aria-selected", "true");
  await expect(filter).toHaveValue("zzz");
  await filter.fill("");

  // Alt + 2 / 3 / 1 from the page.
  await Promise.allSettled([page.locator("main").first().click({ position: { x: 5, y: 5 } })]);
  await page.keyboard.press("Alt+Digit2");
  await expect(tab(/^Chat/)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Alt+Digit3");
  await expect(tab(/^Kalender/)).toHaveAttribute("aria-selected", "true");

  // Remembered on this device.
  await page.reload();
  await expect(tab(/^Kalender/)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Alt+Digit1");
  await expect(tab(/^Seiten/)).toHaveAttribute("aria-selected", "true");

  // A conversation opened from elsewhere (its address) shows the Chat tab.
  const list = await (await page.request.get(`/api/chat/channels?workspace=${wid}`)).json();
  const general = z.array(z.looseObject({ id: z.string(), general: z.boolean().optional() })).parse(list.channels).find((c) => c.general) ?? list.channels[0];
  await page.goto(`/#chat/${general.id}`);
  await expect(tab(/^Chat/)).toHaveAttribute("aria-selected", "true");

  // A message from someone else, unread: a badge on the inactive Chat tab.
  await tab(/^Seiten/).click();
  // (Another member, made in the test server's database, writes.)
  if (process.env.FLOWPLAN_DATA_DIR) {
    const { DatabaseSync } = await import("node:sqlite");
    const { join } = await import("node:path");
    const { randomUUID, randomBytes, createHash } = await import("node:crypto");
    const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR, "flowplan.sqlite"));
    db.exec("PRAGMA busy_timeout=5000;");
    const uid = randomUUID(),
      token = randomBytes(32).toString("hex");
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `tabs:${uid}`, "Tara Tab", `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
    db.prepare("INSERT INTO members VALUES(?,?,?)").run(wid, uid, "editor");
    db.close();
    const dm = await page.request.post("/api/command", { headers: { origin }, data: { action: "chat.dm.open", workspaceId: wid, userIds: [uid] } });
    expect(dm.ok(), await dm.text()).toBe(true);
    const sent = await page.request.post("/api/command", {
      headers: { origin, cookie: `flowplan_session=${token}` },
      data: { action: "chat.send", channelId: (await dm.json()).id, messageId: randomUUID(), text: "Hallo" },
    });
    expect(sent.ok(), await sent.text()).toBe(true);
    await expect(tab(/^Chat/).locator("[data-sidebar-tab-badge]")).toBeVisible({ timeout: 30_000 });
    await expect(tab(/^Chat/)).toHaveAccessibleName(/1 ungelesen/);
  }

  // Settings → Appearance: off – one list, the Chat section back in it.
  await page.goto("/#settings/appearance/sidebar-tabs");
  const toggle = page.getByRole("switch", { name: "Seitenleiste mit Tabs" });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(sidebar.getByRole("tablist")).toHaveCount(0);
  await expect(sidebar.locator("[data-chat-nav]")).toBeVisible();
  await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).sidebarTabs).toBe(false);
  expect(errors).toEqual([]);
});
