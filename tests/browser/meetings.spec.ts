import { test, expect, type Browser, type Locator, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import { switchOn } from "./workspace-modules";

// Scheduled meetings (#953): the organiser plans a meeting on the meetings
// screen, creates its guest link and joins its call through the device
// check (with the microphone on); a guest without an account opens the
// link, checks camera and microphone on the guest page, waits in the
// waiting room – the organiser sees the coloured banner in the meeting and
// in the call, and a notice – is let in from the banner and joins the call
// with the camera on (Chromium's fake microphone and camera). The guest's
// browser has no cookie at all. And the rebuilt meeting view on desktop
// and phone: nothing wider than the screen, the guest link in one line.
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

// The demo's workspace, owned by an account of its own (the demo itself
// may not create guest links), signed in in a context of its own.
async function organiser(page: Page, browser: Browser) {
  const dataDir = process.env.FLOWPLAN_DATA_DIR || "";
  if (!dataDir.startsWith("/tmp/")) throw new Error("The meetings spec writes an account into the server's database: it needs a throwaway data directory under /tmp.");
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
  return { org, orgContext, boot, uid };
}

test("plan a meeting, check the devices, admit a waiting guest from the banner into the call", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "The same screens on phones.");
  const errors: string[] = [];
  const { org, orgContext } = await organiser(page, browser);
  const guestContext = await browser.newContext({ viewport: page.viewportSize(), permissions: ["microphone", "camera"] });
  const guest = await guestContext.newPage();
  for (const p of [org, guest]) p.on("pageerror", (e) => errors.push(e.message));

  try {
    const title = `Planung ${randomUUID().slice(0, 6)}`;
    await org.goto(`${origin}/`);
    // "Meetings" in the sidebar, while the feature is on.
    await org.getByRole("complementary").getByRole("button", { name: "Meetings", exact: true }).click({ timeout: 30_000 });
    await expect(org.getByRole("heading", { level: 1, name: "Meetings" })).toBeVisible({ timeout: 30_000 });
    await org.getByRole("button", { name: "Meeting planen", exact: true }).click();
    const dialog = org.getByRole("dialog", { name: "Meeting planen" });
    await dialog.getByLabel("Titel").fill(title);
    // The quick path of the steps (meeting-wizard.spec.ts): the next half hour.
    await dialog.getByRole("button", { name: "Planen", exact: true }).click();
    await expect(org.getByRole("heading", { level: 1, name: title })).toBeVisible({ timeout: 15_000 });

    // The guest link: one read-only field with "Kopieren"; more in ⋯.
    await org.getByRole("button", { name: "Gastlink erstellen" }).click();
    const field = org.locator(".mv-link-field");
    await expect(field).toHaveValue(/\/meet\//, { timeout: 15_000 });
    const url = await field.inputValue();
    await org.getByRole("button", { name: "Mehr zum Gastlink" }).click();
    await expect(org.getByRole("menu", { name: "Gastlink" }).getByRole("menuitem", { name: "Link aufheben" })).toBeVisible();
    await org.keyboard.press("Escape");

    // Joining: the device check first – with the microphone on.
    await org.locator(".mv-top").getByRole("button", { name: "Beitreten" }).click();
    const panel = org.locator(".side-panel-call");
    await expect(panel.getByRole("region", { name: "Gerätetest" })).toBeVisible({ timeout: 15_000 });
    await expect(panel.getByRole("meter", { name: "Pegel des Mikrofons" })).toBeVisible();
    await panel.getByRole("button", { name: "Stumm" }).click();
    await expect(panel.getByRole("button", { name: "Mit Mikrofon" })).toHaveAttribute("data-on", "true");
    await panel.getByRole("button", { name: "Beitreten", exact: true }).click();
    await expect(panel.locator(".call-tile")).toHaveCount(1, { timeout: 15_000 });
    await expect(panel.getByRole("button", { name: "Stummschalten", exact: true })).toBeVisible({ timeout: 15_000 });

    // The guest: no account, no cookie – the start page with the device
    // check, then the waiting room.
    await guest.goto(url.replace(/^https?:\/\/[^/]+/, origin));
    await expect(guest.getByRole("heading", { level: 1, name: title })).toBeVisible({ timeout: 30_000 });
    await expect(guest.getByText("Organisiert von Meeting Orga")).toBeVisible();
    await guest.getByLabel("Dein Name").fill("Gina Gast");
    await guest.getByRole("button", { name: "Ohne Kamera" }).click();
    await expect(guest.locator(".dc-video")).toBeVisible({ timeout: 15_000 });
    await guest.getByRole("button", { name: "In den Warteraum" }).click();
    await expect(guest.getByText("Du bist im Warteraum.")).toBeVisible({ timeout: 15_000 });
    await expect(guest.getByRole("heading", { name: "Du bist im Warteraum." })).toBeFocused();
    await expect(guest.getByText("Du bist als Nächstes dran.")).toBeVisible({ timeout: 15_000 });
    expect((await guestContext.cookies()).filter((c) => c.name !== "flowplan-lang")).toEqual([]);

    // The organiser: the banner in the meeting and in the call, a notice.
    const meetingBanner = org.locator(".mv .waiting-banner");
    const callBanner = panel.locator(".waiting-banner");
    await expect(meetingBanner).toContainText("1 wartet im Warteraum", { timeout: 20_000 });
    await expect(callBanner).toContainText("Gina Gast", { timeout: 20_000 });
    await expect(org.getByText("Gina Gast wartet im Warteraum.")).toBeVisible({ timeout: 20_000 });
    await callBanner.getByRole("button", { name: "Hereinlassen" }).click();
    await expect(callBanner).toHaveCount(0, { timeout: 15_000 });
    await expect(panel.locator(".call-tile")).toHaveCount(2, { timeout: 30_000 });
    await expect(panel.locator(".call-tile", { hasText: "Gina Gast" })).toBeVisible();
    // She joined with her camera on, as chosen on her page.
    await expect(panel.locator(".call-tile.has-video", { hasText: "Gina Gast" })).toBeVisible({ timeout: 30_000 });
    const guestPanel = guest.locator(".side-panel-call");
    await expect(guestPanel.locator(".call-tile")).toHaveCount(2, { timeout: 30_000 });
    // Taking her out asks, naming her and what is still possible.
    await panel.getByRole("tab", { name: /^Personen/ }).click();
    await panel.getByRole("button", { name: "Gina Gast entfernen" }).click();
    const ask = org.getByRole("alertdialog", { name: /^Gina Gast entfernen\?/ });
    await ask.getByRole("button", { name: "Abbrechen" }).click();
    await expect(ask).toHaveCount(0);
    await expect(guestPanel.locator(".call-tile")).toHaveCount(2);
    expect(errors).toEqual([]);
  } finally {
    await orgContext.close();
    await guestContext.close();
  }
});

test("the meeting view fits the screen on desktop and phone", async ({ page, browser }) => {
  const errors: string[] = [];
  const { org, orgContext, boot } = await organiser(page, browser);
  org.on("pageerror", (e) => errors.push(e.message));
  try {
    const zone = "Europe/Berlin";
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + 86_400_000));
    const r = await org.request.post("/api/command", {
      data: { action: "scheduling.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Ein recht langer Titel für ein Meeting mit vielen Menschen", start: `${day}T10:00`, duration: 45, timeZone: zone, agenda: "Erstens\nZweitens", guestLink: true },
      headers: { origin },
    });
    expect(r.ok(), await r.text()).toBe(true);
    const { id } = await r.json();
    await org.goto(`${origin}/#meeting/${id}`);
    await expect(org.locator(".mv-top h1")).toBeVisible({ timeout: 30_000 });
    await expect(org.locator(".mv-link-field")).toHaveValue(/\/meet\//, { timeout: 15_000 });
    await expect(org.locator(".mv-footer").getByRole("button", { name: "Bearbeiten" })).toBeVisible();
    await expect(org.locator(".mv-footer").getByRole("button", { name: "Meeting absagen" })).toBeVisible();
    await expect(org.getByRole("group", { name: "Teilnehmende" })).toContainText("Meeting Orga");
    // Nothing sticks out on the right: the page does not scroll sideways,
    // every button lies inside the screen.
    const width = org.viewportSize()!.width;
    expect(await org.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    for (const box of await org.locator(".mv button").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().right)))
      expect(box).toBeLessThanOrEqual(width + 1);
    // The guest link stays one line, however long.
    const field = await org.locator(".mv-link-field").boundingBox();
    expect(field!.height).toBeLessThan(60);
    // Phones: one way back, the top bar's arrow – to all meetings, although
    // the link opened this one without a list before it.
    const back = org.getByRole("button", { name: "Zurück zur Liste", exact: true });
    await expect(org.getByRole("link", { name: "Alle Meetings" })).toHaveCount(0);
    if (width < 768) {
      await expect(back).toHaveCount(1);
      await back.click();
      await expect(org.getByRole("heading", { level: 1, name: "Meetings" })).toBeVisible();
      expect(await org.evaluate(() => location.hash)).toBe("#meetings");
    } else await expect(back).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await orgContext.close();
  }
});

test("editing a meeting: a failed refresh keeps the dialog, closing asks, a repeat that ends too early says so", async ({ page, browser }) => {
  const { org, orgContext, boot } = await organiser(page, browser);
  try {
    const title = `Umplanung ${randomUUID().slice(0, 6)}`;
    const r = await org.request.post("/api/command", {
      data: { action: "scheduling.create", workspaceId: boot.workspace.id, spaceId: null, title, start: "2035-03-06T10:00", duration: 45, timeZone: "Europe/Berlin" },
      headers: { origin },
    });
    expect(r.ok(), await r.text()).toBe(true);
    const { id } = await r.json();
    // The first load fails: it says so and offers another try.
    const detail = (url: URL) => url.pathname === "/api/scheduling/meeting";
    let status = 500;
    await org.route(detail, (route) => (status ? route.fulfill({ status, json: { error: "Nein" } }) : route.fallback()));
    await org.goto(`${origin}/#meeting/${id}`);
    const again = org.locator(".meeting-detail").getByRole("button", { name: "Erneut versuchen" });
    await expect(again).toBeVisible({ timeout: 30_000 });
    status = 0;
    await again.click();
    await expect(org.getByRole("heading", { level: 1, name: title })).toBeVisible();

    const edit = org.locator(".mv-footer").getByRole("button", { name: "Bearbeiten" });
    const dialog = org.getByRole("dialog", { name: "Meeting bearbeiten" });
    await edit.click();
    // Nothing changed: Escape closes.
    await expect(dialog.getByLabel("Titel")).toHaveValue(title);
    // The row of date and times ends where the fields below it end.
    if (org.viewportSize()!.width > 600) {
      const right = async (field: Locator) => field.boundingBox().then((b) => b!.x + b!.width);
      // Measured one after the other: again while the dialog still opens.
      await expect.poll(async () => Math.abs((await right(dialog.getByLabel("Ende", { exact: true }))) - (await right(dialog.getByLabel("Titel"))))).toBeLessThanOrEqual(1);
    }
    await org.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await edit.click();
    await dialog.getByLabel("Titel").fill("Neuer Titel");
    status = 500;
    const refused = org.waitForResponse((x) => detail(new URL(x.url())) && x.status() === 500);
    await org.evaluate(() => window.dispatchEvent(new CustomEvent("flowplan:calls-changed", { detail: null })));
    await refused;
    status = 0;
    const answered = org.waitForResponse((x) => detail(new URL(x.url())) && x.ok());
    await org.evaluate(() => window.dispatchEvent(new CustomEvent("flowplan:calls-changed", { detail: null })));
    await answered;
    await expect(dialog.getByLabel("Titel")).toHaveValue("Neuer Titel");

    // The wizard's check of the repeat counts here too.
    await dialog.getByLabel("Wiederholen", { exact: true }).selectOption("weekly");
    await dialog.getByLabel("Bis (Datum)").fill("2035-02-01");
    await dialog.getByRole("button", { name: "Speichern" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Das Ende der Wiederholung liegt vor dem ersten Termin.");

    const question = org.getByRole("alertdialog", { name: /^Verwerfen\?/ });
    await dialog.getByLabel("Titel").press("Escape");
    await question.getByRole("button", { name: "Weiter bearbeiten" }).click();
    await expect(dialog.getByLabel("Titel")).toHaveValue("Neuer Titel");
    await dialog.getByLabel("Titel").press("Escape");
    await question.getByRole("button", { name: "Verwerfen" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(org.getByRole("heading", { level: 1, name: title })).toBeVisible();
  } finally {
    await orgContext.close();
  }
});

// Joined by a link (the desktop app's notification: "?join=1"), the call has
// the name of now, also after renaming oneself without a reload.
test("joining by a link after renaming oneself uses the new name", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "The same handler on phones.");
  const { org, orgContext, boot, uid } = await organiser(page, browser);
  try {
    // An account with e-mail and password: its name is changed in Flowplan.
    const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
    db.exec("PRAGMA busy_timeout=5000;");
    db.prepare("INSERT INTO local_accounts(user_id,email,password_hash,is_admin,email_verified,verify_required,created_at) VALUES(?,?,'x',0,1,0,?)").run(uid, `${uid}@test.invalid`, Date.now());
    db.close();
    const r = await org.request.post("/api/command", {
      data: { action: "scheduling.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Umbenannt ${randomUUID().slice(0, 6)}`, start: "2031-03-10T10:00", duration: 30, timeZone: "Europe/Berlin" },
      headers: { origin },
    });
    expect(r.ok(), await r.text()).toBe(true);
    const { id } = await r.json();

    await org.goto(`${origin}/#settings/account`);
    const profile = org.locator("#profile");
    const name = profile.getByLabel("Anzeigename");
    await expect(name).toHaveValue("Meeting Orga", { timeout: 30_000 });
    await name.fill("Zoe Quint");
    await name.press("Enter");
    await expect(profile.locator(".account-identity-text strong")).toHaveText("Zoe Quint", { timeout: 15_000 });

    await org.evaluate((meeting) => (location.hash = `meeting/${meeting}?join=1`), id);
    const check = org.locator(".side-panel-call").getByRole("region", { name: "Gerätetest" });
    await expect(check.locator(".dc-initials")).toHaveText("ZQ", { timeout: 15_000 });
  } finally {
    await orgContext.close();
  }
});
