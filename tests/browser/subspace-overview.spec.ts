import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
import { bootstrapId } from "../helpers/bootstrap-result";

// The overview of a sub-space (#858): its own symbol in the header (and in
// the sidebar, on the card of a sub-space inside), the wiki home lists
// every page of its own – also the ones just changed, which "Zuletzt
// geändert" shows as well –, the cards show a page's cover and what the
// sub-space chose under "Auf den Karten": tags, a text property as the
// description, a date property.
// SUBSPACE_SHOTS=<dir> keeps screenshots (light and dark).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.SUBSPACE_SHOTS;

async function setup(page: Page, tag: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return await response.json();
  };
  const wid = bootstrapId(boot.workspace);
  const spaceId = createdResult(await command({ action: "space.create", workspaceId: wid, name: `Firma ${tag}` })).id;
  // Level 1 with a symbol of its own, two pages and a sub-space inside.
  const level1 = createdResult(await command({ action: "space.create", workspaceId: wid, name: "Level 1", parentId: spaceId, icon: "📚", iconColor: "blue" })).id;
  const levelA = createdResult(await command({ action: "space.create", workspaceId: wid, name: "Level A", parentId: level1, icon: "🧭" })).id;
  await command({ action: "page.create", workspaceId: wid, spaceId: levelA, title: "Kompass" });
  const onboarding = createdResult(await command({ action: "page.create", workspaceId: wid, spaceId: level1, title: "Onboarding" })).id;
  const urlaub = createdResult(await command({ action: "page.create", workspaceId: wid, spaceId: level1, title: "Urlaub" })).id;
  // An image cover on one page, a colour on the other.
  await page.goto("about:blank");
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 640;
    c.height = 240;
    const ctx = c.getContext("2d")!;
    const g = ctx.createLinearGradient(0, 0, 640, 240);
    g.addColorStop(0, "#f08a5d");
    g.addColorStop(1, "#6a2c70");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 640, 240);
    return c.toDataURL("image/png").split(",")[1];
  });
  const upload = await page.request.post("/api/upload", { headers: { origin }, multipart: { pageId: onboarding, file: { name: "cover.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") } } });
  expect(upload.ok(), await upload.text()).toBe(true);
  await command({ action: "page.update", pageId: onboarding, patch: { cover: (await upload.json()).url, cover_position: 40 } });
  await command({ action: "page.update", pageId: urlaub, patch: { cover: "#4f7fd6" } });
  // Properties and a tag.
  const summary = createdResult(await command({ action: "property.save", workspaceId: wid, name: `Kurzbeschreibung ${tag}`, type: "text" })).id;
  const due = createdResult(await command({ action: "property.save", workspaceId: wid, name: `Fällig ${tag}`, type: "date" })).id;
  await command({ action: "page.properties", pageId: onboarding, values: { [summary]: "Alles für deine erste Woche: Zugänge, Ansprechpersonen und der Plan für die ersten Tage im Team." }, addTags: [`Neu${tag}`] });
  await command({ action: "page.properties", pageId: urlaub, values: { [due]: "2026-12-24" } });
  return { wid, spaceId, level1, levelA, onboarding, urlaub, summary, due, command };
}

test("a sub-space's symbol, all its pages on the wiki home, covers and chosen properties on the cards", async ({ page }, info) => {
  test.setTimeout(120_000);
  const mobile = info.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const tag = `${info.project.name}${Date.now()}`;
  const f = await setup(page, tag);
  await page.goto(`/#space/${f.level1}`);
  await expect(page.getByRole("heading", { name: "Level 1", level: 1 })).toBeVisible({ timeout: 30_000 });

  // The header shows the symbol from the settings, not the folder.
  const head = page.locator(".subspace-head-icon");
  await expect(head.locator(".subspace-own-icon")).toBeVisible();
  await expect(head).toContainText("📚");
  await expect(head.locator(".subspace-folder-icon")).toHaveCount(0);

  // Wiki home: both pages in the list of pages, though both were just changed.
  const list = page.locator(".subspace-page-list");
  await expect(page.getByRole("heading", { name: "Seiten", exact: true })).toBeVisible();
  await expect(list).toContainText("Onboarding");
  await expect(list).toContainText("Urlaub");
  await expect(page.locator(".subspace-recent")).toContainText("Onboarding");
  await expect(page.locator(".subspace-recent")).toContainText("Urlaub");
  // Level A with its own symbol.
  await expect(page.getByRole("heading", { name: "Unterbereiche" })).toBeVisible();
  await expect(page.locator(".subspace-card").filter({ hasText: "Level A" }).locator(".subspace-own-icon")).toContainText("🧭");
  if (!mobile) await expect(page.locator(".subspace-row").filter({ hasText: "Level 1" }).first().locator(".subspace-own-icon").first()).toContainText("📚");
  if (shots) await page.screenshot({ path: `${shots}/858-${info.project.name}-wiki.png`, fullPage: true });

  // Cards: the image and the colour cover, the tag by default.
  await page.getByRole("button", { name: "Karten", exact: true }).click();
  const card = (title: string) => page.locator(".subspace-tile").filter({ hasText: title });
  await expect(card("Onboarding").locator(".subspace-tile-cover img")).toBeVisible();
  await expect(card("Onboarding").locator(".subspace-tile-cover img")).toHaveAttribute("loading", "lazy");
  await expect(card("Urlaub").locator(".subspace-tile-cover")).toBeVisible();
  await expect(card("Onboarding").locator(".page-tag")).toContainText(`Neu${tag}`);
  await expect(card("Level A").locator(".subspace-own-icon")).toContainText("🧭");
  // Choose the two properties.
  await page.getByRole("button", { name: "Auf den Karten" }).click();
  const menu = page.getByRole("menu", { name: "Auf den Karten" });
  await menu.getByRole("menuitemcheckbox", { name: `Kurzbeschreibung ${tag}` }).click();
  await menu.getByRole("menuitemcheckbox", { name: `Fällig ${tag}` }).click();
  await page.keyboard.press("Escape");
  await expect(card("Onboarding").locator(".subspace-tile-description")).toContainText("Alles für deine erste Woche");
  await expect(card("Urlaub").locator(".subspace-tile-prop")).toContainText("2026");
  if (shots) {
    await page.screenshot({ path: `${shots}/858-${info.project.name}-cards.png`, fullPage: true });
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    // Past the colours' transition.
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${shots}/858-${info.project.name}-cards-dark.png`, fullPage: true });
    await page.getByRole("button", { name: "Wiki-Startseite", exact: true }).click();
    await expect(page.locator(".subspace-page-list")).toBeVisible();
    await page.screenshot({ path: `${shots}/858-${info.project.name}-wiki-dark.png`, fullPage: true });
    await page.emulateMedia({ colorScheme: "light" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  }
  // Stored for the sub-space: after a reload the cards show the same.
  await page.reload();
  await page.getByRole("button", { name: "Karten", exact: true }).click();
  await expect(card("Onboarding").locator(".subspace-tile-description")).toContainText("Alles für deine erste Woche", { timeout: 30_000 });
  expect(errors).toEqual([]);
});
