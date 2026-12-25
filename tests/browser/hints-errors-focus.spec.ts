import { test, expect, type Page } from "@playwright/test";
import { ACTION_RESULTS } from "../../modules/ai/ui/ai-action-parts";
import { WRITER_ASK } from "../../modules/ai/ui/ai-writer-parts";
import { CAPTURE_HINT } from "../../modules/meetings/ui/meeting-parts";
import { sampleClasses } from "./colour-samples";
import { createdResult } from "../helpers/created-result";
import { menuLevel, searchPageMenu } from "./page-top-bar";

// Text sizes, error colours, focus rings and the "almost full" colour in
// light and dark (#748 #753 #754 #757 #758 #763 #766 #772, #739): the
// .small class is 12 px without touching the compound modifiers, the error
// surfaces take the danger tokens with 4.5:1, the borderless fields show a
// focus ring with the keyboard, the presentation's controls clear the
// bottom safe area, and the usage bars at 80 % take --warn (3:1 and more on
// their track).

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const create = async (title: string, kind: "document" | "database", extra: { databaseKind?: string } = {}) =>
    createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${title} ${Date.now()}`, kind, ...extra })).id;
  return { boot, command, create };
}

const setTheme = (page: Page, theme: "light" | "dark") =>
  page.evaluate((value) => {
    document.documentElement.dataset.theme = value;
  }, theme);

// Elements with the classes under test, appended to the running app (its
// style sheets loaded), measured and removed again. The AI actions' results
// are utilities (Tailwind): their classes come from ai-action-parts.ts.
async function probe(page: Page) {
  // The capture hint's classes (Tailwind unit U4+): its rule is a utility list now.
  return page.evaluate((c) => {
    const host = document.createElement("div");
    host.className = "s4b-probe";
    host.innerHTML = `
      <p class="muted small" id="p-small">Hinweis</p>
      <span class="avatar small" id="p-avatar">AB</span>
      <div class="empty-state small" id="p-empty">Leer</div>
      <p class="error" id="p-error">Fehler</p>
      <p class="${c.formError}" role="alert" id="p-form-error">Fehler</p>
      <p class="field-error" id="p-field-error">Fehler</p>
      <div class="usage-meter high"><div class="usage-meter-bar"><span id="p-meter"></span></div></div>
      <svg class="sv-ring high"><circle class="sv-ring-value" id="p-ring" r="4" cx="5" cy="5"></circle></svg>
      <div class="${c.ACTION_RESULTS}" id="p-results"><p>2 Aktionen ausgeführt.</p></div>
      <div class="meeting-record"><button class="button">A</button><span class="muted ${c.CAPTURE_HINT}" id="p-hint">Nur dein Mikrofon</span></div>
      <p class="${c.liveStatus}" aria-live="polite" id="p-live">Live</p>`;
    document.body.append(host);
    const rgb = (c: string) => {
      const m = c.match(/[\d.]+/g)!.map(Number);
      return [m[0], m[1], m[2]];
    };
    const lum = (c: string) => {
      const [r, g, b] = rgb(c).map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: string, b: string) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    const style = (id: string, pseudo?: string) => getComputedStyle(document.getElementById(id)!, pseudo);
    const root = getComputedStyle(document.documentElement);
    const token = (name: string) => {
      const el = document.createElement("i");
      el.style.color = `var(${name})`;
      host.append(el);
      const value = getComputedStyle(el).color;
      el.remove();
      return value;
    };
    const page = getComputedStyle(document.body).backgroundColor;
    const error = style("p-error");
    const result = {
      small: style("p-small").fontSize,
      textSm: root.getPropertyValue("--text-sm").trim(),
      avatar: style("p-avatar").fontSize,
      empty: style("p-empty").fontSize,
      errorContrast: contrast(error.color, error.backgroundColor),
      errorColor: error.color,
      errorBg: error.backgroundColor,
      danger: token("--danger"),
      dangerSoft: token("--danger-soft"),
      formError: style("p-form-error").color,
      formErrorContrast: contrast(style("p-form-error").color, page),
      fieldError: style("p-field-error").color,
      warn: token("--warn"),
      warnOnSurface: contrast(token("--warn"), token("--surface")),
      warnOnTrack: contrast(token("--warn"), token("--hover")),
      meter: style("p-meter").backgroundColor,
      // The fill of a <progress> is a pseudo-element without computed
      // style: the rules that paint it, read from the style sheets.
      progressFills: [...document.styleSheets].flatMap((sheet) => {
        try {
          // Into @layer and @media blocks: the fork wraps the legacy CSS in @layer legacy.
          const walk = (rules: CSSRuleList): string[] =>
            [...rules].flatMap((rule) =>
              rule instanceof CSSStyleRule
                ? /\.high progress::-(webkit-progress-value|moz-progress-bar)/.test(rule.selectorText) ? [rule.style.background] : []
                : rule instanceof CSSGroupingRule ? walk(rule.cssRules) : [],
            );
          return walk(sheet.cssRules);
        } catch {
          return [];
        }
      }),
      ring: style("p-ring").stroke,
      results: { display: style("p-results").display, color: getComputedStyle(document.querySelector("#p-results > p")!).color, size: getComputedStyle(document.querySelector("#p-results > p")!).fontSize },
      secondary: token("--secondary"),
      hint: { basis: style("p-hint").flexBasis, size: style("p-hint").fontSize },
      live: { color: style("p-live").color, size: style("p-live").fontSize },
    };
    host.remove();
    return result;
  }, {
    ACTION_RESULTS, CAPTURE_HINT,
    formError: sampleClasses("documents/ui/cover-picker", "form-error"),
    liveStatus: sampleClasses("publishing/ui/shared-interactions", "shared-live-status"),
  });
}

test("hint size, error colours, the almost-full colour and quiet status lines, light and dark", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Computed styles: one layout is enough.");
  await signIn(page);
  await page.goto("/#home");
  await expect(page.locator("aside.sidebar")).toBeVisible();
  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    const r = await probe(page);
    // #748: the class is the size of <small>; the modifiers keep theirs.
    expect(r.small, theme).toBe(r.textSm);
    expect(r.small).toBe("12px");
    expect(r.avatar).toBe("9px");
    expect(r.empty).toBe("14px");
    // #763: the box from the danger tokens, readable in both themes.
    expect(r.danger).toBe(theme === "light" ? "rgb(180, 35, 24)" : "rgb(255, 143, 150)");
    expect(r.dangerSoft).toBe(theme === "light" ? "rgb(253, 236, 234)" : "rgb(58, 34, 36)");
    expect(r.errorColor, theme).toBe(r.danger);
    expect(r.errorBg, theme).toBe(r.dangerSoft);
    expect(r.errorContrast, theme).toBeGreaterThanOrEqual(4.5);
    // #753, #763: the error lines in the danger colour.
    expect(r.formError, theme).toBe(r.danger);
    expect(r.fieldError, theme).toBe(r.danger);
    expect(r.formErrorContrast, theme).toBeGreaterThanOrEqual(4.5);
    // #739: every "high" bar and ring takes --warn, 3:1 on surface and track.
    expect(r.warn).toBe(theme === "light" ? "rgb(191, 106, 23)" : "rgb(232, 163, 90)");
    for (const value of [r.meter, r.ring]) expect(value, theme).toBe(r.warn);
    // The WebKit fills of ai-quota.css and settings-usage.css (Chromium
    // drops the -moz- rules it cannot parse).
    expect(r.progressFills.length).toBeGreaterThanOrEqual(2);
    for (const fill of r.progressFills) expect(fill).toBe("var(--warn)");
    expect(r.warnOnSurface, theme).toBeGreaterThanOrEqual(3);
    expect(r.warnOnTrack, theme).toBeGreaterThanOrEqual(3);
    // #754, #758, #766: quiet status lines and the hint on its own line.
    // The fork's desktop scale gives both --text-sm-plus and --text-md 14px.
    expect(r.secondary).toBe(theme === "light" ? "rgb(81, 79, 75)" : "rgb(196, 193, 189)");
    expect(r.results).toEqual({ display: "grid", color: r.secondary, size: "14px" });
    expect(r.live).toEqual({ color: r.secondary, size: "14px" });
    expect(r.hint).toEqual({ basis: "100%", size: "14px" });
  }
});

// The outline that shows the focus: a solid ring of at least 2 px in the
// accent colour.
async function ring(page: Page, selector: string) {
  return page.locator(selector).first().evaluate((el) => {
    const s = getComputedStyle(el);
    return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), color: s.outlineColor };
  });
}
const accent = (page: Page) =>
  page.evaluate(() => {
    const el = document.createElement("i");
    el.style.color = "var(--blue)";
    document.body.append(el);
    const value = getComputedStyle(el).color;
    el.remove();
    return value;
  });

test("visible keyboard focus: record title, flashcard answer, AI writer question, spreadsheet viewer (#772)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Keyboard focus.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, create } = await signIn(page);

  // The record title, focused with the keyboard.
  const db = await create("Fokus", "database");
  const row = await command({ action: "row.create", pageId: db, cells: { title: "Fokus-Eintrag" } });
  await page.goto(`/#page=${db}&row=${row.id}&full=1`);
  const title = page.locator(".record-page .row-title-input");
  await expect(title).toHaveValue("Fokus-Eintrag");
  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    await page.keyboard.press("Shift");
    await title.focus();
    expect(await ring(page, ".record-page .row-title-input"), theme).toEqual({ style: "solid", width: 2, color: await accent(page) });
    await title.blur();
  }
  await setTheme(page, "light");

  // The AI writer's question box (an AI provider is not needed for the
  // style): the box shows the focus of its borderless field.
  await page.evaluate((classes) => {
    const box = document.createElement("div");
    box.className = `${classes} s4b-probe`;
    box.id = "p-writer-ask";
    box.innerHTML = "<textarea aria-label='Frage'></textarea>";
    document.body.append(box);
  }, WRITER_ASK);
  await page.locator(".s4b-probe textarea").focus();
  expect(await ring(page, "#p-writer-ask")).toEqual({ style: "solid", width: 2, color: await accent(page) });
  await page.evaluate(() => document.querySelector(".s4b-probe")?.remove());

  // The flashcard's answer takes the focus when Space reveals it.
  const deck = await create("Karten", "database", { databaseKind: "empty" });
  const data = (await (await page.request.get(`/api/pages/${deck}`)).json()).database;
  await command({
    action: "database.update",
    pageId: deck,
    version: data.version,
    fields: [
      { id: "title", name: "Wort", type: "text" },
      { id: "answer", name: "Übersetzung", type: "text" },
    ],
    views: [{ id: "study", name: "Lernen", type: "study", filters: [], sorts: [], default: true }],
  });
  await command({ action: "row.create", pageId: deck, cells: { title: "hola", answer: "hallo" } });
  await page.goto(`/#page=${deck}`);
  const setup = page.getByRole("dialog", { name: "Karten einrichten" });
  await expect(setup).toBeVisible();
  await setup.getByRole("button", { name: "Speichern" }).click();
  await expect(setup).toBeHidden();
  await page.getByRole("button", { name: "Lernen starten" }).click();
  const focus = page.getByRole("dialog", { name: /^Lernen: / });
  await expect(focus.locator(".study-front")).toContainText("hola");
  await page.keyboard.press("Space");
  const back = focus.locator(".study-back").first();
  await expect(back).toContainText("hallo");
  await expect(back).toBeFocused();
  expect(await ring(page, ".study-back")).toEqual({ style: "solid", width: 2, color: await accent(page) });
  await page.keyboard.press("Escape");
  await expect(focus).toBeHidden();

  // The spreadsheet viewer: the filter's frame shows its field's focus, the
  // scrolling table its own ring.
  const doc = await create("Tabelle", "document");
  await page.goto(`/#page=${doc}`);
  const text = page.locator(".page-content .ProseMirror").first();
  await expect(text).toBeVisible({ timeout: 20_000 });
  await text.click();
  await text.evaluate((el, csv) => {
    const data = new DataTransfer();
    data.items.add(new File([csv], "staedte.csv", { type: "text/csv" }));
    const box = el.getBoundingClientRect();
    const at = { clientX: box.left + 20, clientY: box.bottom - 10, bubbles: true, cancelable: true, dataTransfer: data };
    el.dispatchEvent(new DragEvent("dragover", at));
    el.dispatchEvent(new DragEvent("drop", at));
  }, "Stadt;Einwohner\nKöln;1084831\nBonn;336465\n");
  const card = page.getByLabel("Dokumentinhalt", { exact: true }).getByRole("button", { name: "Vorschau von „staedte.csv“ öffnen" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.click();
  const viewer = page.getByRole("dialog", { name: "staedte.csv" });
  await expect(viewer.locator("table.sheet-grid")).toBeVisible({ timeout: 15_000 });
  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    await viewer.getByRole("searchbox", { name: "Zeilen filtern" }).focus();
    const frame = await viewer.locator(".sheet-viewer-filter").evaluate((el) => {
      const s = getComputedStyle(el);
      return { outline: s.outlineStyle, width: parseFloat(s.outlineWidth), border: s.borderTopColor };
    });
    expect(frame, theme).toEqual({ outline: "solid", width: 2, border: await accent(page) });
    await page.keyboard.press("Tab");
    await viewer.locator(".sheet-viewer-scroll").focus();
    await page.keyboard.press("Shift");
    expect(await ring(page, ".sheet-viewer-scroll"), theme).toEqual({ style: "solid", width: 2, color: await accent(page) });
  }
  expect(errors).toEqual([]);
});

test("presentation: the controls clear the bottom safe area; the overview lists its keys (#757)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The page menu and Ctrl+/.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { create } = await signIn(page);
  const doc = await create("Vortrag", "document");
  await page.goto(`/#page=${doc}`);
  const text = page.locator(".page-content .ProseMirror").first();
  await expect(text).toBeVisible({ timeout: 20_000 });
  await text.click();
  await page.keyboard.type("Folie eins");
  // A phone's home indicator, as the browser reports it there.
  // (Through the CSSOM: the CSP allows no inline style sheet.)
  await page.evaluate(() => document.documentElement.style.setProperty("--safe-bottom", "34px"));
  await page.getByRole("button", { name: "Seitenaktionen" }).first().click();
  await searchPageMenu(page, "Präsentieren");
  await menuLevel(page);
  await page.getByRole("menuitem", { name: "Präsentieren" }).click();
  const controls = page.locator(".presentation-controls");
  await expect(controls).toBeVisible();
  expect(await controls.evaluate((el) => getComputedStyle(el).bottom)).toBe("52px");
  await page.keyboard.press("Escape");
  await expect(controls).toHaveCount(0);

  await Promise.allSettled([page.locator("body").click({ position: { x: 5, y: 5 } })]);
  await page.keyboard.press("ControlOrMeta+/");
  const dialog = page.getByRole("dialog", { name: "Tastenkürzel" });
  await expect(dialog).toBeVisible();
  const search = dialog.getByRole("searchbox", { name: "Tastenkürzel durchsuchen" });
  await search.fill("folie");
  const rows = dialog.locator(".shortcut-row");
  const next = rows.filter({ hasText: "Nächste Folie" });
  const previous = rows.filter({ hasText: "Vorherige Folie" });
  for (const key of ["→", "↓", "↵", "Page Down"]) await expect(next).toContainText(key);
  for (const key of ["←", "↑", "Page Up"]) await expect(previous).toContainText(key);
  await expect(previous).toContainText(/Backspace|⌫/);
  expect(errors).toEqual([]);
});

test("shared pages: the new record is a card like editing, the live status a quiet line (#758)", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "Computed styles: one layout is enough.");
  const { command, create } = await signIn(page);
  const db = await create("Gäste", "database");
  const link = await command({ action: "share.create", pageId: db, role: "editor", name: "Gäste" });
  for (const theme of ["light", "dark"] as const) {
    const visitor = await browser.newContext({ viewport: page.viewportSize()!, colorScheme: theme });
    try {
      const guest = await visitor.newPage();
      await guest.goto(`${origin}/share/${link.token}`);
      const form = guest.locator(".shared-new-record");
      await expect(form).toBeVisible();
      const look = await form.evaluate((el) => {
        const s = getComputedStyle(el);
        const probe = document.createElement("i");
        probe.style.color = "var(--surface)";
        document.body.append(probe);
        const surface = getComputedStyle(probe).color;
        probe.remove();
        return { bg: s.backgroundColor, surface, padding: s.paddingTop, radius: s.borderTopLeftRadius, border: s.borderTopStyle };
      });
      expect(look.bg, theme).toBe(look.surface);
      expect({ padding: look.padding, radius: look.radius, border: look.border }).toEqual({ padding: "16px", radius: "8px", border: "solid" });
    } finally {
      await visitor.close();
    }
  }
});
