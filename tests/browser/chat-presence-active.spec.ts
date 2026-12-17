import { z } from "zod";
import { test, expect } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";
import { CHAT_TAB_ID, sidebarLayoutSchema } from "../../modules/shared/sidebar-layout";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// #1103: someone writing in a document is "online" in the chat, not
// "away" – any use of a workspace tab says so (modules/chat/ui/activity-report.ts),
// whichever sidebar tab shows. Before, only the chat's own views said it,
// and with the sidebar's tabs (#1082) the chat's list is not even mounted
// while the Pages tab shows. Bea works in a document on the Pages tab; her
// reports are held back first (so she is "away" with her tab open), then a
// minute later (the page's clock) she types: Anna sees her "online".
// The chat is a section of the Home tab by default; Bea keeps hers in a
// Chat tab of its own, so Home shows without the chat's list.
test("writing in a document on the Home tab counts as active in the chat", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "The sidebar's tabs are a desktop layout; the reporter is the same on phones.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const person = (name: string) => {
    const uid = randomUUID(),
      token = randomBytes(32).toString("hex");
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `presence-active:${uid}`, name, `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
    return { uid, token };
  };
  const anna = person("Anna Aktiv");
  const bea = person("Bea Schreibt");
  const open = async (who: { token: string }) => {
    const context = await browser.newContext({ locale: "de-DE", storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] } });
    await context.addCookies([{ name: "flowplan_session", value: who.token, url: origin, httpOnly: true, sameSite: "Lax" }]);
    return context;
  };
  const annaContext = await open(anna);
  const beaContext = await open(bea);
  const errors: string[] = [];
  try {
    const annaPage = await annaContext.newPage();
    annaPage.on("pageerror", (e) => errors.push(e.message));
    await annaPage.goto(`${origin}/#home`);
    await expect(annaPage.locator(".workspace-switch").first()).toBeAttached({ timeout: 60_000 });
    const boot = await (await annaPage.request.get("/api/bootstrap")).json();
    const wid = z.string().parse(boot.workspace.id);
    // Bea: a member of Anna's workspace only (it is the one she opens).
    db.prepare("INSERT INTO members VALUES(?,?,?)").run(wid, bea.uid, "editor");
    const command = async (request: typeof annaPage.request, data: Record<string, JsonValue | undefined>) => {
      const res = await request.post("/api/command", { headers: { origin }, data });
      expect(res.ok(), await res.text()).toBe(true);
      return res.json();
    };
    await command(annaPage.request, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });
    await command(annaPage.request, { action: "profile.sidebarTabs", sidebarTabs: true });
    await command(annaPage.request, { action: "chat.dm.open", workspaceId: wid, userIds: [bea.uid] });
    const beaState = async () => {
      const res = await annaPage.request.get(`/api/chat/presence?workspace=${wid}`);
      expect(res.ok()).toBe(true);
      return z.looseObject({ people: z.record(z.string(), z.looseObject({ state: z.string() })) }).parse(await res.json()).people[bea.uid]?.state ?? "offline";
    };

    // Bea opens a document; the sidebar shows its Home tab.
    const beaPage = await beaContext.newPage();
    beaPage.on("pageerror", (e) => errors.push(e.message));
    await command(beaPage.request, { action: "profile.sidebarTabs", sidebarTabs: true });
    const base = z.object({ sidebarLayout: sidebarLayoutSchema }).parse(await command(beaPage.request, { action: "profile.sidebarLayoutState" })).sidebarLayout;
    const chatTab = { id: CHAT_TAB_ID, kind: "chat", shortcuts: [], sections: [{ id: "sec-chat", kind: "chat" }] };
    const withoutChat = base.tabs.map((tab) => ({ ...tab, sections: tab.sections.filter((section) => section.kind !== "chat") }));
    await command(beaPage.request, { action: "profile.sidebarLayout", sidebarLayout: { ...base, tabs: [...withoutChat, chatTab] }, base });
    const doc = z.looseObject({ id: z.string() }).parse(await command(beaPage.request, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Entwurf", kind: "document" }));
    await beaPage.clock.install();
    let hold = true;
    const reports: string[] = [];
    const firstReport = Promise.withResolvers<void>();
    await beaPage.route("**/api/chat/presence?*", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      reports.push(route.request().url());
      firstReport.resolve();
      if (hold) return route.abort();
      return route.continue();
    });
    await beaPage.goto(`${origin}/#page=${doc.id}`);
    const editor = beaPage.locator(".page-content .ProseMirror").first();
    await expect(editor).toBeVisible({ timeout: 60_000 });
    const tabs = beaPage.locator("aside.sidebar").getByRole("tablist", { name: "Seitenleiste" });
    await expect(tabs.getByRole("tab", { name: /^Start/ })).toHaveAttribute("aria-selected", "true");
    // The chat's list is not mounted: nothing of the chat asks for presence.
    await expect(beaPage.locator("[data-chat-nav]")).toHaveCount(0);
    // Opening the workspace is use: reported once – held back here.
    await firstReport.promise;
    expect(reports).toHaveLength(1);
    expect(reports[0]).toContain(`workspace=${wid}`);
    // Her tab is open (the live stream), but not "in use": away.
    await expect.poll(beaState, { timeout: 30_000 }).toBe("away");

    // A minute later she writes: reported at once, without the chat.
    hold = false;
    await beaPage.clock.fastForward(61_000);
    const sent = beaPage.waitForRequest((r) => r.method() === "POST" && r.url().includes("/api/chat/presence?"));
    await editor.click();
    await beaPage.keyboard.type("Hallo");
    const request = await sent;
    expect((await request.response())?.status()).toBe(204);
    await expect(editor).toContainText("Hallo");
    await expect.poll(beaState, { timeout: 30_000 }).toBe("online");
    // Typing on: no further report within the minute.
    await beaPage.keyboard.type(" Welt");
    await beaPage.waitForTimeout(500);
    expect(reports.length).toBe(2);
    await expect(beaPage.locator("[data-chat-nav]")).toHaveCount(0);

    // Anna's direct message with Bea shows her online.
    // Anna's chat: the Home tab's section.
    await annaPage.reload();
    const row = annaPage.locator("[data-chat-nav]").getByRole("link", { name: /^Bea Schreibt/ });
    await expect(row).toBeVisible({ timeout: 60_000 });
    await expect(row.locator(".chat-presence")).toHaveAttribute("aria-label", /^Online/, { timeout: 30_000 });
    expect(errors).toEqual([]);
  } finally {
    await annaContext.close();
    await beaContext.close();
    db.close();
  }
});
