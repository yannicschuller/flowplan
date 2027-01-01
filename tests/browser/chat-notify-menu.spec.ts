import { test, expect, type Locator, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// The bell in a conversation's header (components/chat/chat-conversation.tsx):
// its menu "Benachrichtigen bei" is the app's menu – it opens below the bell
// with a gap (on phones as the bottom sheet of menus, #1354), never over the
// header's buttons; it is opaque and lies above
// the header and the messages (nothing of them, no divider line, shows
// through); its heading is the small muted menu label, its text aligned with
// the items' text; the chosen level has the check; on touch screens every
// row is 44 px high. By keyboard: Enter opens it on the first level, the
// arrows move, Enter chooses, Escape closes it and the focus is back on the
// bell. Light and dark, desktop and phone.
test("chat: the bell's menu below the bell, opaque, aligned, by keyboard", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(240_000);
  const phone = info.project.name !== "desktop";
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `chat-notify-menu:${uid}`, "Nora Glocke", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
  const context = await browser.newContext({
    locale: "de-DE",
    ...(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 860 } }),
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.goto(`${origin}/#home`);
    await expect(page.locator(".workspace-switch").first()).toBeAttached({ timeout: 60_000 });
    const boot = await (await page.request.get("/api/bootstrap")).json();
    const wid = boot.workspace.id as string;
    const command = async (data: Record<string, unknown>) => {
      const answer = await page.request.post("/api/command", { headers: { origin }, data });
      expect(answer.ok(), await answer.text()).toBe(true);
      return await answer.json();
    };
    await command({ action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });
    const space = (boot.spaces as { id: string; deleted_at?: string | null; private?: number }[]).find((s) => !s.deleted_at && !s.private)!;
    const channelId = (await command({ action: "chat.channel.create", spaceId: space.id, name: "glocke" })).id as string;
    // Messages, so the day's divider line runs below the header.
    for (const text of ["Guten Morgen", "Wer ist heute dabei?", "Ich!"]) await command({ action: "chat.send", channelId, messageId: randomUUID(), text });

    const enter = async () => {
      // Opened anew, not by changing the address of the open page: while that
      // one still starts, Next writes its first address (#home) back.
      await page.goto("about:blank");
      await page.goto(`${origin}/#chat/${channelId}`);
      if (phone) return;
      const nav = page.locator("[data-chat-nav]");
      await expect(nav).toBeVisible({ timeout: 60_000 });
      await nav.getByRole("link", { name: /^glocke/ }).click();
    };
    const header = page.locator(".chat-header");
    const bell = header.getByRole("button", { name: /^Benachrichtigungen:/ });
    const menu = page.locator("[data-chat-notify-menu]");
    const opened = async () => {
      await expect(menu).toBeVisible();
      // On a phone a sheet (a dialog) with the menu in it.
      await expect(menu).toHaveAttribute("role", phone ? "dialog" : "menu");
      // Its unfolding (a few ms) is over.
      await expect.poll(() => menu.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
    };

    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await enter();
      await expect(bell).toBeVisible({ timeout: 60_000 });
      await expect(page.locator("[data-chat-message]").filter({ hasText: "Ich!" })).toBeVisible({ timeout: 30_000 });
      await bell.click();
      await opened();
      await checkMenu(page, menu, header, scheme);
      // Escape closes it; the focus is back on the bell.
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await expect(bell).toBeFocused();
    }

    // By keyboard: Enter opens it on the first level, the arrows move,
    // Enter chooses.
    await bell.focus();
    await page.keyboard.press("Enter");
    await opened();
    await expect(menu.getByRole("menuitemradio", { name: "Alle Nachrichten" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitemradio", { name: "Nur Erwähnungen" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(menu).toHaveCount(0);
    await expect(bell).toHaveAccessibleName("Benachrichtigungen: Nur Erwähnungen");
    await expect(bell).toBeFocused();
    // Reopened: the chosen level has the check, "Auf Standard zurücksetzen" follows below a line.
    await page.keyboard.press("Enter");
    await opened();
    await expect(menu.getByRole("menuitemradio", { name: "Nur Erwähnungen" })).toHaveAttribute("aria-checked", "true");
    await expect(menu.getByRole("separator")).toHaveCount(1);
    await expect(menu.getByRole("menuitem", { name: "Auf Standard zurücksetzen" })).toBeVisible();
    await checkMenu(page, menu, header, "dark");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(bell).toBeFocused();

    // Muted for a while in the channel's settings: the bell says so, and its
    // menu ends it.
    await command({ action: "chat.notify", channelId, mutedUntil: Date.now() + 3_600_000 });
    await enter();
    await expect(bell).toHaveAccessibleName(/^Benachrichtigungen: Stumm bis /, { timeout: 60_000 });
    await bell.click();
    await opened();
    await menu.getByRole("menuitem", { name: "Stummschaltung aufheben" }).click();
    await expect(bell).toHaveAccessibleName("Benachrichtigungen: Nur Erwähnungen");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    db.close();
  }
});

type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

// While the menu is open, Radix hides the rest of the page from assistive
// technology (aria-hidden): the header and its buttons are found by their
// markup here, not by their role – a role locator would wait for them
// without end.
async function checkMenu(page: Page, menu: Locator, header: Locator, scheme: string) {
  const m = (await menu.boundingBox())!;
  const b = (await header.locator('button[aria-label^="Benachrichtigungen:"]').boundingBox())!;
  const viewport = page.viewportSize()!;
  if (viewport.width <= 600) {
    // A phone: the one sheet of menus and dialogs (#1354, components/
    // menu-sheet.tsx) – across the screen, on its bottom edge.
    await expect(menu).toHaveClass(/menu-sheet/);
    expect(Math.round(m.y + m.height), scheme).toBe(viewport.height);
    expect(Math.round(m.width), scheme).toBe(viewport.width);
  } else {
    // Below the bell, with a gap, and inside the screen.
    expect(m.y, scheme).toBeGreaterThanOrEqual(b.y + b.height + 2);
    expect(m.y - (b.y + b.height), scheme).toBeLessThanOrEqual(12);
    expect(m.x, scheme).toBeGreaterThanOrEqual(0);
    expect(m.x + m.width, scheme).toBeLessThanOrEqual(viewport.width + 0.5);
  }
  // Over none of the header's buttons.
  for (const button of await header.locator("button").all()) {
    if (!(await button.isVisible())) continue;
    const box = (await button.boundingBox())!;
    expect(overlaps(m, box), `${scheme}: the menu covers ${await button.getAttribute("aria-label")}`).toBe(false);
  }
  const look = await menu.evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--muted)";
    document.body.append(probe);
    const muted = getComputedStyle(probe).color;
    probe.remove();
    const menuStyle = getComputedStyle(el);
    const label = el.querySelector(".menu-label")!;
    const items = [...el.querySelectorAll('[role="menuitemradio"], [role="menuitem"]')];
    const textLeft = (node: Element) => node.getBoundingClientRect().left + parseFloat(getComputedStyle(node).paddingLeft);
    // Nothing paints over the menu: every point inside it (a grid, the
    // header's divider line included) belongs to the menu.
    const r = el.getBoundingClientRect();
    const covered: string[] = [];
    for (let fx = 0.1; fx < 1; fx += 0.2)
      for (let fy = 0.05; fy < 1; fy += 0.1) {
        const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
        if (!hit || !el.contains(hit)) covered.push(`${Math.round(fx * 100)}%/${Math.round(fy * 100)}%: ${hit?.className || hit?.tagName}`);
      }
    const checked = el.querySelector('[role="menuitemradio"][aria-checked="true"]');
    return {
      background: menuStyle.backgroundColor,
      zIndex: Number(getComputedStyle(el.parentElement!).zIndex),
      covered,
      labelLeft: textLeft(label),
      itemLefts: items.map(textLeft),
      labelSize: parseFloat(getComputedStyle(label).fontSize),
      itemSize: parseFloat(getComputedStyle(items[0]).fontSize),
      labelColor: getComputedStyle(label).color,
      muted,
      itemHeights: items.map((i) => i.getBoundingClientRect().height),
      coarse: matchMedia("(pointer: coarse)").matches,
      check: checked ? getComputedStyle(checked, "::after").content : "",
    };
  });
  // Opaque, in a layer above the page.
  expect(look.background, scheme).toMatch(/^rgb\(/);
  expect(look.zIndex, scheme).toBeGreaterThanOrEqual(60);
  expect(look.covered, scheme).toEqual([]);
  // The heading: aligned with the items' text, small and muted.
  for (const left of look.itemLefts) expect(Math.abs(left - look.labelLeft), scheme).toBeLessThanOrEqual(1);
  expect(look.labelSize, scheme).toBeLessThanOrEqual(look.itemSize);
  expect(look.labelColor, scheme).toBe(look.muted);
  // The chosen level's check.
  expect(look.check, scheme).toMatch(/^"✓"/);
  // Fingers: 44 px rows.
  if (look.coarse) for (const h of look.itemHeights) expect(h, scheme).toBeGreaterThanOrEqual(44);
}
