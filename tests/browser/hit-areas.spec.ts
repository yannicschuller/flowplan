import { z } from "zod";
import { fixedToolbarTest } from "./fixed-toolbar";
import { test, expect, type Browser, type Locator, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
import { openShare } from "./page-top-bar";
import { animationsDone } from "./frame-signals";
import type { JsonValue } from "../../modules/shared/json-value";

// Touch targets on a phone (390 px): every button, link, tab, checkbox and
// handle can be hit in an area of at least 44 × 44 px – its own box, its
// padding or an invisible ::after around it (app/mobile-ux.css, "Hit
// areas"). The test measures what a finger actually hits: from the middle of
// each element outwards, as far as document.elementFromPoint still finds
// the element (or its label), so a neighbour that lies over the area counts
// against it. The window's edges count as part of the area (a finger cannot
// miss beyond them).

const MIN = 44;
// The widest gap between two neighbouring areas that counts as none (dense
// layouts, below).
const SEAM = 4;
// Interactive elements that may stay smaller, each with its reason.
const ALLOWED: { selector: string; reason: string }[] = [
  { selector: ".ProseMirror a, .read-only-document a, p a, li > a:not([class]), small a", reason: "links inside running text: the line height is the text's" },
  { selector: ".sheet-handle", reason: "the grab handle is a strip across the sheet, not a target" },
  { selector: "nextjs-portal, [data-nextjs-toast]", reason: "the development overlay of Next.js" },
];
// … and in the dense layout of a desktop window on a touch screen (#681),
// which keeps its density: the drawn sizes and the room between controls
// stay as they are.
const ALLOWED_DENSE: { selector: string; reason: string }[] = [
  {
    selector: ".page-nav, .page-nav > *",
    reason: "the rows of the page tree, 31 px apart: each control fills its row, and the rows above and below are the neighbours' (the tree keeps its density)",
  },
];
const INTERACTIVE = [
  "button",
  "a[href]",
  "summary",
  "select",
  '[role="button"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="checkbox"]',
  '[role="switch"]',
  '[role="option"]',
  'input[type="checkbox"]',
  'input[type="radio"]',
  '[draggable="true"]',
].join(", ");

// Further neighbours an area may end at in dense layouts: labels, text
// fields and the sidebar's resize edge.
const NEIGHBOURS = 'label, input, textarea, [contenteditable="true"], [role="separator"][tabindex]';

type Small = { name: string; width: number; height: number };

// The elements below the size, measured in the page. `dense`: the layout of
// a desktop window on a touch screen (#681), where controls stand closer
// together than 44 px – there a side of the area may also end where the
// area of a neighbouring control begins (never with room in between that
// hits nothing), and no neighbour's area lies over the control's own box.
async function smallTargets(page: Page, scope = "body", dense = false, required = ""): Promise<Small[]> {
  return page.evaluate(
    async ({ scope, selector, allowed, min, dense, seam, fields, required }) => {
      const root = document.querySelector(scope);
      if (!root) return [{ name: `missing scope ${scope}`, width: 0, height: 0 }];
      const name = (el: Element) => {
        const label = (el.getAttribute("aria-label") || (el instanceof HTMLElement && el.innerText.trim().slice(0, 30)) || el.getAttribute("title") || "").replace(/\s+/g, " ");
        const cls = !(el instanceof SVGElement) && el.className ? `.${el.className.trim().split(/\s+/).join(".")}` : "";
        return `${el.tagName.toLowerCase()}${cls} "${label}"`;
      };
      const visible = (el: HTMLElement) => {
        if (el.closest('[aria-hidden="true"], [inert], [hidden]')) return false;
        // A disabled control (Vorwärts without a page to go to) is no target.
        if (el.matches(":disabled") || el.getAttribute("aria-disabled") === "true") return false;
        const style = getComputedStyle(el);
        return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0.05 && style.pointerEvents !== "none";
      };
      const out: { name: string; width: number; height: number }[] = [];
      // A control under test must actually be hit, even if its centre
      // is covered or the dialog changes while scrolling.
      const pending = new Set(required ? root.querySelectorAll(required) : []);
      if (required && !pending.size) return [{ name: `missing target ${required}`, width: 0, height: 0 }];
      const seen = new Set<Element>();
      const list = [...root.querySelectorAll<HTMLElement>(selector)].filter((el) => !allowed.some((a) => el.matches(a)));
      for (const el of list) {
        if (seen.has(el) || !visible(el)) continue;
        seen.add(el);
        // From the start of sideways scrolling lists (a table scrolled to
        // its end lets its sticky first column slide over the selection).
        for (let p = el.parentElement; p; p = p.parentElement) if (p.scrollLeft) p.scrollLeft = 0;
        el.scrollIntoView({ block: "center", inline: "nearest" });
        await new Promise(requestAnimationFrame);
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        const cx = r.left + r.width / 2,
          cy = r.top + r.height / 2;
        // Only what is on the screen at all.
        if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) continue;
        const labels = ("labels" in el && el.labels instanceof NodeList ? Array.from(el.labels).filter((label) => label instanceof HTMLLabelElement) : []);
        const owns = (t: Element | null) => !!t && (t === el || el.contains(t) || labels.some((l) => l.contains(t)));
        const hit = (x: number, y: number) => x < 0 || y < 0 || x >= innerWidth || y >= innerHeight || owns(document.elementFromPoint(x, y));
        // Covered by something else at its middle: not a target now.
        if (!owns(document.elementFromPoint(cx, cy))) continue;
        pending.delete(el);
        const reach = (dx: number, dy: number) => {
          let d = 0;
          while (d < min && hit(cx + dx * (d + 1), cy + dy * (d + 1))) d++;
          return d;
        };
        // The run of points through the middle that still hit it, across
        // and down (not necessarily centred on the element).
        const width = Math.min(min, reach(-1, 0) + reach(1, 0) + 1);
        const height = Math.min(min, reach(0, -1) + reach(0, 1) + 1);
        if (!dense) {
          if (width < min - 1 || height < min - 1) out.push({ name: `${name(el)} at ${Math.round(r.left)},${Math.round(r.top)}`, width, height });
          continue;
        }
        // Where a side ends: at 22 px from the middle, or at another control
        // (a seam of up to SEAM px between the two aside: a finger always
        // covers more than that, and the browser's touch adjustment takes
        // the nearer target).
        const ends = (dx: number, dy: number) => {
          // Over a hairline between the box and its area (rounding).
          let d = 0;
          while (d < min) {
            if (hit(cx + dx * (d + 1), cy + dy * (d + 1))) d++;
            else if (hit(cx + dx * (d + 2), cy + dy * (d + 2))) d += 2;
            else break;
          }
          if (d >= min / 2 - 1) return true;
          for (let step = 1; step <= seam + 1; step++) {
            const x = cx + dx * (d + step),
              y = cy + dy * (d + step);
            if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return true;
            const other = document.elementFromPoint(x, y)?.closest(`${selector}, ${fields}`);
            if (other && !owns(other) && !other.contains(el)) return true;
          }
          return false;
        };
        // The sides that end in room which hits nothing.
        const short = [
          ...(width >= min - 1 ? [] : [ends(-1, 0) ? "" : "left", ends(1, 0) ? "" : "right"]),
          ...(height >= min - 1 ? [] : [ends(0, -1) ? "" : "top", ends(0, 1) ? "" : "bottom"]),
        ].filter(Boolean);
        // No neighbour's invisible area lies over the own box (2 px in from
        // each edge): what is hit there is the element itself, or a control
        // drawn over it (with its own box).
        const coverers = [
          [r.left + 2, cy],
          [r.right - 2, cy],
          [cx, r.top + 2],
          [cx, r.bottom - 2],
        ].flatMap(([x, y]) => {
          if (hit(x, y)) return [];
          const other = document.elementFromPoint(x, y)?.closest(`${selector}, label`);
          if (!other) return [];
          const b = other.getBoundingClientRect();
          return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom ? [] : [name(other)];
        });
        const own = !coverers.length;
        if (short.length || !own)
          out.push({
            name: `${name(el)} at ${Math.round(r.left)},${Math.round(r.top)}${short.length ? ` (room at the ${short.join(", ")})` : ""}${own ? "" : ` (under the area of ${coverers[0]})`}`,
            width,
            height,
          });
      }
      for (const el of pending) out.push({ name: `not measured: ${name(el)}`, width: 0, height: 0 });
      return out;
    },
    { scope, required, selector: INTERACTIVE, allowed: [...ALLOWED, ...(dense ? ALLOWED_DENSE : [])].map((a) => a.selector), min: MIN, dense, seam: SEAM, fields: NEIGHBOURS },
  );
}

// `title`: the database's (the drawn sizes' comparison passes one for both runs).
async function setup(page: Page, title = `Tabelle ${Date.now()}`) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  // The welcome page has headings, a link and a task list.
  const doc = z.array(z.looseObject({ id: z.string(), kind: z.string(), title: z.string() })).parse(boot.pages).find((p) => p.kind === "document" && /Willkommen|Welcome/.test(p.title))!;
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title });
  const rowTitle = `Angebot für ${title}`;
  const row = await command({ action: "row.create", pageId: db.id, cells: { title: rowTitle } });
  // A real unlinked mention, independent of documents left by other specs.
  await command({ action: "page.import", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Notizen ${Date.now()}`, format: "html", content: `<p>${rowTitle}</p>` });
  return { doc, db, row, rowTitle };
}

// A saved page template with seven page properties of different types
// (#653); `cleanup` removes the properties again.
async function templateWithProperties(page: Page) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const stamp = Date.now();
  const kinds: [string, string, string[]?][] = [
    ["Kunde", "text"],
    ["Budget", "number"],
    ["Phase", "select", ["Anfrage", "Angebot"]],
    ["Labels", "multiselect", ["A", "B"]],
    ["Kickoff", "date"],
    ["Fertig", "checkbox"],
    ["Person", "person"],
  ];
  const ids: string[] = [];
  const values: Record<string, JsonValue | undefined> = {};
  for (const [name, type, options] of kinds) {
    const { id } = await command({ action: "property.save", workspaceId: boot.workspace.id, name: `${name} ${stamp}`, type, ...(!!options && { options }) });
    ids.push(id);
    values[id] = type === "number" ? 1 : type === "select" ? "Anfrage" : type === "multiselect" ? ["A"] : type === "date" ? "2026-12-01" : type === "checkbox" ? true : type === "person" ? boot.user.id : "ACME";
  }
  const source = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Vorlage ${stamp}` });
  // Two similar titles make the duplicate hint wrap onto separate rows.
  await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Vorlage ${stamp} B` });
  await command({ action: "page.properties", pageId: source.id, values });
  const template = await command({ action: "template.save", pageId: source.id, name: `Vorlage ${stamp}` });
  return {
    id: createdResult(template).id,
    cleanup: async () => {
      for (const propertyId of ids) await command({ action: "property.delete", workspaceId: boot.workspace.id, propertyId });
    },
  };
}

const report = (screen: string, small: Small[]) => small.map((s) => `${screen}: ${s.name} ${s.width}×${s.height}`);

// The app's screens one after another; on a phone the navigation drawer as
// well (wider screens show the sidebar beside the page, measured with it).
async function measureScreens(page: Page, prefix = "") {
  const { doc, db, row, rowTitle } = await setup(page);
  const found: string[] = [];
  const phone = (page.viewportSize()?.width ?? 0) < 768;
  const dense = !phone;

  await page.goto("/#home");
  await expect(page.locator(".home-grid")).toBeVisible();
  await expect(page.locator(".route-pending")).toHaveCount(0);
  found.push(...report(`${prefix}home`, await smallTargets(page, "body", dense)));

  await page.goto(`/#page=${doc.id}`);
  await expect(page.locator('.ProseMirror li[data-checked]').first()).toBeVisible({ timeout: 30_000 }); // The first editor of the session.
  found.push(...report(`${prefix}document`, await smallTargets(page, "body", dense)));

  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".data-table").getByText(rowTitle, { exact: true }).first()).toBeVisible();
  found.push(...report(`${prefix}database`, await smallTargets(page, "body", dense)));

  await page.goto(`/#page=${db.id}&row=${row.id}`);
  const record = page.getByRole("dialog", { name: "Eintrag", exact: true });
  await expect(record).toBeVisible();
  // The formatting tools above the record's text come with its editor.
  await expect(record.locator(".editor-toolbar")).toBeAttached();
  await expect(record.locator(".unlinked-toggle")).toBeVisible();
  found.push(...report(`${prefix}record`, await smallTargets(page, '[role="dialog"]', dense, ".unlinked-toggle")));
  await page.keyboard.press("Escape");

  // Phones: #settings is the list, its cards #settings/overview. Wider, the
  // settings are K-Note's dialog, whose #settings opens a section
  // (Darstellung); its overview is the start page upstream measures there.
  if (phone) {
    await page.goto("/#settings");
    await expect(page.locator(".sv-side-home a:visible").first()).toBeVisible();
    found.push(...report(`${prefix}settings`, await smallTargets(page, "body", dense)));
  }
  await page.goto("/#settings/overview");
  await expect(page.locator(".sv-start-setup a").first()).toBeVisible();
  found.push(...report(`${prefix}settings overview`, await smallTargets(page, "body", dense)));

  await page.goto("/#settings/account");
  await expect(page.locator(".settings-detail .setting-group").first()).toBeVisible();
  found.push(...report(`${prefix}settings section`, await smallTargets(page, "body", dense)));

  if (phone) {
    // The navigation drawer.
    await page.goto(`/#page=${doc.id}`);
    await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen" }).click();
    await expect(page.locator(".nav-open .sidebar")).toBeVisible();
    await page.waitForTimeout(300);
    found.push(...report(`${prefix}sidebar`, await smallTargets(page, ".sidebar", dense)));

    // "Neue Seite" with a saved template's property values (#653): a
    // field of every kind.
    const template = await templateWithProperties(page);
    await page.goto(`/?useTemplate=${template.id}#home`);
    const dialog = page.getByRole("dialog", { name: "Neue Seite" });
    await expect(dialog.locator(".np-prop")).toHaveCount(7, { timeout: 30_000 });
    const duplicates = ".duplicate-hint .text-button";
    await expect(dialog.locator(duplicates).nth(1)).toBeVisible();
    found.push(...report(`${prefix}new page with property values`, await smallTargets(page, '[role="dialog"]', dense, duplicates)));
    await template.cleanup();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // The inbox (#1354): the filter, "Alle als gelesen markieren" and
    // whatever notifications the demo account has.
    await page.goto("/#inbox");
    await expect(page.locator(".inbox")).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(300);
    found.push(...report(`${prefix}inbox`, await smallTargets(page, "body", dense)));
  }
  return found;
}

test("touch targets are at least 44 × 44 px on a phone", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Touch targets are measured on a phone.");
  const found = await measureScreens(page);
  expect(found, found.join("\n")).toEqual([]);
});

// Touch screens of any width (#681): an iPad in portrait (810 px) and a
// phone in landscape (932 px) keep the layout and the drawn sizes of a
// desktop window; the areas to hit reach out invisibly around the small
// controls (app/mobile-ux.css, "Hit areas on touch screens of any width").
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const touchContext = (browser: Browser, width: number, height: number, touch = true) =>
  browser.newContext({
    viewport: { width, height },
    isMobile: touch,
    hasTouch: touch,
    locale: "de-DE",
    extraHTTPHeaders: { "Accept-Language": "de-DE,de;q=0.9" },
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
  });
for (const viewport of [
  { width: 810, height: 1080, name: "an iPad in portrait" },
  { width: 932, height: 430, name: "a phone in landscape" },
]) {
  fixedToolbarTest(`touch targets are at least 44 × 44 px on ${viewport.name}`, async ({ browser }, info) => {
    test.skip(info.project.name !== "mobile", "The test sets its own viewport; once is enough.");
    const context = await touchContext(browser, viewport.width, viewport.height);
    const page = await context.newPage();
    const found = await measureScreens(page, `${viewport.width} px ${viewport.width > viewport.height ? "landscape" : "portrait"} `);
    await context.close();
    expect(found, found.join("\n")).toEqual([]);
  });
}

// Outside the sidebar, controls retain their drawn sizes on touch screens
// at desktop width. Sidebar controls instead have 44 px touch rows while
// keeping the compact mouse layout; check both explicitly below.
const DRAWN = [
  ".add-space",
  ".history-nav > button",
  ".breadcrumb-link",
  ".page-top-actions > *",
  ".editor-toolbar > button",
  ".database-tabs > *",
  ".configurable-table th:not(.add-property) > button",
  ".column-calculation",
  ".modal-heading-actions > *",
  ".record-property-handle",
  ".record-value",
];
async function drawnSizes(page: Page) {
  return page.evaluate((selectors) => {
    const sizes: Record<string, string> = {};
    for (const selector of selectors) {
      const count = new Map<string, number>();
      for (const el of document.querySelectorAll<HTMLElement>(selector)) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const label = (el.getAttribute("aria-label") || el.innerText || el.className || "").trim().slice(0, 40);
        const n = (count.get(label) || 0) + 1;
        count.set(label, n);
        sizes[`${selector} "${label}" #${n}`] = `${Math.round(r.width)}×${Math.round(r.height)}`;
      }
    }
    return sizes;
  }, DRAWN);
}

// #1612: the switches (38 × 22 px) and a feature card's arrow in Settings, and
// the (i) beside a label in the share dialog, measured by what a finger hits –
// and nothing drawn larger for it.
const reachOf = (el: Element) => {
  el.scrollIntoView({ block: "center" });
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2,
    y = r.top + r.height / 2;
  const reach = (dx: number, dy: number) => {
    let n = 0;
    const hits = (by: number) => {
      const at = document.elementFromPoint(x + dx * by, y + dy * by);
      return !!at && (at === el || el.contains(at));
    };
    while (n < 60 && hits(n + 1)) n++;
    return n;
  };
  return { drawn: `${Math.round(r.width)}×${Math.round(r.height)}`, width: reach(-1, 0) + reach(1, 0) + 1, height: reach(0, -1) + reach(0, 1) + 1 };
};
test("switches, arrows and info buttons reach 44 × 44 px on a phone", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "A phone's touch targets.");
  await setup(page);
  const check = async (target: Locator, name: string, drawn: string) => {
    const measured = await target.evaluate(reachOf);
    expect(measured.drawn, name).toBe(drawn);
    expect(measured.width, name).toBeGreaterThanOrEqual(44);
    expect(measured.height, name).toBeGreaterThanOrEqual(44);
  };
  await page.goto("/#settings/features");
  const cards = page.locator(".settings-body .feature-card");
  await expect(cards.first()).toBeVisible({ timeout: 30_000 });
  await check(cards.locator(".switch").first(), "switch", "38×22");
  await check(cards.locator(".feature-card-more").first(), "arrow", "40×40");

  // A page of its own, not published yet.
  const headers = { origin: process.env.TEST_BASE_URL || "http://127.0.0.1:3000" };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await page.request.post("/api/command", { headers, data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title: `Teilen ${Date.now()}` } });
  await page.goto(`/#page=${createdResult(await created.json()).id}`);
  await expect(page.locator(".ProseMirror").first()).toBeVisible({ timeout: 30_000 });
  await openShare(page);
  const dialog = page.getByRole("dialog", { name: "Seite teilen" });
  await dialog.getByRole("tab", { name: "Veröffentlichen" }).click();
  await dialog.getByRole("switch", { name: "Im Web veröffentlichen" }).click();
  const hints = dialog.locator(".sh-hint").filter({ visible: true });
  await expect(hints.first()).toBeVisible();
  // The sheet has slid in.
  await animationsDone(page);
  for (const hint of await hints.all()) await check(hint, "info button", "22×22");
});

fixedToolbarTest("on a touch screen of desktop width the controls keep their drawn sizes", async ({ browser }, info) => {
  test.skip(info.project.name !== "mobile", "The test sets its own viewports.");
  const sizes: Record<string, string>[] = [];
  const separatelyChecked: number[] = [];
  // One database title for both: its digits are drawn at their own widths
  // (proportional figures), and the record's name in the breadcrumb gets
  // what the database's leaves – two timestamps made it 1–2 px apart.
  const title = `Tabelle ${Date.now()}`;
  for (const touch of [false, true]) {
    const context = await touchContext(browser, 810, 1080, touch);
    const page = await context.newPage();
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(touch);
    const { doc, db, row, rowTitle } = await setup(page, title);
    const all: Record<string, string> = {};
    let sidebarCount = 0;
    await page.goto(`/#page=${doc.id}`);
    await expect(page.locator(".ProseMirror li[data-checked]").first()).toBeVisible({ timeout: 30_000 });
    // Check each visible sidebar control on each screen.
    const checkSidebar = async () => {
      for (const selector of [".sidebar-account > button", ".main-nav > button", ".nav-section-title > *", ".sidebar-tools > button"]) {
        const dimensions = await page.locator(selector).evaluateAll((elements) => elements.map((el) => {
          const r = el.getBoundingClientRect();
          return { width: r.width, height: r.height };
        }).filter((r) => r.width > 0 && r.height > 0));
        expect(dimensions.length, `${selector} must be present`).toBeGreaterThan(0);
        sidebarCount += dimensions.length;
        for (const { width, height } of dimensions) {
          if (touch) {
            expect(width, `${selector} touch width`).toBeGreaterThanOrEqual(44);
            expect(height, `${selector} touch height`).toBeGreaterThanOrEqual(44);
          } else {
            expect(height, `${selector} mouse height`).toBeLessThanOrEqual(32);
          }
        }
      }
      // Tree rows remain dense: the hit-area test checks their neighbours.
      const rows = await page.locator(".page-nav").evaluateAll((elements) => elements.map((el) => el.getBoundingClientRect().height).filter((height) => height > 0));
      expect(rows.length, "page tree rows must be present").toBeGreaterThan(0);
      sidebarCount += rows.length;
      for (const height of rows) {
        expect(height).toBeGreaterThanOrEqual(29);
        expect(height).toBeLessThanOrEqual(touch ? 44 : 32);
      }
    };
    await checkSidebar();
    Object.assign(all, await drawnSizes(page));
    await page.goto(`/#page=${db.id}`);
    await expect(page.locator(".data-table").getByText(rowTitle, { exact: true }).first()).toBeVisible();
    // The mouse toolbar uses compact icon-only chips; coarse pointers show
    // their labels and are checked for reachable areas in measureScreens.
    await checkSidebar();
    let chipCount = 0;
    const checkChips = async () => {
      const chips = page.locator(".database-toolbar button.toolbar-chip:not(.active)");
      const boxes = await chips.evaluateAll((elements) => elements.map((el) => {
        const r = el.getBoundingClientRect();
        return { width: r.width, height: r.height };
      }).filter((r) => r.width > 0 && r.height > 0));
      expect(boxes.length).toBeGreaterThan(0);
      chipCount += boxes.length;
      const newRows = await page.locator(".data-table .new-record").evaluateAll((elements) => elements.map((el) => el.getBoundingClientRect().height).filter((height) => height > 0));
      expect(newRows.length, "new record control must be present").toBeGreaterThan(0);
      chipCount += newRows.length;
      if (!touch) for (const height of newRows) expect(height).toBeLessThanOrEqual(33);
      if (touch) {
        const small = await smallTargets(page, ".database-toolbar", true);
        expect(small, JSON.stringify(small)).toEqual([]);
        const tableSmall = await smallTargets(page, ".data-table", true);
        expect(tableSmall, JSON.stringify(tableSmall)).toEqual([]);
      }
      if (!touch) for (const box of boxes) {
        expect(box.width).toBeLessThanOrEqual(28);
        expect(box.height).toBeLessThanOrEqual(28);
      }
    };
    await checkChips();
    for (const [key, value] of Object.entries(await drawnSizes(page))) all[`database ${key}`] = value;
    await page.goto(`/#page=${db.id}&row=${row.id}`);
    await expect(page.getByRole("dialog", { name: "Eintrag", exact: true })).toBeVisible();
    await animationsDone(page);
    await checkSidebar();
    await checkChips();
    for (const [key, value] of Object.entries(await drawnSizes(page))) all[`record ${key}`] = value;
    sizes.push(all);
    separatelyChecked.push(sidebarCount + chipCount);
    await context.close();
  }
  const [mouse, finger] = sizes;
  const both = Object.keys(mouse).filter((key) => key in finger);
  // Enough of them found on both (a renamed class would make this pass empty).
  expect(both.length + Math.min(...separatelyChecked)).toBeGreaterThan(60);
  // Sizes are rounded to whole pixels: a text box can land 1 px apart.
  const same = (a: string, b: string) => {
    const [aw, ah] = a.split("×").map(Number),
      [bw, bh] = b.split("×").map(Number);
    return Math.abs(aw - bw) <= 1 && Math.abs(ah - bh) <= 1;
  };
  const differing = both.filter((key) => !same(mouse[key], finger[key])).map((key) => `${key}: ${mouse[key]} with a mouse, ${finger[key]} on touch`);
  expect(differing, differing.join("\n")).toEqual([]);
});
