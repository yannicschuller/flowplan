import { test, expect, type Page } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// Google Drive and Docs embeds (#1095, modules/editor-kit/ui/consent-embed.tsx): the
// page shows a card and asks nothing of Google; only "Mit Google laden"
// creates the frame with the preview address. Google itself is never
// loaded here – every request to it is answered locally. A test server may
// sign every test in as the same person, so the test puts "always load" back.
async function command(page: Page, data: Record<string, JsonValue | undefined>) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}
const DOC = "1AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789-ab";
const PREVIEW = `https://docs.google.com/document/d/${DOC}/preview`;

test.afterEach(async ({ page }) => {
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.googleEmbedsAuto", googleEmbedsAuto: false } });
});

test("a Google embed shows its card first and loads the preview only after a click", async ({ page }, info) => {
  const dir = process.env.FLOWPLAN_DATA_DIR;
  test.skip(!dir || dir === "./data", "Braucht einen eigenen Datenordner.");
  test.setTimeout(120_000);
  const google: string[] = [];
  await page.route(/^https:\/\/(docs|drive)\.google\.com\//, (route) => {
    google.push(route.request().url());
    return route.fulfill({ status: 200, contentType: "text/html", body: "<p>Google preview stand-in</p>" });
  });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  expect(boot.instance.googleEmbeds).toBe(true);
  const doc = await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Google ${info.project.name}${Date.now()}` });
  // As the editor stores it (modules/document-model/document-schema.ts): a card with the link.
  const html = `<p>Plan</p><div class="consent-embed" data-consent-embed="${PREVIEW}" data-title="Roadmap"><a href="https://docs.google.com/document/d/${DOC}/edit">Roadmap</a></div>`;
  // Imported here, not at the top: see playwright.config.ts.
  const { htmlState } = await import("../../modules/document-model/document-server");
  const db = new DatabaseSync(join(dir!, "flowplan.sqlite"));
  db.prepare("UPDATE documents SET state=?,html=?,generation=? WHERE page_id=?").run(htmlState(html), html, crypto.randomUUID(), doc.id);
  db.close();

  const response = await page.goto(`/#page=${doc.id}`);
  expect(response?.headers()["content-security-policy"]).toMatch(/frame-src[^;]* https:\/\/docs\.google\.com/);
  const card = page.locator(".consent-embed-card");
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText("Roadmap");
  await expect(card).toContainText("Beim Laden werden Daten an Google übertragen.");
  await expect(card.getByRole("link", { name: "In Google öffnen" })).toHaveAttribute("href", `https://docs.google.com/document/d/${DOC}/edit`);
  await expect(page.locator(".consent-embed iframe")).toHaveCount(0);
  expect(google, "nothing asked of Google before the click").toEqual([]);
  if (process.env.SHOTS_DIR) await page.locator(".consent-embed").screenshot({ path: join(process.env.SHOTS_DIR, `1095-card-${info.project.name}.png`) });

  await card.getByRole("button", { name: "Mit Google laden" }).click();
  const frame = page.locator(".consent-embed iframe");
  await expect(frame).toHaveAttribute("src", PREVIEW);
  await expect(page.locator(".consent-embed-card")).toHaveCount(0);
  if (process.env.SHOTS_DIR) await page.locator(".consent-embed").screenshot({ path: join(process.env.SHOTS_DIR, `1095-loaded-${info.project.name}.png`) });

  // "Always load": after a reload the frame comes without the card.
  await command(page, { action: "profile.googleEmbedsAuto", googleEmbedsAuto: true });
  await page.reload();
  await expect(page.locator(".consent-embed iframe")).toHaveAttribute("src", PREVIEW, { timeout: 30_000 });
  await expect(page.locator(".consent-embed-card")).toHaveCount(0);
});
