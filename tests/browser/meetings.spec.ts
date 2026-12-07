import { test, expect, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import { switchOn } from "./workspace-modules";

// Scheduled meetings (#953): the organiser plans a meeting on the meetings
// screen, creates its guest link and starts its call; a guest without an
// account opens the link, waits in the waiting room, is let in and joins
// the call (Chromium's fake microphone and camera). The guest's browser has
// no cookie at all.
test.use({
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
  permissions: ["microphone", "camera"],
});

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// The demo's workspace goes back to its features afterwards: the next specs
// of this worker share it (tests/browser/workspace-modules.ts).
let restore: (() => Promise<void>) | null = null;
test.afterEach(async () => {
  await restore?.();
  restore = null;
});

test("plan a meeting, create its guest link, admit a guest from the waiting room into the call", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "The same screens on phones.");
  const dataDir = process.env.FLOWPLAN_DATA_DIR || "";
  if (!dataDir.startsWith("/tmp/")) throw new Error("The meetings spec writes an account into the server's database: it needs a throwaway data directory under /tmp.");
  const errors: string[] = [];
  // The demo's workspace, owned by an account of its own (the demo itself
  // may not create guest links).
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, uid, "Meeting Orga", `${uid}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(boot.workspace.id, uid, "owner");
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600000);
  db.close();
  const orgContext = await browser.newContext({
    viewport: page.viewportSize(),
    permissions: ["microphone", "camera"],
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
  });
  await orgContext.addCookies([{ name: "flowplan_session", value: token, url: origin }]);
  const org: Page = await orgContext.newPage();
  // Meetings, calls and guest links are off until the owners switch them on.
  restore = await switchOn(page.request, boot.workspace.id, ["scheduling", "calls", "guestlinks"], org.request);
  const guestContext = await browser.newContext({ viewport: page.viewportSize(), permissions: ["microphone", "camera"] });
  const guest = await guestContext.newPage();
  for (const p of [org, guest]) p.on("pageerror", (e) => errors.push(e.message));

  try {
    const title = `Planung ${randomUUID().slice(0, 6)}`;
    await org.goto(`${origin}/`);
    // "Meetings" in the sidebar, while the feature is on.
    await org.getByRole("complementary").getByRole("button", { name: "Meetings", exact: true }).click({ timeout: 30_000 });
    // The page's header (d69cb74c): "Meetings"; "Meeting planen" there once
    // meetings exist, in the empty state before – the list (a navigation)
    // only with meetings.
    await expect(org.getByRole("heading", { level: 1, name: "Meetings" })).toBeVisible({ timeout: 30_000 });
    await org.getByRole("button", { name: "Meeting planen", exact: true }).click();
    const dialog = org.getByRole("dialog", { name: "Meeting planen" });
    await dialog.getByLabel("Titel").fill(title);
    await dialog.getByRole("button", { name: "Einladen" }).click();
    await expect(org.getByRole("heading", { level: 1, name: title })).toBeVisible({ timeout: 15_000 });

    // The guest link, then the call.
    await org.getByRole("button", { name: "Gastlink erstellen" }).click();
    const link = org.locator(".meeting-link");
    await expect(link).toContainText("/meet/", { timeout: 15_000 });
    const url = (await link.textContent())!.trim();
    await org.getByRole("button", { name: "Beitreten" }).click();
    const panel = org.locator(".side-panel-call");
    await expect(panel.locator(".call-tile")).toHaveCount(1, { timeout: 15_000 });

    // The guest: no account, no cookie – the waiting room first.
    await guest.goto(url.replace(/^https?:\/\/[^/]+/, origin));
    await expect(guest.getByRole("heading", { level: 1, name: title })).toBeVisible({ timeout: 30_000 });
    await guest.getByLabel("Dein Name").fill("Gina Gast");
    await guest.getByRole("button", { name: "In den Warteraum" }).click();
    await expect(guest.getByText("Du bist im Warteraum.")).toBeVisible({ timeout: 15_000 });
    expect((await guestContext.cookies()).filter((c) => c.name !== "flowplan-lang")).toEqual([]);

    // The organiser lets her in; she joins the running call.
    const waiting = org.locator(".meeting-people li", { hasText: "Gina Gast" });
    await expect(waiting).toBeVisible({ timeout: 20_000 });
    await waiting.getByRole("button", { name: "Hereinlassen" }).click();
    await expect(panel.locator(".call-tile")).toHaveCount(2, { timeout: 30_000 });
    await expect(panel.locator(".call-tile", { hasText: "Gina Gast" })).toBeVisible();
    const guestPanel = guest.locator(".side-panel-call");
    await expect(guestPanel.locator(".call-tile")).toHaveCount(2, { timeout: 30_000 });
    expect(errors).toEqual([]);
  } finally {
    await orgContext.close();
    await guestContext.close();
  }
});
