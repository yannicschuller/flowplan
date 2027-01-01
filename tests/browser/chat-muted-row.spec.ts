import { test, expect, type Locator } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// #2099: a conversation muted for an hour or until tomorrow shows no number
// in its row and does not count in the Chat tab, like one muted for good
// (and like the apps and the notifications). In place of the number both
// have a small crossed-out bell. When the time is over, the number is back
// without a reload. The overview (#chat) on desktop and phone, and the
// sidebar on the desktop.
test("chat: muted for a while shows a bell instead of the number, until the time is over", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(180_000);
  const phone = info.project.name !== "desktop";
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const person = (name: string) => {
    const uid = randomUUID(),
      token = randomBytes(32).toString("hex");
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `chat-muted-row:${uid}`, name, `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
    return { uid, token };
  };
  const open = async (who: { token: string }) => {
    const context = await browser.newContext({
      locale: "de-DE",
      ...(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 860 } }),
      storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
    });
    await context.addCookies([{ name: "flowplan_session", value: who.token, url: origin, httpOnly: true, sameSite: "Lax" }]);
    return context;
  };
  const me = person("Mia Ruhig");
  const ben = person("Ben Laut");
  const context = await open(me);
  const other = await open(ben);
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${origin}/#home`);
    await expect(page.locator(".workspace-switch").first()).toBeAttached({ timeout: 60_000 });
    const boot = await (await page.request.get("/api/bootstrap")).json();
    const wid = boot.workspace.id as string;
    db.prepare("INSERT INTO members VALUES(?,?,?)").run(wid, ben.uid, "editor");
    const command = async (request: typeof page.request, data: Record<string, unknown>) => {
      const answer = await request.post("/api/command", { headers: { origin }, data });
      expect(answer.ok(), await answer.text()).toBe(true);
      return await answer.json();
    };
    await command(page.request, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });
    const space = (boot.spaces as { id: string; deleted_at?: string | null; private?: number }[]).find((s) => !s.deleted_at && !s.private)!;
    const direct = (await command(page.request, { action: "chat.dm.open", workspaceId: wid, userIds: [ben.uid] })).id as string;
    const quiet = (await command(page.request, { action: "chat.channel.create", spaceId: space.id, name: "leise" })).id as string;
    const plain = (await command(page.request, { action: "chat.channel.create", spaceId: space.id, name: "offen" })).id as string;
    for (const text of ["Hallo", "Bist du da?"]) await command(other.request, { action: "chat.send", channelId: direct, messageId: randomUUID(), text });
    await command(page.request, { action: "chat.notify", channelId: quiet, level: "muted" });
    await command(page.request, { action: "chat.notify", channelId: direct, mutedUntil: Date.now() + 3_600_000 });

    // The page's own clock: an hour goes by in it without waiting.
    await page.clock.install();
    await page.goto("about:blank");
    await page.goto(`${origin}/#chat`);
    const overview = page.locator(".chat-overview");
    await expect(overview).toBeVisible({ timeout: 60_000 });
    const nav = page.locator("[data-chat-nav]");
    const tab = page.locator("aside.sidebar").getByRole("tab", { name: /^Chat/ });
    if (!phone) await tab.click();
    const places: { rows: Locator; row: (id: string) => Locator }[] = [{ rows: overview, row: (id) => overview.locator(`a[href="#chat/${id}"]`) }];
    if (!phone) places.push({ rows: nav, row: (id) => nav.locator(`[data-chat-conversation="${id}"]`) });

    const numbers = ".notification-count, .chat-nav-count, .chat-nav-dot";
    for (const { row } of places) {
      // For a while and for good look the same: the bell, no number.
      for (const [id, name] of [[direct, "Ben Laut"], [quiet, "leise"]] as const) {
        await expect(row(id)).toBeVisible({ timeout: 30_000 });
        // Said once: the bell adds nothing to the row's name.
        await expect(row(id)).toHaveAccessibleName(new RegExp(`^${name}\\s?, Stumm(?!.*Stumm)`));
        await expect(row(id).locator(".chat-muted-mark")).toBeVisible();
        await expect(row(id).locator(numbers)).toHaveCount(0);
      }
      await expect(row(plain).locator(".chat-muted-mark")).toHaveCount(0);
      // At the row's end, and the row is as high as the others.
      const muted = (await row(quiet).boundingBox())!,
        open = (await row(plain).boundingBox())!,
        bell = (await row(quiet).locator(".chat-muted-mark").boundingBox())!;
      expect(Math.abs(muted.height - open.height)).toBeLessThanOrEqual(0.5);
      expect(muted.x + muted.width - (bell.x + bell.width)).toBeLessThanOrEqual(14);
    }
    if (!phone) {
      await page.locator("aside.sidebar").getByRole("tab", { name: /^Seiten/ }).click();
      await expect(nav).toHaveCount(0);
      await expect(tab.locator("[data-sidebar-tab-badge]")).toHaveCount(0);
    }

    // The hour is over: the number is back, nothing was loaded anew.
    await page.clock.fastForward(3_660_000);
    await expect(places[0].row(direct).locator(".notification-count")).toHaveText("2");
    await expect(places[0].row(direct).locator(".chat-muted-mark")).toHaveCount(0);
    await expect(places[0].row(quiet).locator(".chat-muted-mark")).toBeVisible();
    if (!phone) {
      await expect(tab.locator("[data-sidebar-tab-badge]")).toContainText("2");
      await tab.click();
      await expect(places[1].row(direct)).toHaveAccessibleName("Ben Laut, 2 ungelesen");
      await expect(places[1].row(quiet).locator(".chat-muted-mark")).toBeVisible();
    }
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    await other.close();
    db.close();
  }
});
