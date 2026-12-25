import { test, expect, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { bootstrapId } from "../helpers/bootstrap-result";

// The web sidebar uses its 14px role at every width. Menu rows and fields
// remain 16px; secondary content keeps its smaller roles.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const MIN = 14;
// Text that may stay smaller, each with its reason.
const ALLOWED: { selector: string; reason: string }[] = [
  { selector: ".notification-count, .nav-badge, .nav-count, .ui-count, .ui-count > span, .inbox-count, .inbox-stack, .inbox-face-badge, .mobile-tab-badge, .comments-count", reason: "count badges" },
  { selector: ".avatar, .workspace-letter", reason: "initials in a fixed circle or tile" },
  { selector: ".sv-preview-window.small, .sv-preview-window.small *", reason: "a page preview as a thumbnail: the shapes, not the words" },
  { selector: "svg text", reason: "a chart's axis labels" },
  { selector: "kbd, .keycap", reason: "keyboard hints" },
];

type Small = { text: string; where: string; size: number };

// The visible text below the size inside the scope.
async function smallText(page: Page, scope: string): Promise<Small[]> {
  return page.evaluate(
    ({ scope, allowed, min }) => {
      const out: Small[] = [];
      const name = (el: Element) => `${el.tagName.toLowerCase()}${!(el instanceof SVGElement) && el.className.trim() ? `.${el.className.trim().split(/\s+/).join(".")}` : ""}`;
      const shown = (el: Element) => {
        for (let p: Element | null = el; p; p = p.parentElement) {
          const s = getComputedStyle(p);
          if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) < 0.05 || p.hasAttribute("hidden")) return false;
        }
        const r = el.getBoundingClientRect();
        // Not the clipped 1 px texts for screen readers.
        return r.width > 2 && r.height > 2;
      };
      for (const root of document.querySelectorAll(scope)) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const text = node.textContent?.trim();
          const el = node.parentElement;
          if (!text || !el || allowed.some((a) => el.matches(a)) || !shown(el)) continue;
          const size = parseFloat(getComputedStyle(el).fontSize);
          if (size < min) out.push({ text: text.slice(0, 30), where: `${name(el.parentElement!)} > ${name(el)}`, size });
        }
      }
      return out;
    },
    { scope, allowed: ALLOWED.map((a) => a.selector), min: MIN },
  );
}

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const userId = bootstrapId(boot.user);
  // The inbox with a formula, a comment, a warning and an older reminder.
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR || join(process.cwd(), "data"), "flowplan.sqlite"));
  const insert = db.prepare(
    "INSERT INTO notifications(id,user_id,body,kind,link,created_at,actor_id,subtype,severity,params,excerpt) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
  );
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString().replace("T", " ").slice(0, 19);
  const formulaId = randomUUID();
  db.prepare("INSERT INTO notifications(id,user_id,body,markup,created_at) VALUES(?,?,?,?,?)").run(formulaId, userId, "E=mc^2", "$E=mc^2$", at(4));
  insert.run(randomUUID(), userId, "Jonas kommentiert „Plan“", "comment", null, at(3), null, "comment", null, JSON.stringify({ actor: "Jonas Weber", page: "Plan" }), "Bitte bis Freitag prüfen");
  insert.run(randomUUID(), userId, "Sicherheitsvorfall: Abtasten von Adressen und IDs.", "incident", null, at(9), null, "incident", "warn", JSON.stringify({ rule: "probing", detail: "60 × 404" }), null);
  insert.run(randomUUID(), userId, "Erinnerung: Angebot schreiben", null, null, at(26 * 60), null, null, null, null, null);
  db.close();
  return formulaId;
}

const report = (screen: string, small: Small[]) => small.map((s) => `${screen}: ${s.size}px "${s.text}" (${s.where})`);
const fontSize = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => getComputedStyle(el).fontSize);

test("on a phone nothing to read is below 14 px and the drawer's rows are 16 px", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The phone's type scale.");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const formulaId = await setup(page);
  const found: string[] = [];

  await page.goto("/#home");
  await expect(page.locator(".home-grid")).toBeVisible();
  await expect(page.locator(".route-pending")).toHaveCount(0, { timeout: 20_000 });
  await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen", exact: true }).click();
  await expect(page.locator(".nav-open .sidebar")).toBeVisible();
  await page.waitForTimeout(300);
  found.push(...report("sidebar", await smallText(page, ".sidebar")));
  // Navigation labels keep the sidebar role; menu rows and fields retain 16px.
  for (const selector of [".sidebar .main-nav > button", ".sidebar .add-space", ".sidebar .page-nav-title", ".sidebar .workspace-switch > span:nth-child(2)"]) expect(await fontSize(page, selector), selector).toBe("14px");
  await expect(page.locator(".sidebar-account .workspace-switch small")).toHaveCount(0);
  expect(await fontSize(page, ".sidebar .nav-section-title")).toBe("14px");

  await page.goto("/#inbox");
  await expect(page.locator(".inbox .notification-item").first()).toBeVisible();
  const warning = '.inbox .inbox-detail [data-severity="warn"]';
  await expect(page.locator(warning).first()).toBeVisible();
  expect(await fontSize(page, warning)).toBe("14px");
  // Wait for lazy KaTeX and measure a superscript inside the two visible lines.
  const exponent = page.locator(`[data-notification="${formulaId}"] .katex-html`).getByText("2", { exact: true });
  await exponent.scrollIntoViewIfNeeded();
  await expect(exponent).toBeInViewport();
  expect(await exponent.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(MIN);
  found.push(...report("inbox", await smallText(page, ".inbox")));
  // The line, its detail and the time keep their order.
  expect(await fontSize(page, ".inbox .inbox-line")).toBe("16px");
  expect(await fontSize(page, ".inbox .inbox-detail")).toBe("14px");

  await page.goto("/#settings");
  await expect(page.locator(".sv-side-home a:visible").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(500);
  found.push(...report("settings", await smallText(page, "main")));
  await page.goto("/#settings/overview");
  await expect(page.locator(".sv-start-setup a").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(500);
  found.push(...report("settings overview", await smallText(page, "main")));

  await page.goto("/#settings/account");
  await expect(page.locator(".settings-detail .setting-group").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(500);
  found.push(...report("settings section", await smallText(page, "main")));

  expect(found, found.join("\n")).toEqual([]);
});

test("windows with a mouse keep the desktop sizes", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "A window with a mouse.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.goto("/#home");
  await expect(page.locator(".sidebar .main-nav > button").first()).toBeVisible();
  await expect(page.locator(".route-pending")).toHaveCount(0, { timeout: 20_000 });
  expect(await fontSize(page, ".sidebar .main-nav > button")).toBe("14px");
  expect(await fontSize(page, ".sidebar .workspace-switch > span:nth-child(2)")).toBe("14px");
  // Section headings are small labels with a mouse, as in Notion.
  expect(await fontSize(page, ".sidebar .nav-section-title")).toBe("12px");

  await page.goto("/#settings/account");
  await expect(page.locator(".settings-detail .setting-group").first()).toBeVisible({ timeout: 30_000 });
  expect(await fontSize(page, ".settings-dialog-body .setting-text > small")).toBe("13px");
  expect(await fontSize(page, ".settings-dialog-body .setting-group > header p")).toBe("13px");

  // A narrow window with a mouse is not a phone in the hand either.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#home");
  await expect(page.locator(".home-grid")).toBeVisible();
  await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen", exact: true }).click();
  await expect(page.locator(".nav-open .sidebar")).toBeVisible();
  expect(await fontSize(page, ".sidebar .workspace-switch > span:nth-child(2)")).toBe("14px");
});
