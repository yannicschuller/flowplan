import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

// Input on phones and across systems: removing a date really removes it
// (modules/ui/ui/date-input.tsx), shortcut hints only where a keyboard is
// (modules/ui/keyboard-hints.ts) and shortcuts written for the device's system, not
// the account's (modules/shared/device-os.ts, modules/ui/keymap.ts).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.INPUT_SCREENSHOTS;
const UA = {
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
  windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
};

async function command<Input extends { action: string }>(page: Page, data: Input) {
  const response = await page.request.post("/api/command", { headers: { origin }, data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

test("removing a date with a tap removes it and keeps it removed after a reload", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const p = await command(page, {
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Fällig ${info.project.name} ${Date.now()}`,
    kind: "database",
  });
  const read = async () => (await page.request.get(`/api/pages/${p.id}`)).json();
  await command(page, {
    action: "database.update",
    pageId: p.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "due", name: "Fällig am", type: "date" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const row = await command(page, { action: "row.create", pageId: p.id, cells: { title: "Steuer", due: "2026-11-03" } });

  await page.goto(`/#page=${p.id}&row=${row.id}`);
  const dialog = page.getByRole("dialog", { name: "Eintrag", exact: true });
  // The date's controls are in its editor, opened on the value (#519; a
  // bottom sheet on phones).
  const value = dialog.getByRole("button", { name: /^Fällig am: .*, ändern$/ });
  await expect(value).toHaveAccessibleName("Fällig am: 2026-11-03, ändern");
  if (info.project.name === "mobile") await value.tap();
  else await value.click();
  if (info.project.name === "mobile") {
    // A phone has a sheet with a month and quick choices, no date input.
    const sheet = page.getByRole("dialog", { name: "Fällig am ändern" });
    await sheet.getByRole("button", { name: "Kein Datum" }).tap();
    await expect.poll(async () => (await read()).rows[0].cells.due ?? "", { timeout: 15000 }).toBe("");
    await sheet.getByRole("button", { name: "Fertig" }).tap();
    await expect(dialog.getByRole("button", { name: "Fällig am: leer, ändern" })).toBeVisible();
    await page.reload();
    await expect(dialog.getByRole("button", { name: "Fällig am: leer, ändern" })).toBeVisible();
    expect(errors).toEqual([]);
    return;
  }
  const date = page.getByLabel("Fällig am", { exact: true });
  await expect(date).toHaveValue("2026-11-03");
  // No <label> around the date: WebKit would pass the tap on "Datum
  // entfernen" to the date input and open the picker instead.
  expect(await date.evaluate((el) => !!el.closest("label"))).toBe(false);
  const remove = page.getByRole("button", { name: "Datum entfernen: Fällig am" });
  // The editor focuses the date when it opens; leave it as a tap would find it.
  await page.evaluate(() => {
    const active: (Element & { blur?(): void }) | null = document.activeElement;
    if (active === null) return;
    if (active.blur === undefined) throw new TypeError("Active element cannot blur");
    return active.blur();
  });
  await remove.click();
  await expect(date).toHaveValue("");
  // The picker did not open: the date input did not take the focus.
  expect(await date.evaluate((el) => el === document.activeElement)).toBe(false);
  await expect.poll(async () => (await read()).rows[0].cells.due ?? "", { timeout: 15000 }).toBe("");
  // Leaving the field does not bring the old date back.
  await page.evaluate(() => {
    const active: (Element & { blur?(): void }) | null = document.activeElement;
    if (active === null) return;
    if (active.blur === undefined) throw new TypeError("Active element cannot blur");
    return active.blur();
  });
  await page.waitForTimeout(300);
  expect((await read()).rows[0].cells.due ?? "").toBe("");

  await page.reload();
  await expect(page.getByRole("dialog", { name: "Eintrag", exact: true }).getByRole("button", { name: "Fällig am: leer, ändern" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Datum entfernen: Fällig am" })).toHaveCount(0);

  // With the keyboard: Enter opens the editor, the focus stays in the field.
  if (info.project.name === "desktop") {
    await command(page, { action: "row.update", pageId: p.id, rowId: row.id, version: (await read()).rows[0].version, cells: { due: "2026-12-24" } });
    await page.reload();
    const again = page.getByRole("dialog", { name: "Eintrag", exact: true });
    const valueAgain = again.getByRole("button", { name: "Fällig am: 2026-12-24, ändern" });
    await valueAgain.focus();
    await page.keyboard.press("Enter");
    await expect(again.getByLabel("Fällig am", { exact: true })).toBeFocused();
    await expect(again.getByLabel("Fällig am", { exact: true })).toHaveValue("2026-12-24");
    await again.getByRole("button", { name: "Datum entfernen: Fällig am" }).focus();
    await page.keyboard.press("Enter");
    await expect(again.getByLabel("Fällig am", { exact: true })).toBeFocused();
    await expect.poll(async () => (await read()).rows[0].cells.due ?? "", { timeout: 15000 }).toBe("");
    // Escape closes the editor and returns the focus to the value.
    await page.keyboard.press("Escape");
    await expect(again.getByLabel("Fällig am", { exact: true })).toHaveCount(0);
    await expect(again.getByRole("button", { name: "Fällig am: leer, ändern" })).toBeFocused();
    await expect(again).toBeVisible();
  }
  expect(errors).toEqual([]);
});

// One account, two computers.
async function signedInAs(browser: Browser, userAgent: string, storageState?: Awaited<ReturnType<BrowserContext["storageState"]>>) {
  const context = await browser.newContext({ userAgent, storageState, viewport: { width: 1280, height: 900 }, locale: "de-DE" });
  const page = await context.newPage();
  return { context, page };
}

test("the shortcut overview writes the keys of the device's system, for the same account", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "Keyboards: the desktop run.");
  const mac = await signedInAs(browser, UA.mac);
  await mac.page.request.post("/api/auth/demo", { headers: { origin } });
  // An own combination, stored once for the account.
  await command(mac.page, { action: "shortcuts.save", bindings: { search: ["Mod+Shift+Y"] } });
  const saved = await mac.context.storageState();
  const windows = await signedInAs(browser, UA.windows, saved);

  for (const [name, device, own, fixed, press] of [
    ["mac", mac, "⇧ ⌘ Y", "⌥ ⌘ N", "Meta+Shift+Y"],
    ["windows", windows, "Ctrl + Shift + Y", "Ctrl + Alt + N", "Control+Shift+Y"],
  ] as const) {
    const page = device.page;
    await page.goto("/#home");
    await expect(page.locator("html")).toHaveAttribute("data-keyboard-hints", "on");
    // The sidebar's search row shows the own combination (#1354).
    await expect(page.locator(".sidebar-search-nav .keycap")).toHaveText(own);
    await page.evaluate(() => window.dispatchEvent(new Event("flowplan:shortcuts")));
    const dialog = page.getByRole("dialog", { name: "Tastenkürzel" });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[data-action="search"] kbd')).toHaveText([own]);
    await expect(dialog.locator('[data-action="capture"] kbd')).toHaveText([fixed]);
    if (name === "mac") {
      await expect(dialog.getByText("Angezeigt für Apple-Tastaturen")).toBeVisible();
      await expect(dialog.locator("kbd", { hasText: "Ctrl" })).toHaveCount(0);
    } else await expect(dialog.locator("kbd", { hasText: "⌘" })).toHaveCount(0);
    if (shots) await dialog.screenshot({ path: `${shots}/input-shortcuts-${name}.png` });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // The keys work the same way: ⌘ on the Mac, Ctrl on Windows.
    await page.keyboard.press(press);
    await expect(page.getByRole("dialog", { name: "Schnellsuche" })).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await command(mac.page, { action: "shortcuts.save", bindings: {} });
  await mac.context.close();
  await windows.context.close();
});

test("no shortcut hints on a phone without a keyboard – in the browser and in the app", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Touch screens: the mobile run.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  await page.goto("/#home");
  await expect(page.locator("html")).toHaveAttribute("data-keyboard-hints", "off");
  // The home page has no "⌘ K" hint (#1374: nor anything else at its foot).
  await expect(page.locator(".home-footnote")).toHaveCount(0);
  await expect(page.locator(".home-footnote .kbd-hint")).toHaveCount(0);
  await expect(page.getByText(/⌘|Ctrl \+/)).toHaveCount(0);
  // Titles carry no combinations either.
  const titles = await page.evaluate(() => [...document.querySelectorAll("[title]")].map((el) => el.getAttribute("title") || ""));
  expect(titles.filter((t) => /⌘|Ctrl|Strg/.test(t))).toEqual([]);
  // The drawer shows no ⌘K badge; its search is the bottom bar's (the
  // compact drawer, #1082), without a badge either.
  await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen" }).tap();
  await expect(page.locator(".nav-open .sidebar")).toBeVisible();
  await expect(page.locator(".sidebar :is(.keycap, kbd)")).toHaveCount(0);
  await expect(page.locator(".sidebar .main-nav button", { hasText: "Suchen" })).toHaveCount(0);
  const search = page.getByRole("navigation", { name: "Schnellnavigation" }).getByRole("button", { name: "Suchen" });
  await expect(search).toBeVisible();
  await expect(search.locator(".keycap")).toHaveCount(0);
  if (shots) await page.screenshot({ path: `${shots}/input-mobile-sidebar.png` });
  // The phone palette omits the entire shortcuts row.
  await search.tap();
  const palette = page.getByRole("dialog", { name: "Schnellsuche" });
  await expect(palette).toBeVisible();
  await expect(palette.getByRole("listbox", { name: "Ergebnisse und Befehle" })).toBeVisible();
  await expect(palette.locator(".palette-shortcuts, kbd")).toHaveCount(0);
  if (shots) await page.screenshot({ path: `${shots}/input-mobile-search.png` });

  // In the app (window.FlowplanApp), too.
  await page.addInitScript(() => {
    Object.assign(window, { FlowplanApp: { platform: "ios", version: "1.0.0" } });
  });
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-keyboard-hints", "off");
  await expect(page.locator(".home-footnote .kbd-hint")).toHaveCount(0);

  // A hardware keyboard gives itself away: the hints come back.
  // – a key the page sends itself (Android's back button: an Escape) does not (#1604).
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await expect(page.locator("html")).toHaveAttribute("data-keyboard-hints", "off");
  await page.keyboard.press("Tab");
  await expect(page.locator("html")).toHaveAttribute("data-keyboard-hints", "on");
  await expect(page.locator(".home-footnote .kbd-hint")).toHaveCount(1);
});

test("the start page's search hint is a small box that its × hides for good (#1374)", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Needs a keyboard: the desktop run.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  await page.goto("/#home");
  const hint = page.locator(".home-search-hint");
  await expect(hint).toContainText("zum schnellen Finden");
  // The slogan is gone.
  await expect(page.getByText("Weniger suchen. Mehr bewegen.")).toHaveCount(0);
  // The server renders the hint: a click before hydration reaches nothing.
  await expect.poll(() => page.evaluate(() => window.__flowplanWorkspaceRenders ?? -1), { timeout: 20_000 }).toBeGreaterThan(0);
  await hint.getByRole("button", { name: "Hinweis ausblenden" }).click();
  await expect(hint).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".home-grid, .home-page").first()).toBeVisible();
  await expect(page.locator(".home-search-hint")).toHaveCount(0);
});
