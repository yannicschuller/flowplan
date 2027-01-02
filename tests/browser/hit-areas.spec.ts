import { test, expect, type Browser, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { reachOf } from "./hit-reach";
import { openShare } from "./page-top-bar";
import { press } from "./phone-bar";
import { boardInsert } from "./whiteboard-ui";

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
  { selector: ".ProseMirror a, .read-only-document a, p a, li > a:not([class]), small a, .inbox-line.formatted :is(a, .mention)", reason: "links and mentions inside running text: the line height is the text's" },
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
async function smallTargets(page: Page, scope = "body", dense = false): Promise<Small[]> {
  return page.evaluate(
    async ({ scope, selector, allowed, min, dense, seam, fields }) => {
      const root = document.querySelector(scope);
      if (!root) return [{ name: `missing scope ${scope}`, width: 0, height: 0 }];
      const name = (el: Element) => {
        const label = (el.getAttribute("aria-label") || (el as HTMLElement).innerText?.trim().slice(0, 30) || el.getAttribute("title") || "").replace(/\s+/g, " ");
        const cls = typeof el.className === "string" && el.className ? `.${el.className.trim().split(/\s+/).join(".")}` : "";
        return `${el.tagName.toLowerCase()}${cls} "${label}"`;
      };
      const visible = (el: HTMLElement) => {
        if (el.closest('[aria-hidden="true"], [inert], [hidden]')) return false;
        // A disabled control (Vorwärts without a page to go to) is no target.
        if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") return false;
        const style = getComputedStyle(el);
        return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0.05 && style.pointerEvents !== "none";
      };
      const out: { name: string; width: number; height: number }[] = [];
      const seen = new Set<Element>();
      const list = [...root.querySelectorAll<HTMLElement>(selector)].filter((el) => !allowed.some((a) => el.matches(a)));
      for (const el of list) {
        if (seen.has(el) || !visible(el)) continue;
        seen.add(el);
        // From the start of sideways scrolling lists (a table scrolled to
        // its end lets its sticky first column slide over the selection).
        for (let p = el.parentElement; p; p = p.parentElement) if (p.scrollLeft) p.scrollLeft = 0;
        el.scrollIntoView({ block: "center", inline: "nearest" });
        // Two frames: a sidebar row that scrolls into view is drawn only
        // after the first one (content-visibility, app/globals.css).
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        const cx = r.left + r.width / 2,
          cy = r.top + r.height / 2;
        // Only what is on the screen at all.
        if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) continue;
        const labels = [...((el as HTMLInputElement).labels || [])];
        const owns = (t: Element | null) => !!t && (t === el || el.contains(t) || labels.some((l) => l.contains(t)));
        const hit = (x: number, y: number) => x < 0 || y < 0 || x >= innerWidth || y >= innerHeight || owns(document.elementFromPoint(x, y));
        // Covered by something else at its middle: not a target now.
        if (!owns(document.elementFromPoint(cx, cy))) continue;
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
      return out;
    },
    { scope, selector: INTERACTIVE, allowed: [...ALLOWED, ...(dense ? ALLOWED_DENSE : [])].map((a) => a.selector), min: MIN, dense, seam: SEAM, fields: NEIGHBOURS },
  );
}

// `title`: the database's (the drawn sizes' comparison passes one for both runs).
async function setup(page: Page, title = `Tabelle ${Date.now()}`) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  // The welcome page has headings, a link and a task list.
  const doc = (boot.pages as { id: string; kind: string; title: string }[]).find((p) => p.kind === "document" && /Willkommen|Welcome/.test(p.title))!;
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title });
  const row = await command({ action: "row.create", pageId: db.id, cells: { title: "Angebot schreiben" } });
  // A favourite in the sidebar, as specs before this one may leave it.
  await command({ action: "favorite.row", pageId: db.id, rowId: row.id, value: true });
  return { doc, db, row };
}

// A saved page template with seven page properties of different types
// (#653); `cleanup` removes the properties again.
async function templateWithProperties(page: Page) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const command = async (data: Record<string, unknown>) => {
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
  const values: Record<string, unknown> = {};
  for (const [name, type, options] of kinds) {
    const { id } = await command({ action: "property.save", workspaceId: boot.workspace.id, name: `${name} ${stamp}`, type, ...(options ? { options } : {}) });
    ids.push(id);
    values[id] = type === "number" ? 1 : type === "select" ? "Anfrage" : type === "multiselect" ? ["A"] : type === "date" ? "2026-12-01" : type === "checkbox" ? true : type === "person" ? boot.user.id : "ACME";
  }
  const source = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Vorlage ${stamp}` });
  await command({ action: "page.properties", pageId: source.id, values });
  const template = await command({ action: "template.save", pageId: source.id, name: `Vorlage ${stamp}` });
  return {
    id: template.id as string,
    cleanup: async () => {
      for (const propertyId of ids) await command({ action: "property.delete", workspaceId: boot.workspace.id, propertyId });
    },
  };
}

const report = (screen: string, small: Small[]) => small.map((s) => `${screen}: ${s.name} ${s.width}×${s.height}`);

// The app's screens one after another; on a phone the navigation drawer as
// well (wider screens show the sidebar beside the page, measured with it).
async function measureScreens(page: Page, prefix = "") {
  const { doc, db, row } = await setup(page);
  const found: string[] = [];
  const phone = (page.viewportSize()?.width ?? 0) < 768;
  const dense = !phone;

  await page.goto("/#home");
  await expect(page.locator(".home-grid")).toBeVisible();
  found.push(...report(`${prefix}home`, await smallTargets(page, "body", dense)));

  await page.goto(`/#page=${doc.id}`);
  await expect(page.locator('.ProseMirror li[data-checked]').first()).toBeVisible({ timeout: 30_000 }); // The first editor of the session.
  found.push(...report(`${prefix}document`, await smallTargets(page, "body", dense)));

  await page.goto(`/#page=${db.id}`);
  await expect(page.getByText("Angebot schreiben").first()).toBeVisible();
  found.push(...report(`${prefix}database`, await smallTargets(page, "body", dense)));

  await page.goto(`/#page=${db.id}&row=${row.id}`);
  const record = page.getByRole("dialog", { name: /^Eintrag „/ });
  await expect(record).toBeVisible();
  // The formatting tools above the record's text come with its editor.
  await expect(record.locator(".editor-toolbar")).toBeAttached();
  await page.waitForTimeout(400);
  found.push(...report(`${prefix}record`, await smallTargets(page, '[role="dialog"]', dense)));
  await page.keyboard.press("Escape");

  await page.goto("/#settings");
  await expect(page.locator(".sv-side-home a:visible").first()).toBeVisible();
  found.push(...report(`${prefix}settings`, await smallTargets(page, "body", dense)));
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
    await page.waitForTimeout(300);
    found.push(...report(`${prefix}new page with property values`, await smallTargets(page, '[role="dialog"]', dense)));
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
  test.setTimeout(180_000);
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
  test(`touch targets are at least 44 × 44 px on ${viewport.name}`, async ({ browser }, info) => {
    test.skip(info.project.name !== "mobile", "The test sets its own viewport; once is enough.");
    test.setTimeout(240_000);
    const context = await touchContext(browser, viewport.width, viewport.height);
    const page = await context.newPage();
    const found = await measureScreens(page, `${viewport.width} px ${viewport.width > viewport.height ? "landscape" : "portrait"} `);
    await context.close();
    expect(found, found.join("\n")).toEqual([]);
  });
}

// … with the sizes as drawn: what the areas reach out from is as large on
// a touch screen as with a mouse, at the iPad's width (#681). (Touch screens
// show a page's tools in the tree and a space's beside its name all the
// time, so both names are shorter there; a table's "+" fills its header
// cell, and a record's "Eigenschaften" is 36 px high: all as before.)
const DRAWN = [
  ".sidebar-top > *",
  ".main-nav > button",
  ".nav-section-title > :not(.space-toggle)",
  ".sidebar .ui-section-header > *",
  ".page-nav",
  ".add-space",
  ".sidebar-tools > button",
  ".history-nav > button",
  ".breadcrumb-link",
  ".page-top-actions > *",
  ".editor-toolbar > button",
  ".database-tabs > *",
  ".toolbar-chip",
  ".toolbar-right > *",
  ".configurable-table th:not(.add-property) > button",
  ".column-calculation",
  ".data-table .new-record",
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
test("switches, arrows and info buttons reach 44 × 44 px on a phone", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "A phone's touch targets.");
  test.setTimeout(120_000);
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
  await check(cards.locator(".switch").first(), "switch", "40×24");
  await check(cards.locator(".feature-card-more").first(), "arrow", "40×40");

  // A page of its own, not published yet.
  const headers = { origin: process.env.TEST_BASE_URL || "http://127.0.0.1:3000" };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await page.request.post("/api/command", { headers, data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title: `Teilen ${Date.now()}` } });
  await page.goto(`/#page=${(await created.json()).id}`);
  await expect(page.locator(".ProseMirror").first()).toBeVisible({ timeout: 30_000 });
  await openShare(page);
  const dialog = page.getByRole("dialog", { name: "Seite teilen" });
  await dialog.getByRole("tab", { name: "Web" }).click();
  await dialog.getByRole("switch", { name: "Im Web veröffentlichen" }).click();
  const hints = dialog.locator(".sh-hint").filter({ visible: true });
  await expect(hints.first()).toBeVisible();
  // The sheet has slid in.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  for (const hint of await hints.all()) await check(hint, "info button", "22×22");
});

// #2029: the small controls of dialogs, tables, meetings, surveys and the chat.
async function command(page: Page, data: Record<string, unknown>) {
  const response = await page.request.post("/api/command", { headers: { origin }, data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}
test("icons, colours, table handles and a meeting's people reach 44 × 44 px on a phone", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "A phone's touch targets.");
  test.setTimeout(150_000);
  await setup(page);
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const { id } = await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title: `Finger ${Date.now()}` });
  await command(page, { action: "comment.create", pageId: id, body: "Passt so" });
  await command(page, { action: "page.update", pageId: id, patch: { cover: "#cdded8" } });
  const meeting = randomUUID();
  await page.route(`**/api/meetings/${meeting}`, (r) =>
    r.fulfill({ json: { id: meeting, status: "done", error: null, durationMs: 60_000, sessions: [], audio: [], audioUntil: null, summarizedAt: null, consentRequired: false, transcription: true } }),
  );
  await page.route("**/api/meetings/settings?*", (r) => r.fulfill({ json: { consentRequired: false, consentText: "", defaultConsentText: "", transcription: true } }));
  await page.goto(`/#page=${id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await editor.evaluate(
    (el, html) => (el as HTMLElement & { editor: { commands: { insertContent: (html: string) => boolean } } }).editor.commands.insertContent(html),
    "<table><tbody><tr><th><p>Aufgabe</p></th><th><p>Wer</p></th></tr><tr><td><p>Planen</p></td><td><p>Anna</p></td></tr><tr><td><p>Bauen</p></td><td><p>Ben</p></td></tr></tbody></table>" +
      `<div data-meeting="${meeting}" data-meeting-title="Runde" data-meeting-date="2026-11-11" data-meeting-attendees='[{"name":"Gast Grace"},{"name":"Gast Gustav"}]' class="meeting-block"><p class="meeting-title">Runde</p><div class="meeting-parts"><div data-meeting-part="agenda"><p>Budget</p></div></div></div><p></p>`,
  );
  const found: string[] = [];
  // A comment's reaction, edit and delete, side by side.
  const comments = page.locator(".topbar .comments-button");
  await comments.tap();
  await expect(page.locator(".comments-panel .page-comment-actions .icon-button")).toHaveCount(3);
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  found.push(...report("comment", await smallTargets(page, ".comments-panel .page-comment-actions")));
  await comments.tap();
  await expect(page.locator(".comments-panel")).toHaveCount(0);
  await expect(page.locator(".meeting-person button")).toHaveCount(2);
  found.push(...report("meeting", await smallTargets(page, ".meeting-meta")), ...report("meeting", await smallTargets(page, ".meeting-tabs")));

  await editor.locator("td", { hasText: "Ben" }).tap();
  const handles = page.locator(".table-handle");
  await expect(handles).toHaveCount(2);
  for (const handle of await handles.all()) {
    const { width, height } = await handle.evaluate(reachOf);
    expect(Math.min(width, height), `${await handle.getAttribute("aria-label")}: ${width} × ${height}`).toBeGreaterThanOrEqual(43);
  }

  await page.getByTitle("Seitensymbol ändern").click();
  const dialog = page.getByRole("dialog", { name: "Seitensymbol" });
  await press(dialog.getByRole("tab", { name: "Symbole" }));
  await expect(dialog.locator(".icon-color").first()).toBeVisible();
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  found.push(...report("icons", await smallTargets(page, ".icon-tabs")), ...report("icons", await smallTargets(page, ".icon-colors")));
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // The ordinary buttons of a dialog.
  await page.getByRole("button", { name: "Cover ändern", exact: true }).tap();
  await page.getByRole("dialog", { name: "Cover auswählen" }).getByRole("button", { name: "Zeichnen", exact: true }).tap();
  await expect(page.getByRole("dialog", { name: "Cover zeichnen" })).toBeVisible();
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  found.push(...report("dialog", await smallTargets(page, ".cover-draw .modal-actions")));
  expect(found, found.join("\n")).toEqual([]);
});

test("a whiteboard's stamps, shape sets and icon colours reach 44 × 44 px on a phone, the shape library cuts no name", async ({ page, browserName }, info) => {
  test.skip(info.project.name !== "mobile", "A phone's touch targets.");
  test.setTimeout(90_000);
  await setup(page);
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const { id } = await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "whiteboard", title: `Stempel ${Date.now()}` });
  await page.goto(`/#page=${id}`);
  const board = page.locator(".whiteboard");
  await boardInsert(board, "Stempel");
  await expect(board.locator(".wb-stamp-choice").first()).toBeVisible();
  const still = () => page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  await still();
  const found = report("stamps", await smallTargets(page, ".wb-shape-menu"));
  await board.getByRole("button", { name: "Form", exact: true }).tap();
  await board.getByRole("menuitem", { name: "Weitere Formen …" }).tap();
  const names = page.locator(".wb-lib-shape span");
  await expect(names.first()).toBeVisible();
  expect(await names.evaluateAll((all) => all.filter((el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight + 1).map((el) => el.textContent))).toEqual([]);
  await still();
  found.push(...report("shape sets", await smallTargets(page, ".wb-lib-sets")));
  await page.keyboard.press("Escape");
  await expect(page.locator(".wb-lib-sets")).toHaveCount(0);

  await boardInsert(board, "Bilder und Symbole suchen");
  await press(page.getByRole("dialog", { name: "Bilder und Symbole" }).getByRole("tab", { name: "Symbole" }));
  await expect(page.locator(".wb-icon-colors button").first()).toBeVisible();
  await still();
  found.push(...report("icon colours", await smallTargets(page, ".wb-icon-colors")));
  expect(found, found.join("\n")).toEqual([]);
  // In a contrast theme a colour to choose stays that colour.
  if (browserName !== "chromium") return;
  await page.emulateMedia({ forcedColors: "active" });
  await expect(page.locator(".wb-icon-colors button").first()).toHaveCSS("forced-color-adjust", "none");
});

test("a notebook's table of contents and search reach 44 × 44 px on a phone", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "A phone's touch targets.");
  test.setTimeout(90_000);
  await setup(page);
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const { id } = await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "notebook", title: `Inhalt ${Date.now()}` });
  const { notebook } = await (await page.request.get(`/api/pages/${id}`)).json();
  const sheetId = notebook.sheets[0].id as string;
  await command(page, { action: "notebook.sheet.meta", pageId: id, sheetIds: [sheetId], title: "Zellteilung" });
  const title = "Zellteilung und Zellatmung";
  for (const level of [0, 1, 2]) await command(page, { action: "notebook.outline.add", pageId: id, sheetId, title: `${title} ${level}`, level });
  await page.goto(`/#page=${id}`);
  await expect(page.locator(".notebook-sheet")).toHaveCount(1, { timeout: 30_000 });
  await page.getByRole("button", { name: "Alle Blätter und Inhalt" }).tap();
  const overview = page.getByRole("dialog", { name: "Blattübersicht" });
  const search = overview.getByRole("searchbox", { name: "Im Notizbuch suchen" });
  await search.fill("Zellteilung");
  await expect(overview.getByText("1 von 1")).toBeVisible();
  expect((await search.boundingBox())!.height).toBeGreaterThanOrEqual(43);
  const found = report("search", await smallTargets(page, ".notebook-search-count"));
  await press(overview.getByRole("tab", { name: "Inhalt" }));
  const titles = overview.locator(".notebook-outline-title");
  await expect(titles).toHaveCount(3);
  found.push(...report("contents", await smallTargets(page, ".notebook-outline")));
  expect(found, found.join("\n")).toEqual([]);
  // The tools leave the title its room, also on the lowest level.
  expect(await titles.evaluateAll((all) => all.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent))).toEqual([]);
});

test("a survey, the sign-in page and the chat reach 44 × 44 px on a phone", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "mobile", "A phone's touch targets.");
  test.setTimeout(180_000);
  await setup(page);
  const found: string[] = [];
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const survey = await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", starterTemplate: "survey", title: `Umfrage ${Date.now()}` });
  await page.goto(`/#page=${survey.id}`);
  await page.getByRole("button", { name: "Umfrage bearbeiten" }).click();
  const builder = page.getByRole("dialog");
  await expect(builder.locator(".survey-outline li").first()).toBeVisible();
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  found.push(...report("survey builder", await smallTargets(page, ".survey-outline ol")));
  await builder.getByRole("tab", { name: "Einstellungen" }).click();
  await expect(builder.locator(".survey-accents")).toBeVisible();
  found.push(...report("survey settings", await smallTargets(page, ".survey-accents")));
  await builder.getByRole("tab", { name: "Teilen" }).click();
  // Open to someone without an account, and saved before they come.
  for (const name of ["Umfrage ist geöffnet", "Öffentlich", "Anonym"]) {
    const saved = page.waitForResponse((r) => r.url().endsWith("/api/command") && !!r.request().postData()?.includes("form.update"));
    await builder.getByLabel(name).check();
    expect((await saved).ok(), name).toBe(true);
  }
  const link = builder.getByLabel("Link zur Umfrage");
  await expect(link).toHaveValue(/\/forms\//);
  const url = await link.inputValue();

  // Without an account: 0 to 10 in two rows, and the footer under "Anmelden".
  const visitor = await touchContext(browser, 390, 844);
  const guest = await visitor.newPage();
  await guest.goto(url);
  await guest.getByRole("button", { name: /Los geht/ }).click();
  await expect(guest.locator(".survey-scale.nps button")).toHaveCount(11);
  found.push(...report("public survey", await smallTargets(guest, ".survey-scale.nps")));
  await guest.goto(`${origin}/login`);
  await expect(guest.locator(".login-footer")).toBeVisible();
  found.push(...report("sign-in", await smallTargets(guest, ".login-footer")));
  await visitor.close();

  const { id: workspaceId } = await command(page, { action: "workspace.create", name: "Chat für Finger" });
  await command(page, { action: "workspace.modules", workspaceId, turnOn: ["chat"] });
  const { channels } = await (await page.request.get(`/api/chat/channels?workspace=${workspaceId}`)).json();
  const general = channels.find((c: { general: boolean }) => c.general).id;
  await page.goto(`/#chat/${general}`);
  await expect(page.locator(".chat-composer textarea").first()).toBeEnabled({ timeout: 60_000 });
  found.push(...report("chat", await smallTargets(page, ".chat-header")), ...report("chat", await smallTargets(page, ".chat-composer-bar")));
  // Still one row: the tools that do not fit scroll sideways.
  expect((await page.locator(".chat-composer-bar").boundingBox())!.height).toBeLessThan(60);

  // #2081: a message's reactions, the emojis to choose from, and the × of a
  // picture and a file before sending. The picture itself still opens.
  const messageId = randomUUID();
  await command(page, { action: "chat.send", channelId: general, messageId, text: "Wer bringt Kaffee mit?" });
  for (const emoji of ["👍", "❤️", "🎉", "😄", "👀", "✅", "🙏"]) await command(page, { action: "chat.react", messageId, emoji, on: true });
  const message = page.locator("[data-chat-message]").filter({ hasText: "Kaffee" });
  await expect(message.locator(".reaction-button")).toHaveCount(7, { timeout: 30_000 });
  found.push(...report("reactions", await smallTargets(page, ".reactions")));
  for (const smiley of [message.getByRole("button", { name: "Reaktion hinzufügen" }), message.getByRole("button", { name: "Reagieren", exact: true })]) {
    // The tools come with a press on the message.
    await message.locator(".chat-message-text").tap();
    await smiley.tap();
    const picker = message.getByRole("group", { name: "Emoji wählen" });
    await expect(picker).toBeVisible();
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
    const box = (await picker.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    for (const emoji of await picker.getByRole("button").all()) {
      const { width, height } = await emoji.evaluate(reachOf);
      expect(Math.min(width, height), `${await emoji.getAttribute("aria-label")}: ${width} × ${height}`).toBeGreaterThanOrEqual(43);
    }
    await smiley.tap();
    await expect(picker).toHaveCount(0);
  }
  await page.locator(".chat-composer textarea").first().evaluate((el) => {
    const data = new DataTransfer();
    const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
    for (const name of ["eins.png", "zwei.png"]) data.items.add(new File([png], name, { type: "image/png" }));
    data.items.add(new File(["Text"], "notiz.txt", { type: "text/plain" }));
    el.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  const attached = page.locator(".chat-composer-files");
  await expect(attached.getByRole("button", { name: /entfernen$/ })).toHaveCount(3, { timeout: 30_000 });
  for (const target of [...(await attached.getByRole("button", { name: /entfernen$/ }).all()), ...(await attached.getByRole("link").all())]) {
    const { width, height } = await target.evaluate(reachOf);
    expect(Math.min(width, height), `${await target.getAttribute("aria-label")}: ${width} × ${height}`).toBeGreaterThanOrEqual(43);
  }
  expect(found, found.join("\n")).toEqual([]);
});

// #2099: the ✕ that takes a tag, an option or a saved view away, drawn as
// small as it was. Its area covers neither the tag's own link nor the next
// chip's ✕, and nothing gets wider than the screen for it.
test("the ✕ of a tag, an option and a saved view reaches 44 × 44 px on touch screens", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "mobile", "Touch targets; the iPad's width has a context of its own.");
  test.setTimeout(180_000);
  const { db, row } = await setup(page);
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const where = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  const check = async (removes: Locator, count: number, drawn: string) => {
    await expect(removes).toHaveCount(count);
    for (const remove of await removes.all()) {
      const name = await remove.getAttribute("aria-label");
      const measured = await remove.evaluate(reachOf);
      expect(measured.drawn, `${name}`).toBe(drawn);
      expect(Math.min(measured.width, measured.height), `${name}: ${measured.width} × ${measured.height}`).toBeGreaterThanOrEqual(43);
    }
  };

  // A page's tags: one of a single letter, one too long for the line.
  const tags = ["A", "Küche", "Renovierung", "Bad", "Ein Tag mit einem sehr langen Namen, der gekürzt wird", "Zu", "Garten"];
  const { id } = await command(page, { action: "page.create", ...where, kind: "document", title: `Tags für Finger ${Date.now()}` });
  await command(page, { action: "page.properties", pageId: id, addTags: tags });
  await command(page, { action: "page.collapseProperties", pageId: id, collapsed: false });
  const tablet = await touchContext(browser, 810, 1080);
  const wide = await tablet.newPage();
  await wide.request.post(`${origin}/api/auth/demo`, { headers: { origin } });
  for (const at of [wide, page]) {
    await at.goto(`${origin}/#page=${id}`);
    const bar = at.getByRole("region", { name: "Tags und Eigenschaften" });
    await expect(bar).toBeVisible({ timeout: 30_000 });
    const removes = bar.locator(".page-tag-remove");
    await check(removes, tags.length, "24×24");
    // The links to the tags' pages: large enough for the shortest name too,
    // and hit from one end to where the ✕ begins (its round edge lies over
    // the last two pixels).
    const small = await bar.locator("button.page-tag-name").evaluateAll((names) => names.map((name) => name.getBoundingClientRect()).filter((r) => r.width < 25 || r.height < 24).length);
    expect(small).toBe(0);
    const covered = await bar.locator("button.page-tag-name").evaluateAll((names) =>
      names
        .filter((name) => {
          name.scrollIntoView({ block: "center" });
          const r = name.getBoundingClientRect();
          return [r.left + 2, r.left + r.width / 2, r.right - 4].some((x) => !name.contains(document.elementFromPoint(x, r.top + r.height / 2)));
        })
        .map((name) => name.textContent),
    );
    expect(covered).toEqual([]);
    expect(await removes.evaluateAll((all) => all.filter((el) => el.getBoundingClientRect().right + 20 > innerWidth).length)).toBe(0);
    expect(await at.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await tablet.close();
  // A tap beside the ✕ takes its tag away, one on a name opens that tag.
  const bar = page.getByRole("region", { name: "Tags und Eigenschaften" });
  const kitchen = bar.getByRole("button", { name: "Tag Küche entfernen", exact: true });
  const box = (await kitchen.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width + 12, box.y + box.height / 2);
  await expect(kitchen).toHaveCount(0);
  await expect(bar.locator(".page-tag-remove")).toHaveCount(tags.length - 1);
  await bar.getByRole("button", { name: "Garten", exact: true }).tap();
  await expect(page).toHaveURL(/#tags\//);

  // A record's options, above the search in its sheet.
  const options = ["Rot", "Blau", "Dunkelgrün", "Hellgelb", "Orange", "A", "Violett"];
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  const { database } = await read();
  await command(page, {
    action: "database.update",
    pageId: db.id,
    version: database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "labels", name: "Labels", type: "multiselect", options },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const { version } = ((await read()).rows as { id: string; version: number }[]).find((r) => r.id === row.id)!;
  await command(page, { action: "row.update", pageId: db.id, rowId: row.id, version, cells: { labels: options } });
  await page.goto(`/#page=${db.id}&row=${row.id}`);
  await page.getByRole("dialog", { name: /^Eintrag „/ }).getByRole("button", { name: /^Labels: .*, ändern$/ }).click();
  const chosen = page.getByRole("group", { name: "Gewählt: Labels" });
  await expect(chosen).toBeVisible();
  // A tap that only tries waits until the sheet has come up and stands still.
  await chosen.locator(".page-tag-remove").first().tap({ trial: true });
  await check(chosen.locator(".page-tag-remove"), options.length, "24×24");

  // The saved views of "Meine Aufgaben".
  const views: string[] = [];
  for (const name of ["Kurz", "Alles vom Umbau"]) views.push((await command(page, { action: "recordView.save", workspaceId: boot.workspace.id, name: `${name} ${db.id.slice(0, 6)}`, filter: {} })).id);
  await page.goto("about:blank");
  await page.goto("/#tasks");
  await check(page.getByRole("button", { name: new RegExp(`^Ansicht .* ${db.id.slice(0, 6)} löschen$`) }), 2, "40×40");
  for (const viewId of views) await command(page, { action: "recordView.delete", viewId });
  const known = (await (await page.request.get(`/api/tags?workspace=${boot.workspace.id}`)).json()).tags as { id: string; name: string }[];
  for (const tag of known.filter((tag) => tags.includes(tag.name))) await command(page, { action: "tag.delete", workspaceId: boot.workspace.id, tagId: tag.id });
  await command(page, { action: "page.delete", pageId: id });
});

// #2081: links in lists – a sub-space's pages, sub-pages, a day's appointments.
test("the lists of sub-spaces and sub-pages and a journal day's bar reach 44 × 44 px on a phone", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "A phone's touch targets.");
  test.setTimeout(150_000);
  await setup(page);
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const workspaceId = boot.workspace.id as string;
  const spaceId = boot.spaces[0].id as string;
  const found: string[] = [];

  // A sub-space with pages (one title shorter than a finger is wide), one of
  // them pinned, and a sub-space of its own.
  const { id: handbook } = await command(page, { action: "space.create", workspaceId, name: "Handbuch", parentId: spaceId });
  const { id: inner } = await command(page, { action: "space.create", workspaceId, name: "Technik", parentId: handbook });
  const ids: string[] = [];
  for (const title of ["IT", "Urlaub", "Onboarding"]) ids.push((await command(page, { action: "page.create", workspaceId, spaceId: handbook, kind: "document", title })).id);
  for (const title of ["VPN", "Drucker einrichten"]) await command(page, { action: "page.create", workspaceId, spaceId: inner, kind: "document", title });
  await command(page, { action: "space.overview", workspaceId, spaceId: handbook, pinned: [ids[2]] });
  await page.goto(`/#space/${handbook}`);
  await expect(page.locator(".subspace-page-list .subspace-link")).toHaveCount(2, { timeout: 30_000 });
  await expect(page.locator(".subspace-card .subspace-link")).toHaveCount(2);
  await expect(page.locator(".subspace-recent .subspace-link").first()).toBeVisible();
  for (const scope of [".subspace-pinned", ".subspace-wiki"]) found.push(...report("sub-space", await smallTargets(page, scope)));
  await page.getByRole("button", { name: "Liste", exact: true }).tap();
  await expect(page.locator(".subspace-table .subspace-link")).toHaveCount(4);
  found.push(...report("sub-space as a list", await smallTargets(page, ".subspace-table")));

  // Sub-pages of a page and of a record.
  await command(page, { action: "page.create", workspaceId, spaceId: handbook, parentId: ids[0], kind: "document", title: "Zugänge" });
  await page.goto(`/#page=${ids[0]}`);
  await expect(page.locator(".subpages").getByRole("button", { name: "Zugänge" })).toBeVisible({ timeout: 30_000 });
  found.push(...report("sub-pages", await smallTargets(page, ".subpages")));
  const db = await command(page, { action: "page.create", workspaceId, spaceId, kind: "database", databaseKind: "empty", title: "Projekte" });
  const row = await command(page, { action: "row.create", pageId: db.id, cells: { title: "Relaunch" } });
  await command(page, { action: "page.create", workspaceId, spaceId, parentId: db.id, parentRowId: row.id, kind: "document", title: "Besprechung" });
  await page.goto(`/#page=${db.id}&row=${row.id}`);
  await expect(page.locator(".record-subpages .record-subpage")).toHaveCount(1, { timeout: 30_000 });
  found.push(...report("sub-pages of a record", await smallTargets(page, ".record-subpages")));

  // A journal day with trackers, a place on the map and two appointments.
  const journal = await command(page, { action: "page.create", workspaceId, spaceId, kind: "journal", title: "Tagebuch" });
  await command(page, {
    action: "journal.settings",
    pageId: journal.id,
    trackers: [
      { id: "mood", name: "Stimmung", kind: "mood" },
      { id: "sport", name: "Sport", kind: "check" },
    ],
  });
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const { dayId } = await command(page, { action: "journal.roll", workspaceId, pageId: journal.id, date: today, write: true });
  await command(page, { action: "journal.entry", pageId: dayId, entry: { place: "Hamburg", lat: 53.55, lon: 9.99 } });
  const calendar = await command(page, { action: "page.create", workspaceId, spaceId, kind: "database", title: "Termine" });
  await command(page, {
    action: "database.update",
    pageId: calendar.id,
    version: (await (await page.request.get(`/api/pages/${calendar.id}`)).json()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "start", name: "Datum", type: "date" },
    ],
    views: [{ id: "calendar", name: "Kalender", type: "calendar", filters: [], sorts: [], dateField: "start" }],
  });
  // Names of their own: the workspace is shared, and other runs leave appointments on today.
  const stamp = Date.now();
  for (const title of [`Zahnarzt ${stamp}`, `Designsystem dokumentieren und abstimmen ${stamp}`]) await command(page, { action: "row.create", pageId: calendar.id, cells: { title, start: today } });
  await page.goto(`/#page=${dayId}`);
  const bar = page.locator(".journal-daybar");
  const events = bar.locator(".journal-daybar-events li > a:not(.meeting-note-link)", { hasText: String(stamp) });
  await expect(events).toHaveCount(2, { timeout: 30_000 });
  await expect(bar.getByRole("link", { name: "Karte" })).toBeVisible();
  found.push(...report("day bar", await smallTargets(page, ".journal-daybar")));
  // (Links without a class in a list count as running text above.)
  for (const link of await events.all()) {
    const { width, height } = await link.evaluate(reachOf);
    expect(Math.min(width, height), `${await link.textContent()}: ${width} × ${height}`).toBeGreaterThanOrEqual(43);
  }
  expect(found, found.join("\n")).toEqual([]);
});

test("on a touch screen of desktop width the controls keep their drawn sizes", async ({ browser }, info) => {
  test.skip(info.project.name !== "mobile", "The test sets its own viewports.");
  test.setTimeout(180_000);
  const sizes: Record<string, string>[] = [];
  // One database title for both: its digits are drawn at their own widths
  // (proportional figures), and the record's name in the breadcrumb gets
  // what the database's leaves – two timestamps made it 1–2 px apart.
  const title = `Tabelle ${Date.now()}`;
  for (const touch of [false, true]) {
    const context = await touchContext(browser, 810, 1080, touch);
    const page = await context.newPage();
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(touch);
    const { doc, db, row } = await setup(page, title);
    const all: Record<string, string> = {};
    await page.goto(`/#page=${doc.id}`);
    await expect(page.locator(".ProseMirror li[data-checked]").first()).toBeVisible({ timeout: 30_000 });
    Object.assign(all, await drawnSizes(page));
    await page.goto(`/#page=${db.id}`);
    await expect(page.getByText("Angebot schreiben").first()).toBeVisible();
    for (const [key, value] of Object.entries(await drawnSizes(page))) all[`database ${key}`] = value;
    await page.goto(`/#page=${db.id}&row=${row.id}`);
    await expect(page.getByRole("dialog", { name: /^Eintrag „/ })).toBeVisible();
    await page.waitForTimeout(400);
    for (const [key, value] of Object.entries(await drawnSizes(page))) all[`record ${key}`] = value;
    sizes.push(all);
    await context.close();
  }
  const [mouse, finger] = sizes;
  const both = Object.keys(mouse).filter((key) => key in finger);
  // Enough of them found on both (a renamed class would make this pass empty).
  expect(both.length).toBeGreaterThan(60);
  // Sizes are rounded to whole pixels: a text box can land 1 px apart.
  const same = (a: string, b: string) => {
    const [aw, ah] = a.split("×").map(Number),
      [bw, bh] = b.split("×").map(Number);
    return Math.abs(aw - bw) <= 1 && Math.abs(ah - bh) <= 1;
  };
  const differing = both.filter((key) => !same(mouse[key], finger[key])).map((key) => `${key}: ${mouse[key]} with a mouse, ${finger[key]} on touch`);
  expect(differing, differing.join("\n")).toEqual([]);
});

// #2081: small controls of databases, tasks and the search.
test("a timeline's outline, a month's days, a related record and a search filter reach 44 × 44 px on a phone", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "A phone's touch targets.");
  test.setTimeout(150_000);
  // A fixed day: the month's days and the entry on one of them.
  await page.clock.setFixedTime(new Date("2031-03-12T10:00:00+01:00"));
  const { db } = await setup(page);
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const before = (await (await page.request.get(`/api/pages/${db.id}`)).json()).database;
  const view = { filters: [], sorts: [], dateField: "start" };
  await command(page, {
    action: "database.update",
    pageId: db.id,
    version: before.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "start", name: "Beginn", type: "date" },
      { id: "parent", name: "Übergeordnet", type: "relation", relationPage: db.id },
      { id: "about", name: "Gehört zu", type: "relation", relationPage: db.id },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
      { id: "who", name: "Person", type: "person" },
    ],
    views: [
      { ...view, id: "plan", name: "Plan", type: "timeline", timeline: { scale: "month", showWeekends: true, range: "fit", hierarchyField: "parent" } },
      { ...view, id: "month", name: "Monat", type: "calendar", calendar: { mode: "month", timeZone: "Europe/Berlin" } },
      { ...view, id: "board", name: "Board", type: "board", groupBy: "status" },
    ],
  });
  const title = `Ab ${Date.now()}`;
  const parent = await command(page, { action: "row.create", pageId: db.id, cells: { title: "Bau", start: "2031-03-12" } });
  const other = await command(page, { action: "row.create", pageId: db.id, cells: { title: "B", start: "2031-03-12", parent: [parent.id] } });
  // A task of mine without a date, which belongs to both.
  await command(page, { action: "row.create", pageId: db.id, cells: { title, status: "Offen", who: boot.user.id, about: [parent.id, other.id] } });
  const check = async (targets: Locator, count: number) => {
    for (const target of (await targets.all()).slice(0, count)) {
      const name = (await target.getAttribute("aria-label")) || (await target.innerText());
      const { width, height } = await target.evaluate(reachOf);
      expect(Math.min(width, height), `${name}: ${width} × ${height}`).toBeGreaterThanOrEqual(43);
    }
  };

  await page.goto(`/#page=${db.id}&view=plan`);
  const outline = page.locator(".timeline-outline-all button");
  await expect(outline).toHaveCount(2, { timeout: 30_000 });
  await check(outline, 2);

  await page.goto("about:blank");
  await page.goto(`/#page=${db.id}&view=month`);
  const days = page.locator(".calendar-grid.compact .calendar-day > button:first-child");
  await expect(days.first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.calendar-grid .calendar-day[data-day="2031-03-12"] .calendar-chip')).toHaveCount(2);
  await check(days, 42);

  // The two records a task belongs to, side by side.
  await page.goto("about:blank");
  await page.goto("/#tasks");
  const related = page.locator(".my-tasks-group li.my-record", { hasText: title }).locator(".my-task-props .relation-links a");
  await expect(related).toHaveCount(2, { timeout: 30_000 });
  await check(related, 2);

  // Two tags typed into the search.
  const tags = ["bdfgh", "cklmn"].map((t) => `${t}${Date.now().toString(36)}`);
  const ids: string[] = [];
  for (const name of tags) ids.push((await command(page, { action: "tag.save", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, name })).id);
  await page.goto("about:blank");
  await page.goto("/#home");
  const input = page.getByLabel("Suchen oder Befehl");
  await expect(async () => {
    if (!(await input.isVisible())) await page.keyboard.press("ControlOrMeta+k");
    await expect(input).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await input.fill(tags.map((name) => `#${name} `).join(""));
  const removes = page.locator(".search-token-remove");
  await expect(removes).toHaveCount(2);
  // The sheet has slid in; a search's spinner may still turn.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {}))));
  await check(removes, 2);
  await removes.first().tap();
  await expect(input).toHaveValue(new RegExp(`^#${tags[1]}`));
  for (const tagId of ids) await command(page, { action: "tag.delete", workspaceId: boot.workspace.id, tagId });
  await command(page, { action: "page.delete", pageId: db.id });
});
