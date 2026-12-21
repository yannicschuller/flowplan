import { z } from "zod";
import { test, expect, type Browser, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import { switchOn } from "./workspace-modules";

// The scheduling grid in "Meeting bearbeiten" (modules/scheduling/ui/
// scheduling-grid.tsx): the meeting overlaps someone's busy time and its
// frame is red with the names; the arrow keys move it to a free time;
// dragging moves it; "Nächste freie Zeit" jumps past the next busy time;
// the start follows into the dialog's fields. Fixed days years ahead –
// never today's date.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const zone = "Europe/Berlin";
// A Tuesday.
const day = "2030-03-12";

let restore: (() => Promise<void>) | null = null;
test.afterEach(async () => {
  await restore?.();
  restore = null;
});

async function accounts(page: Page, browser: Browser) {
  const dataDir = process.env.FLOWPLAN_DATA_DIR || "";
  if (!dataDir.startsWith("/tmp/")) throw new Error("This spec writes accounts into the server's database: it needs a throwaway data directory under /tmp.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    ben = randomUUID(),
    token = randomBytes(32).toString("hex");
  const suffix = uid.slice(0, 4);
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, uid, `Mara ${suffix}`, `${uid}@test.invalid`, Date.now());
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(ben, ben, `Ben ${suffix}`, `${ben}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(boot.workspace.id, uid, "owner");
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(boot.workspace.id, ben, "editor");
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600000);
  db.close();
  const context = await browser.newContext({
    viewport: page.viewportSize(),
    isMobile: test.info().project.name === "mobile",
    hasTouch: test.info().project.name === "mobile",
    locale: "de-DE",
    timezoneId: zone,
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }, { name: "flowplan-app-promo", value: "1" }] }] },
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin }]);
  const org = await context.newPage();
  restore = await switchOn(page.request, boot.workspace.id, ["scheduling", "calls"], org.request);
  const plan = async (title: string, start: string, duration: number) => {
    const r = await org.request.post("/api/command", {
      data: { action: "scheduling.create", workspaceId: boot.workspace.id, title, start: `${day}T${start}`, duration, timeZone: zone, agenda: "", members: [ben] },
      headers: { origin },
    });
    expect(r.ok(), await r.text()).toBe(true);
    return z.object({ id: z.string() }).parse(await r.json()).id;
  };
  return { org, context, plan, names: { mara: `Mara ${suffix}`, ben: `Ben ${suffix}` } };
}

test("the grid: overlaps turn red, keys and dragging move the meeting, next free time", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "Dragging with the mouse; the phone's layout is in the gallery.");
  const { org, context, plan, names } = await accounts(page, browser);
  try {
    // Ben (and the organiser) are busy 10:00–11:00 and 12:30–13:30.
    await plan("Busy A", "10:00", 60);
    await plan("Busy B", "12:30", 60);
    const id = await plan("Zu planen", "10:30", 30);
    await org.goto(`${origin}/#meeting/${id}`);
    await org.getByRole("button", { name: "Bearbeiten" }).click({ timeout: 30_000 });
    const dialog = org.getByRole("dialog", { name: "Meeting bearbeiten" });
    await dialog.getByRole("button", { name: "Zeit finden" }).click();
    const grid = dialog.getByRole("grid");
    await expect(grid).toBeVisible();
    await expect(grid.getByRole("gridcell", { name: `${names.ben}: belegt 10:00–11:00, 12:30–13:30` })).toBeVisible();
    const frame = dialog.getByRole("slider", { name: "Meetingzeit" });
    // 10:30–11:00 overlaps: red, with the names.
    await expect(frame).toHaveClass(/clash/);
    await expect(dialog.locator(".sg-status")).toContainText(names.ben);
    // Two steps right: 11:00–11:30, free.
    await frame.focus();
    await org.keyboard.press("ArrowRight");
    await org.keyboard.press("ArrowRight");
    await expect(frame).toHaveAttribute("aria-valuetext", "11:00–11:30");
    await expect(frame).not.toHaveClass(/clash/);
    await expect(dialog.locator(".sg-status")).toHaveText("Alle sind frei.");
    // Shift + right: longer.
    await org.keyboard.press("Shift+ArrowRight");
    await expect(frame).toHaveAttribute("aria-valuetext", "11:00–11:45");
    await org.keyboard.press("Shift+ArrowLeft");
    // Dragged an hour to the right: 12:00–12:30.
    const hour = (await dialog.locator(".sg-hour").first().boundingBox())!.width;
    const box = (await frame.boundingBox())!;
    await org.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await org.mouse.down();
    await org.mouse.move(box.x + box.width / 2 + hour / 2, box.y + box.height / 2, { steps: 4 });
    await org.mouse.move(box.x + box.width / 2 + hour, box.y + box.height / 2, { steps: 4 });
    await org.mouse.up();
    await expect(frame).toHaveAttribute("aria-valuetext", "12:00–12:30");
    // The next free time after 12:00 is after the busy 12:30–13:30.
    await dialog.getByRole("button", { name: "Nächste freie Zeit" }).click();
    await expect(frame).toHaveAttribute("aria-valuetext", "13:30–14:00");
    // The dialog's fields follow.
    await expect(dialog.getByLabel("Beginn", { exact: true })).toHaveValue("13:30");
    // And the other way round: a start typed in moves the frame.
    await dialog.getByLabel("Beginn", { exact: true }).fill("10:15");
    await expect(frame).toHaveAttribute("aria-valuetext", /^10:15–10:45, belegt: Mara \S+, Ben \S+$/);
    await expect(frame).toHaveClass(/clash/);
  } finally {
    await context.close();
  }
});
