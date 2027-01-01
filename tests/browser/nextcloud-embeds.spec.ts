import { test, expect, type Locator, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { samplePdf } from "../helpers/pdf";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// Nextcloud embeds (#1274, components/nextcloud-embed.tsx): the page shows a
// card and asks nothing of Nextcloud; only "Mit Nextcloud laden" asks this
// server to load the file, which then shows in Flowplan's PDF viewer – no
// frame. A share with a password asks for it on the card. The browser never
// talks to Nextcloud; the server's fetch (lib/nextcloud.ts, tested in
// tests/nextcloud-embeds.test.ts against a local mock) is answered here by
// a stand-in of POST /api/nextcloud, so no Nextcloud is needed.
async function command(page: Page, data: Record<string, unknown>) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}
const SHARE = "https://cloud.example.org/s/AbCdEf123456789?path=%2FReports&files=Q3.pdf";
const LOCKED = "https://cloud.example.org/index.php/s/LockToken1234";
const HANDLE = "0123456789abcdef0123456789abcdef";

test.afterEach(async ({ page }) => {
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.nextcloudEmbedsAuto", nextcloudEmbedsAuto: false } });
});

test("a Nextcloud embed shows its card, loads through Flowplan on a click and asks for a share's password", async ({ page }, info) => {
  const dir = process.env.FLOWPLAN_DATA_DIR;
  test.skip(!dir || dir === "./data", "Braucht einen eigenen Datenordner.");
  test.setTimeout(120_000);
  const db = new DatabaseSync(join(dir!, "flowplan.sqlite"));
  db.prepare("INSERT INTO instance_settings(key,value) VALUES('nextcloudServers',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(["https://cloud.example.org"]));
  db.close();

  const nextcloud: string[] = [];
  await page.route(/^https:\/\/cloud\.example\.org\//, (route) => {
    nextcloud.push(route.request().url());
    return route.fulfill({ status: 200, contentType: "text/html", body: "<p>Nextcloud stand-in</p>" });
  });
  const loads: { url: string; password?: string; pageId?: string }[] = [];
  await page.route("**/api/nextcloud", (route) => {
    const body = route.request().postDataJSON() as { url: string; password?: string; pageId?: string };
    loads.push(body);
    if (body.url === LOCKED && body.password !== "s3cret-pass")
      return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "password", code: body.password ? "wrong-password" : "password" }) });
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ src: `/api/nextcloud/${HANDLE}`, name: body.url === LOCKED ? "Locked.pdf" : "Q3.pdf", size: 2048, mime: "application/pdf", view: "pdf" }) });
  });
  await page.route(`**/api/nextcloud/${HANDLE}`, (route) => route.fulfill({ status: 200, contentType: "application/pdf", body: samplePdf(["Quarterly report", "Page two"]) }));

  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  expect(boot.instance.nextcloudServers).toEqual(["https://cloud.example.org"]);
  const doc = await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Nextcloud ${info.project.name}${Date.now()}` });
  // As the editor stores it (lib/document-schema.ts): a card with the link.
  const card = (src: string, title: string) => `<div class="nextcloud-embed" data-nextcloud-embed="${src.replace(/&/g, "&amp;")}" data-title="${title}"><a href="${src.replace(/&/g, "&amp;")}">${title}</a></div>`;
  const html = `<p>Plan</p>${card(SHARE, "Q3.pdf")}${card(LOCKED, "")}`;
  const { htmlState } = await import("../../lib/document-server");
  const write = new DatabaseSync(join(dir!, "flowplan.sqlite"));
  write.prepare("UPDATE documents SET state=?,html=?,generation=? WHERE page_id=?").run(htmlState(html), html, crypto.randomUUID(), doc.id);
  write.close();

  const response = await page.goto(`/#page=${doc.id}`);
  expect(response?.headers()["content-security-policy"]).not.toMatch(/cloud\.example\.org/);
  const cards = page.locator(".nextcloud-embed-card");
  await expect(cards).toHaveCount(2, { timeout: 30_000 });
  const first = cards.first();
  await expect(first).toContainText("Q3.pdf");
  await expect(first).toContainText("Beim Laden holt Flowplan die Datei von cloud.example.org.");
  await expect(first.getByRole("link", { name: "In Nextcloud öffnen" })).toHaveAttribute("href", SHARE);
  await expect(page.locator(".nextcloud-embed iframe")).toHaveCount(0);
  expect(loads, "nothing loaded before the click").toEqual([]);
  if (process.env.SHOTS_DIR) await page.locator(".nextcloud-embed").first().screenshot({ path: join(process.env.SHOTS_DIR, `1274-card-${info.project.name}.png`) });

  await first.getByRole("button", { name: "Mit Nextcloud laden" }).click();
  const live = page.locator(".nextcloud-embed-live");
  await expect(live).toBeVisible();
  await expect(live).toContainText("Q3.pdf");
  await expect(live.locator(".pdf-inline")).toHaveAttribute("data-state", "ready", { timeout: 30_000 });
  expect(loads[0]).toMatchObject({ url: SHARE, pageId: doc.id });
  // One bar with the whole name, phones included; the viewer below does not repeat it.
  const name = live.getByText("Q3.pdf", { exact: true });
  await expect(name).toHaveCount(1);
  expect(await name.evaluate((el) => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth)).toBe(true);
  // The page begins right below the bar; the button that enlarges it and the
  // bar's cross stand on one axis.
  const box = async (locator: Locator) => (await locator.boundingBox())!;
  const bar = await box(live.locator(".consent-embed-bar")),
    pdf = await box(live.locator("button.pdf-inline-page")),
    close = await box(live.getByRole("button", { name: "Schließen", exact: true })),
    enlarge = await box(live.getByRole("button", { name: "Im PDF-Viewer öffnen" }));
  expect(pdf.y - bar.y - bar.height).toBeLessThan(20);
  expect(Math.abs(close.x + close.width / 2 - enlarge.x - enlarge.width / 2)).toBeLessThan(2);
  if (process.env.SHOTS_DIR) await live.screenshot({ path: join(process.env.SHOTS_DIR, `1274-loaded-${info.project.name}.png`) });

  // A password: asked on the card, sent with that load only.
  const locked = page.locator(".nextcloud-embed-card");
  await locked.getByRole("button", { name: "Mit Nextcloud laden" }).click();
  await expect(locked).toContainText("Diese Freigabe ist mit einem Passwort geschützt.");
  await locked.getByLabel("Passwort der Freigabe").fill("wrong");
  await locked.getByRole("button", { name: "Mit Nextcloud laden" }).click();
  await expect(locked).toContainText("Das Passwort stimmt nicht.");
  await locked.getByLabel("Passwort der Freigabe").fill("s3cret-pass");
  await locked.getByRole("button", { name: "Mit Nextcloud laden" }).click();
  await expect(page.locator(".nextcloud-embed-live")).toHaveCount(2);
  expect(loads.map((l) => l.password ?? "")).toEqual(["", "", "wrong", "s3cret-pass"]);
  expect(nextcloud, "the browser never asks Nextcloud").toEqual([]);

  // "Always load": after a reload the first one loads without a click; the
  // one with a password still shows its card.
  await command(page, { action: "profile.nextcloudEmbedsAuto", nextcloudEmbedsAuto: true });
  await page.reload();
  await expect(page.locator(".nextcloud-embed-live")).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator(".nextcloud-embed-card")).toContainText("Diese Freigabe ist mit einem Passwort geschützt.");
});
