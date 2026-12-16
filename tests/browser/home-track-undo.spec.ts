import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// #1107: starting a timer from the start page's focus widget ("Worauf
// buchen?") offers "Rückgängig" like a view's ▶️ or the record's Start
// (#1030): the new timer goes and the one it stopped runs on from where it
// was. On a computer and on a phone.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// A person of their own: one running timer per person, untouched by other specs.
async function signIn(page: Page) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `home1107:${uid}`, `Tim Tracker ${uid.slice(0, 6)}`, `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
  db.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  // The first visit makes the person's workspace.
  await page.goto("/#home");
  await expect(page.locator(".workspace-switch").first()).toBeAttached({ timeout: 30_000 });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  return { boot, command };
}

test("#1107: a timer started on the start page can be taken back", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await signIn(page);
  const stamp = `${Date.now()}`;
  const db = z.string().parse((await command({ action: "page.create", spaceId: boot.spaces[0].id, title: `Zeiten ${stamp}`, kind: "database" })).id);
  const first = (await (await page.request.get(`/api/pages/${db}`)).json()).database;
  await command({
    action: "database.update",
    pageId: db,
    version: first.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "spent", name: "Aufwand", type: "time" },
    ],
    views: first.views,
  });
  const offer = `Angebot ${stamp}`,
    invoice = `Rechnung ${stamp}`;
  const offerId = z.string().parse((await command({ action: "row.create", pageId: db, cells: { title: offer } })).id);
  const invoiceId = z.string().parse((await command({ action: "row.create", pageId: db, cells: { title: invoice } })).id);
  await command({
    action: "home.save",
    scope: "workspace",
    layout: { ...boot.home.layout, widgets: [{ id: "focus", kind: "focus", size: "m", config: { minutes: 25 } }] },
  });
  const running = async () => z.looseObject({ rowId: z.string(), start: z.number() }).nullable().parse((await (await page.request.get("/api/time-entries/running")).json()).running);
  const entries = async (rowId: string) =>
    z.array(z.looseObject({ end: z.number().nullable() })).parse((await (await page.request.get(`/api/time-entries?page=${db}&row=${rowId}&field=spent`)).json()).entries);

  // My timer runs on the offer.
  await command({ action: "time.start", pageId: db, rowId: offerId, fieldId: "spent" });
  const since = (await running())!.start;

  await page.reload();
  const widget = page.locator('.home-widget[data-widget-kind="focus"]');
  await expect(widget.locator(".home-timer")).toContainText(offer, { timeout: 30_000 });

  // "Worauf buchen?" → the invoice, by mistake.
  const track = async () => {
    await widget.getByRole("button", { name: "Worauf buchen?" }).click();
    await widget.getByRole("searchbox", { name: "Eintrag zum Buchen suchen" }).fill(invoice);
    await widget.getByRole("list", { name: "Gefundene Einträge" }).getByRole("button", { name: new RegExp(invoice) }).click();
  };
  await track();
  const toast = page.locator(".toast", { hasText: `Zeit läuft jetzt auf „${invoice}“ – „${offer}“ gestoppt.` });
  await expect(toast).toBeVisible();
  await expect.poll(async () => (await running())?.rowId).toBe(invoiceId);
  await expect(widget.locator(".home-timer")).toContainText(invoice);

  // "Rückgängig": the offer runs on from where it was, the invoice has no entry.
  await toast.getByRole("button", { name: "Rückgängig" }).click();
  await expect.poll(async () => (await running())?.rowId).toBe(offerId);
  expect((await running())!.start).toBe(since);
  expect(await entries(invoiceId)).toHaveLength(0);
  expect((await entries(offerId)).filter((e) => e.end === null)).toHaveLength(1);
  await expect(widget.locator(".home-timer")).toContainText(offer);

  // Without a timer before: "Zeit läuft auf …", undo leaves nothing running.
  await command({ action: "time.stop", pageId: db, rowId: offerId, fieldId: "spent" });
  await page.reload();
  await expect(widget.locator(".home-timer")).toHaveCount(0, { timeout: 30_000 });
  await track();
  const plain = page.locator(".toast", { hasText: `Zeit läuft auf „${invoice}“.` });
  await expect(plain).toBeVisible();
  await expect.poll(async () => (await running())?.rowId).toBe(invoiceId);
  await plain.getByRole("button", { name: "Rückgängig" }).click();
  await expect.poll(running).toBe(null);
  expect(await entries(invoiceId)).toHaveLength(0);
  await expect(widget.locator(".home-timer")).toHaveCount(0);
  expect(errors).toEqual([]);
});
