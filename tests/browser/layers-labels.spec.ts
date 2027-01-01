import { test, expect, type Page } from "@playwright/test";
import { blockMenuLevel } from "./block-menu";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { menuLevel } from "./page-top-bar";

// Layers, panels and labels (#683, #694, #695, #691): the toast above a
// presentation, the maintenance notice in the page instead of over the
// dialogs, the filter panel's size, the labels the style sheets draw in
// every language, and the browser bar's colour from the chosen appearance.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function command(page: Page, data: Record<string, unknown>) {
  const response = await page.request.post("/api/command", { headers: { origin }, data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}
async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  return (await page.request.get("/api/bootstrap")).json();
}
async function documentPage(page: Page, html: string) {
  const boot = await signIn(page);
  const host = await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title: `Ebenen ${Date.now()}` });
  const read = async () => (await page.request.get(`/api/pages/${host.id}`)).json();
  const { htmlState } = await import("../../lib/document-server");
  await command(page, { action: "document.sync", pageId: host.id, generation: (await read()).generation, update: Buffer.from(htmlState(html)).toString("base64") });
  return host.id as string;
}
// The element on top at the middle of a box lies inside it.
const onTop = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && el.contains(hit);
  }, selector);

test("a toast stays readable and clickable during a presentation (#683)", async ({ page, context }, info) => {
  test.skip(info.project.name !== "desktop", "Keyboard shortcuts and the clipboard.");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const id = await documentPage(page, "<h2>Folie</h2><p>Alpha</p><h2>Zweite</h2><p>Bravo</p>");
  await page.goto(`/#page=${id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor.getByText("Alpha")).toBeVisible({ timeout: 20_000 });
  await editor.getByText("Alpha").hover();
  await page.getByRole("button", { name: "Blockaktionen: Absatz · Alpha", exact: true }).click();
  await blockMenuLevel(page);
  await page.getByRole("menuitem", { name: "Kopieren", exact: true }).click();
  const toast = page.locator(".toast");
  await expect(toast).toContainText("1 Block kopiert");
  // Presenting: the workspace is inert, the toast is not part of it.
  await editor.getByText("Bravo").click();
  await page.keyboard.press("ControlOrMeta+Alt+p");
  await expect(page.locator(".presentation")).toBeVisible();
  await expect(page.locator(".app-shell")).toHaveAttribute("inert", "");
  await expect(toast).toBeVisible();
  expect(await toast.evaluate((el) => !!el.closest("[inert]"))).toBe(false);
  expect(await onTop(page, ".toast")).toBe(true);
  // Its close button answers.
  await toast.getByRole("button", { name: "Meldung schließen" }).click();
  await expect(toast).toHaveCount(0);
  await expect(page.locator(".presentation")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".presentation")).toHaveCount(0);
});

test("the maintenance notice is a bar in the page, not over the top bar or a dialog (#683)", async ({ page, browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.skip(info.project.name !== "desktop", "The notice is for the whole instance.");
  // An administrator announces a maintenance (Administration → Operations).
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `maintenance-admin:${uid}`, "Wartung Admin", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(["flowplan-admins"]), Date.now() + 300000);
  db.close();
  const admin = await browser.newContext();
  await admin.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const save = (notice: unknown) => admin.request.post(`${origin}/api/admin/operations`, { headers: { origin }, data: { action: "maintenance.save", notice } });
  const saved = await save({ message: "Update auf eine neue Version", start: Date.now() + 3_600_000, end: Date.now() + 7_200_000 });
  expect(saved.ok(), await saved.text()).toBe(true);
  try {
    const id = await documentPage(page, "<p>Text</p>");
    await page.goto(`/#page=${id}`);
    const banner = page.locator(".main > .maintenance-banner");
    await expect(banner).toContainText("Update auf eine neue Version", { timeout: 20_000 });
    expect(await banner.evaluate((el) => getComputedStyle(el).position)).toBe("static");
    // Above the top bar, not over it.
    const box = (await banner.boundingBox())!;
    const bar = (await page.locator(".main > .topbar").boundingBox())!;
    expect(bar.y).toBeGreaterThanOrEqual(box.y + box.height - 1);
    // A dialog covers it.
    await page.getByRole("button", { name: "Seitenaktionen" }).click();
    await menuLevel(page);
    await page.getByRole("menuitem", { name: "Drucken / PDF" }).click();
    const dialog = page.getByRole("dialog", { name: "Drucken / PDF" });
    await expect(dialog).toBeVisible();
    expect(await onTop(page, ".main > .maintenance-banner")).toBe(false);
    expect(await onTop(page, ".modal")).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    // It can be hidden.
    await banner.getByRole("button", { name: "Hinweis ausblenden" }).click();
    await expect(banner).toHaveCount(0);
  } finally {
    await save(null);
    await admin.close();
  }
});

test("the filter panel is 640 px wide and scrolls within the window (#694)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Phones get the window's width.");
  await page.setViewportSize({ width: 1280, height: 640 });
  const boot = await signIn(page);
  const p = await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Filter ${Date.now()}`, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${p.id}`)).json();
  const filters = Array.from({ length: 16 }, (_, i) => ({ field: "title", op: "not_contains", value: `zz${i}` }));
  await command(page, {
    action: "database.update",
    pageId: p.id,
    version: (await read()).database.version,
    fields: [{ id: "title", name: "Name", type: "text" }],
    views: [{ id: "table", name: "Tabelle", type: "table", filters, sorts: [] }],
  });
  await command(page, { action: "row.create", pageId: p.id, cells: { title: "Alpha" } });
  await page.goto(`/#page=${p.id}`);
  await page.getByRole("button", { name: /^Filtern/ }).first().click();
  const panel = page.getByRole("dialog", { name: "Filter", exact: true });
  await expect(panel.getByRole("group", { name: "Bedingung 16", exact: true })).toBeAttached();
  await panel.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const size = await panel.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const body = el.querySelector(".chip-popover-body")!;
    return { width: (el as HTMLElement).offsetWidth, bottom: r.bottom, scrolls: body.scrollHeight > body.clientHeight + 1 };
  });
  expect(Math.round(size.width)).toBe(640);
  expect(size.bottom).toBeLessThanOrEqual(640);
  expect(size.scrolls).toBe(true);
  // Tab to the last condition: it scrolls into view, focus ring and all.
  const last = panel.getByRole("button", { name: "Bedingung 16 entfernen" });
  await last.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(last).toBeFocused();
  const visible = await last.evaluate((el) => {
    const body = el.closest(".chip-popover-body")!.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return r.top >= body.top && r.bottom <= body.bottom;
  });
  expect(visible).toBe(true);
  // A narrow window, the narrowest with the toolbar (below 768 px the
  // phone's tools take its place, #1013): within it.
  await page.setViewportSize({ width: 780, height: 640 });
  await expect.poll(() => panel.evaluate((el) => Math.round(el.getBoundingClientRect().right))).toBeLessThanOrEqual(780);
  expect(await panel.evaluate((el) => el.getBoundingClientRect().left)).toBeGreaterThanOrEqual(0);
});

test("page break and callout labels follow the interface language, also in print (#695)", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "One run covers it.");
  const expected: Record<string, { pageBreak: string; caution: string; note: string }> = {
    pl: { pageBreak: "Podział strony", caution: "Przestroga", note: "Uwaga" },
    pt: { pageBreak: "Quebra de página", caution: "Cuidado", note: "Observação" },
    ru: { pageBreak: "Разрыв страницы", caution: "Осторожно", note: "Примечание" },
    zh: { pageBreak: "分页符", caution: "谨慎", note: "注意" },
  };
  for (const [lang, labels] of Object.entries(expected)) {
    // A device of its own per language, with the language chosen.
    const context = await browser.newContext({ baseURL: origin, viewport: { width: 1440, height: 1000 } });
    await context.addCookies([{ name: "flowplan-lang", value: lang, url: origin }]);
    await context.addInitScript(() => localStorage.setItem("flowplan-offline-offer", "never"));
    const page = await context.newPage();
    const id = await documentPage(page, '<p>Eins</p><div data-page-break="" class="page-break"></div><aside data-callout="caution"><p>Vorsicht</p></aside><aside data-callout="note"><p>Notiz</p></aside>');
    await page.goto(`/#page=${id}`);
    await expect(page.locator("html")).toHaveAttribute("lang", lang, { timeout: 30_000 });
    const content = page.locator(".ProseMirror").first();
    await expect(content.locator(".page-break")).toHaveCount(1, { timeout: 20_000 });
    const label = (selector: string, pseudo: string) => content.locator(selector).first().evaluate((el, p) => getComputedStyle(el, p).content, pseudo);
    expect(await label(".page-break", "::after")).toBe(`"${labels.pageBreak}"`);
    expect(await label('[data-callout="caution"]', "::before")).toBe(`"${labels.caution}"`);
    expect(await label('[data-callout="note"]', "::before")).toBe(`"${labels.note}"`);
    // Printed: the callout keeps its title in the language.
    await page.emulateMedia({ media: "print" });
    expect(await label('[data-callout="caution"]', "::before")).toBe(`"${labels.caution}"`);
    await context.close();
  }
});

test("the browser bar takes the colour of the chosen appearance (#691)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "One run covers it.");
  // The first theme-color in the document wins; ours has no media.
  const color = () =>
    page.evaluate(() => {
      const first = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      return first && !first.media ? first.content : null;
    });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/login");
  expect(await color()).toBe("rgb(22, 21, 27)");
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(color).toBe("rgb(252, 251, 248)");

  // In the app: "Dark" on a light device.
  await signIn(page);
  await page.goto("/#settings/appearance");
  const appearance = page.getByRole("radiogroup", { name: "Design", exact: true });
  await appearance.getByText("Dunkel", { exact: true }).click();
  await expect.poll(color).toBe("rgb(22, 21, 27)");
  // Also before the app's scripts, after a reload.
  await page.reload();
  expect(await color()).toBe("rgb(22, 21, 27)");
  await page.getByRole("radiogroup", { name: "Design", exact: true }).getByText("Hell", { exact: true }).click();
  await expect.poll(color).toBe("rgb(252, 251, 248)");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(200);
  expect(await color()).toBe("rgb(252, 251, 248)");
  // Back to automatic.
  await page.getByRole("radiogroup", { name: "Design", exact: true }).getByText("Wie das Gerät", { exact: true }).click();
  await expect.poll(color).toBe("rgb(22, 21, 27)");
});
