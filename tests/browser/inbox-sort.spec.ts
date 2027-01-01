import { test, expect, type Browser } from "@playwright/test";
import { keepInstanceAi } from "./instance-ai";
import { DatabaseSync } from "node:sqlite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { join } from "node:path";

keepInstanceAi();

// "Eingang sortieren" (#940, components/inbox-sort.tsx) without AI: the
// sidebar counts the unsorted records of the person's capture inbox,
// "Sortieren" shows them one at a time – a rule's suggestion accepted with
// Enter (✓ on the phone), the destination changed in the move picker,
// skipped, deleted (and undone), until the inbox is empty. Desktop with the
// keyboard, phone with taps.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
test.setTimeout(180_000);

const sqlite = () => {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  return db;
};
const read = <T>(query: string, ...args: string[]) => {
  const db = sqlite();
  try {
    return db.prepare(query).get(...args) as T | undefined;
  } finally {
    db.close();
  }
};

// A person of their own (the capture inbox is per person): an editor of
// the demo workspace, signed in.
async function person(browser: Browser, workspaceId: string, mobile: boolean) {
  const db = sqlite();
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `inbox-sort:${uid}`, "Ida", `${uid}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(workspaceId, uid, "editor");
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  db.close();
  const context = await browser.newContext({
    ...(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 1000 } }),
    locale: "de-DE",
    extraHTTPHeaders: { "Accept-Language": "de-DE,de;q=0.9" },
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  return { context, page: await context.newPage() };
}

test("sort the capture inbox without AI: rule, accept, change destination, skip, delete", async ({ page: demo, browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the isolated test data directory");
  const mobile = info.project.name === "mobile";
  await demo.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await demo.request.get("/api/bootstrap")).json();
  // Without AI: the suggestions come from the rules and earlier moves.
  const off = await demo.request.post("/api/command", { headers: { origin }, data: { action: "admin.ai", settings: { enabled: false } } });
  expect(off.ok(), await off.text()).toBe(true);
  const { context, page } = await person(browser, boot.workspace.id, mobile);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  try {
    const tag = `${info.project.name}${Date.now()}`;
    const workspaceId = boot.workspace.id as string,
      spaceId = boot.spaces[0].id as string;
    const inbox = (await command({ action: "page.create", workspaceId, spaceId, title: `Eingang ${tag}`, kind: "database" })).id as string;
    const finance = (await command({ action: "page.create", workspaceId, spaceId, title: `Finanzen ${tag}`, kind: "database" })).id as string;
    const projects = (await command({ action: "page.create", workspaceId, spaceId, title: `Projekte ${tag}`, kind: "document" })).id as string;
    await command({ action: "capture.target", workspaceId, pageId: inbox });
    await command({ action: "inbox.rules", workspaceId, rules: [{ id: "r1", field: "title", contains: "rechnung", target: `page:${finance}` }] });
    const bill = (await command({ action: "capture.record", pageId: inbox, title: "Stromrechnung März", text: "Bis Freitag zahlen" })).rowId as string;
    const idea = (await command({ action: "capture.record", pageId: inbox, title: "Idee Startseite", text: "Neues Bild oben" })).rowId as string;
    const old = (await command({ action: "capture.record", pageId: inbox, title: "Alter Zettel" })).rowId as string;
    const where = (rowId: string) => read<{ page_id: string }>("SELECT page_id FROM rows WHERE id=?", rowId)?.page_id ?? null;

    await page.goto(`/#page=${inbox}`);
    const sort = page.getByRole("button", { name: "Eingang sortieren" });
    await expect(sort).toBeVisible({ timeout: 60_000 });
    // The sidebar counts what is still in the inbox (on the phone it is a drawer).
    const count = page.locator(`.page-nav[data-page-id="${inbox}"] .nav-unsorted`);
    if (!mobile) await expect(count).toContainText("3 ungeordnet");

    await sort.click();
    const dialog = page.getByRole("dialog", { name: "Eingang sortieren" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Stromrechnung März" })).toBeVisible();
    const destination = dialog.locator(".inbox-sort-destination");
    await expect(destination).toContainText(`Finanzen ${tag}`);
    await expect(destination.locator(".inbox-sort-tier")).toHaveText("Regel");
    // A rule is one line; on phones its words have a line of their own, and
    // the tools are as large as a finger needs.
    await dialog.getByRole("button", { name: "Regeln" }).click();
    const box = async (part: string) => (await dialog.locator(`.inbox-sort-rule ${part}`).first().boundingBox())!;
    const words = await box("> input"),
      tools = await box(".inbox-sort-rule-tools"),
      rule = (await dialog.locator(".inbox-sort-rule").boundingBox())!;
    if (mobile) {
      expect(words.width).toBeGreaterThan(rule.width - 30);
      expect((await box(".icon-button")).width).toBeGreaterThanOrEqual(44);
    } else expect(Math.abs(words.y + words.height / 2 - (tools.y + tools.height / 2))).toBeLessThan(2);
    // A long destination is cut short: the rules and their buttons stay in
    // the dialog.
    const frame = (await dialog.boundingBox())!;
    const save = (await dialog.getByRole("region", { name: "Regeln" }).getByRole("button", { name: "Speichern" }).boundingBox())!;
    for (const part of [rule, tools, save]) expect(part.x + part.width).toBeLessThanOrEqual(frame.x + frame.width);
    await dialog.getByRole("region", { name: "Regeln" }).getByRole("button", { name: "Abbrechen" }).click();
    await dialog.locator(".inbox-sort").focus();
    // ✓ – Enter on the computer.
    if (mobile) await dialog.getByRole("button", { name: "Einsortieren" }).click();
    else await page.keyboard.press("Enter");
    await expect.poll(() => where(bill)).toBe(finance);

    // The next item: another destination from the move picker.
    await expect(dialog.getByRole("heading", { name: "Idee Startseite" })).toBeVisible();
    if (mobile) await dialog.getByRole("button", { name: "Ziel ändern" }).click();
    else await page.keyboard.press("e");
    const search = dialog.getByRole("combobox", { name: "Ziel suchen" });
    await expect(search).toBeVisible();
    await search.fill(`Projekte ${tag}`);
    if (mobile) await dialog.getByRole("option", { name: new RegExp(`Projekte ${tag}`) }).first().click();
    else await search.press("Enter");
    await expect(destination).toContainText(`Projekte ${tag}`);
    await expect(destination.locator(".inbox-sort-tier")).toHaveText("Von dir gewählt");
    await dialog.getByRole("button", { name: "Einsortieren" }).click();
    // Under this run's project: the title alone also finds the page of a
    // retry or of the other project (desktop/mobile) in the same database.
    await expect.poll(() => read<{ n: number }>("SELECT count(*) AS n FROM pages WHERE parent_id=? AND title=? AND deleted_at IS NULL", projects, "Idee Startseite")?.n).toBe(1);
    expect(where(idea)).toBeNull();

    // Skip: the round ends, the skipped item comes back on request.
    await expect(dialog.getByRole("heading", { name: "Alter Zettel" })).toBeVisible();
    if (mobile) await dialog.getByRole("button", { name: "Überspringen" }).click();
    else await page.keyboard.press("ArrowRight");
    await expect(dialog.getByText("Durchgesehen. 1 übersprungen.")).toBeVisible();
    // "Rückgängig" still says what it takes back, not "Übersprungen".
    await expect(dialog.locator(".inbox-sort-undo")).toContainText(`„Idee Startseite“ nach „`);
    await dialog.getByRole("button", { name: "Übersprungene ansehen" }).click();
    await expect(dialog.getByRole("heading", { name: "Alter Zettel" })).toBeVisible();

    // Delete – into the trash, and back with "Rückgängig".
    if (mobile) await dialog.getByRole("button", { name: "In den Papierkorb" }).click();
    else {
      await dialog.locator(".inbox-sort").focus();
      await page.keyboard.press("Delete");
    }
    await expect.poll(() => where(old)).toBeNull();
    await expect(dialog.getByText("Alles einsortiert – der Eingang ist leer.")).toBeVisible();
    await dialog.getByRole("button", { name: "Rückgängig" }).click();
    await expect.poll(() => where(old)).toBe(inbox);
    await expect(dialog.getByRole("heading", { name: "Alter Zettel" })).toBeVisible();
    await dialog.getByRole("button", { name: "In den Papierkorb" }).click();
    await expect.poll(() => where(old)).toBeNull();
    await expect(dialog.getByText("Alles einsortiert – der Eingang ist leer.")).toBeVisible();

    // Esc closes; the count is gone.
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    if (!mobile) await expect(count).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
