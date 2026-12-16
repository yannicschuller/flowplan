import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { bootstrapId } from "../helpers/bootstrap-result";

// #1081: a direct message's row in the sidebar's Chat section shows the
// other person's avatar whole – a full circle inside its row – with the
// presence dot entirely visible on its bottom right edge, ringed in the
// sidebar's colour; a long name shortens itself with an ellipsis instead
// of pushing into the avatar. Light and dark, at the default and the
// narrowest sidebar width.
test("direct message row: whole avatar and presence dot, name shortened", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "The docked sidebar is a desktop layout.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const person = (name: string) => {
    const uid = randomUUID(),
      token = randomBytes(32).toString("hex");
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `dm-avatar:${uid}`, name, `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
    return { uid, token };
  };
  const me = person("Sina Kern");
  const longName = "Sebastian Karas-Wunderlich von Hohenstein-Ellerbrock";
  const other = person(longName);
  const context = await browser.newContext({ locale: "de-DE", storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] } });
  await context.addCookies([{ name: "flowplan_session", value: me.token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.goto(`${origin}/#home`);
    await expect(page.locator(".workspace-switch").first()).toBeAttached({ timeout: 60_000 });
    const boot = await (await page.request.get("/api/bootstrap")).json();
    const wid = bootstrapId(boot.workspace);
    db.prepare("INSERT INTO members VALUES(?,?,?)").run(wid, other.uid, "editor");
    const command = async <Input extends { action: string }>(data: Input) => {
      const res = await page.request.post("/api/command", { headers: { origin }, data });
      expect(res.ok()).toBe(true);
      return res.json();
    };
    await command({ action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });
    const { id: channelId } = z.looseObject({ id: z.string() }).parse(await command({ action: "chat.dm.open", workspaceId: wid, userIds: [other.uid] }));
    await command({ action: "chat.send", channelId, messageId: randomUUID(), text: "Hallo" });

    await page.reload();
    await page.getByRole("tab", { name: /^Chat/ }).click(); // the sidebar's Chat tab (#1082)
    const nav = page.locator("[data-chat-nav]");
    await expect(nav).toBeVisible({ timeout: 60_000 });
    const row = nav.getByRole("link", { name: new RegExp(`^${longName}`) });
    await expect(row).toBeVisible({ timeout: 30_000 });
    const avatar = row.locator(".chat-avatar-presence > .avatar");
    const dot = row.locator(".chat-avatar-presence > .chat-presence");
    await expect(avatar).toBeVisible();
    await expect(dot).toBeAttached();

    const check = async (where: string) => {
      // Away from the row, so its ring is the sidebar's, not the hover's.
      await page.mouse.move(800, 600);
      const rowBox = (await row.boundingBox())!;
      const avatarBox = (await avatar.boundingBox())!;
      const dotBox = (await dot.boundingBox())!;
      const titleBox = (await row.locator(".chat-nav-title").boundingBox())!;
      const eps = 0.5;
      // The avatar: a full circle (23 px) inside its row.
      expect(avatarBox.width, where).toBeGreaterThanOrEqual(22);
      expect(Math.abs(avatarBox.width - avatarBox.height), where).toBeLessThanOrEqual(eps);
      expect(avatarBox.x, where).toBeGreaterThanOrEqual(rowBox.x - eps);
      expect(avatarBox.y, where).toBeGreaterThanOrEqual(rowBox.y - eps);
      expect(avatarBox.x + avatarBox.width, where).toBeLessThanOrEqual(rowBox.x + rowBox.width + eps);
      expect(avatarBox.y + avatarBox.height, where).toBeLessThanOrEqual(rowBox.y + rowBox.height + eps);
      // The dot: its full size, inside the row, on the avatar's bottom right.
      expect(dotBox.width, where).toBeGreaterThanOrEqual(7);
      expect(dotBox.x + dotBox.width, where).toBeLessThanOrEqual(rowBox.x + rowBox.width + eps);
      expect(dotBox.y + dotBox.height, where).toBeLessThanOrEqual(rowBox.y + rowBox.height + eps);
      expect(dotBox.x + dotBox.width / 2, where).toBeGreaterThan(avatarBox.x + avatarBox.width / 2);
      expect(dotBox.y + dotBox.height / 2, where).toBeGreaterThan(avatarBox.y + avatarBox.height / 2);
      // The name starts after the dot and shortens itself.
      expect(titleBox.x, where).toBeGreaterThanOrEqual(dotBox.x + dotBox.width);
      expect(titleBox.x + titleBox.width, where).toBeLessThanOrEqual(rowBox.x + rowBox.width + eps);
      // Bounding boxes ignore clipping: no ancestor between the dot (or the
      // avatar) and the sidebar cuts any part of them off, and the dot's
      // centre is the dot.
      const visible = await dot.evaluate((el) => {
        const sidebar = el.closest(".sidebar")!;
        const avatarEl = el.parentElement!.querySelector(".avatar")!;
        const clipped = (target: Element) => {
          const r = target.getBoundingClientRect();
          for (let a = target.parentElement; a && a !== sidebar.parentElement; a = a.parentElement) {
            const s = getComputedStyle(a);
            if (s.overflowX === "visible" && s.overflowY === "visible") continue;
            const c = a.getBoundingClientRect();
            if (r.left < c.left - 0.5 || r.right > c.right + 0.5 || r.top < c.top - 0.5 || r.bottom > c.bottom + 0.5) return a.className || a.tagName;
          }
          return null;
        };
        const d = el.getBoundingClientRect();
        const hit = document.elementFromPoint(d.left + d.width / 2, d.top + d.height / 2);
        return { dot: clipped(el), avatar: clipped(avatarEl), hit: hit === el, ring: getComputedStyle(el).boxShadow, sidebar: getComputedStyle(sidebar).backgroundColor };
      });
      expect(visible.dot, where).toBeNull();
      expect(visible.avatar, where).toBeNull();
      expect(visible.hit, where).toBe(true);
      // The ring in the sidebar's colour.
      expect(visible.ring, where).toContain(visible.sidebar);
      const shortened = await row.locator(".chat-nav-title").evaluate((el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === "ellipsis");
      expect(shortened, where).toBe(true);
    };

    const narrowest = async (p: Page) => {
      const handle = p.getByRole("separator", { name: "Breite der Seitenleiste" });
      await handle.focus();
      for (let i = 0; i < 8; i++) await handle.press("Shift+ArrowLeft");
    };
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
      await check(`${scheme}, default width`);
    }
    await narrowest(page);
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
      await check(`${scheme}, narrowest width`);
    }
    // Back to the default width for the other tests of this browser state.
    await page.getByRole("separator", { name: "Breite der Seitenleiste" }).press("Home");
    await page.emulateMedia({ colorScheme: "light" });
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    db.close();
  }
});
