import { test, expect, type Locator, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { join } from "node:path";
import { animationsDone } from "./frame-signals";
import type { JsonValue } from "../../modules/shared/json-value";

type KeyboardViewport = { height: number | null; offsetTop: number };

// Select and multi-select values found by typing (#423): the search opens
// with the cell, filters (case and accents aside), Enter takes the
// highlighted option; without a match "„…“ anlegen" adds the option to the
// property and sets it at once. A multi-select stays open for more;
// readers cannot change or create anything.
async function setup(page: Page, title: string, initial: Record<string, JsonValue | undefined> = {}) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const read = async (id: string) => (await page.request.get(`/api/pages/${id}`)).json();
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "database" });
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await read(db.id)).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "In Arbeit", "Erledigt", "Café"] },
      { id: "labels", name: "Labels", type: "multiselect", options: ["Rot", "Blau"] },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const row = await command({ action: "row.create", pageId: db.id, cells: { title: "Birnen", ...initial } });
  const data = async () => read(db.id);
  const cells = async () => ((await data()).rows as { id: string; cells: Record<string, JsonValue | undefined> }[]).find((r) => r.id === row.id)?.cells ?? {};
  const options = async (field: string) => ((await data()).database.fields as { id: string; options?: string[] }[]).find((f) => f.id === field)?.options;
  return { origin, boot, db, row, command, cells, options };
}

// The search has the focus once the picker opened – on a phone after a tap
// on it: there it opens without the keyboard, which would cover the list
// (#625).
async function toSearch(search: Locator, mobile: boolean) {
  if (mobile) {
    await expect(search).toBeVisible();
    await expect(search).not.toBeFocused();
    await search.tap();
  }
  await expect(search).toBeFocused();
}

test("select cells: type to filter, Enter picks, a new option is created and set", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const mobile = info.project.name === "mobile";
  const { db, cells, options } = await setup(page, `Auswahl ${info.project.name} ${Date.now()}`);
  await page.goto(`/#page=${db.id}`);
  const row = page.locator(".data-table tbody tr[data-row-id]").first();
  await expect(row).toBeVisible();
  const status = row.locator("td").nth(2);
  const search = page.getByRole("combobox", { name: "Status: Option suchen oder anlegen" });
  const list = page.getByRole("listbox", { name: "Optionen von Status" });

  // Opening the cell focuses the search (a phone: a tap on it); every
  // option is listed.
  await status.click();
  await toSearch(search, mobile);
  await expect(list.getByRole("option")).toHaveText(["Offen", "In Arbeit", "Erledigt", "Café"]);
  // Typing filters; without an exact match it offers to create.
  await page.keyboard.type("ARB");
  await expect(list.getByRole("option")).toHaveText(["In Arbeit", "„ARB“ anlegen"]);
  await expect(search).toHaveAttribute("aria-activedescendant", await list.getByRole("option").first().getAttribute("id") as string);
  await page.keyboard.press("Enter");
  await expect(search).toBeHidden();
  await expect.poll(async () => (await cells()).status).toBe("In Arbeit");
  await expect(status).toHaveText("In Arbeit");

  // Accents and case aside, an existing option is found and nothing is created.
  await status.click();
  await toSearch(search, mobile);
  await page.keyboard.type("cafe");
  await expect(list.getByRole("option")).toHaveText(["Café"]);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await cells()).status).toBe("Café");

  // Arrow keys move the highlight.
  await status.click();
  await toSearch(search, mobile);
  await page.keyboard.type("e");
  await expect(list.getByRole("option")).toHaveText(["Erledigt", "Offen", "In Arbeit", "Café", "„e“ anlegen"]);
  await page.keyboard.press("ArrowDown");
  await expect(list.getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await cells()).status).toBe("Offen");

  // A new one: created in the property and set on the record in one go.
  await status.click();
  await toSearch(search, mobile);
  await page.keyboard.type("Wartet auf Kunde");
  await expect(list.getByRole("option")).toHaveText(["„Wartet auf Kunde“ anlegen"]);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await cells()).status).toBe("Wartet auf Kunde");
  expect(await options("status")).toEqual(["Offen", "In Arbeit", "Erledigt", "Café", "Wartet auf Kunde"]);
  await expect(status).toHaveText("Wartet auf Kunde");
  // The column's options have it (the property's settings).
  await page
    .locator(".data-table thead")
    .getByRole("button", { name: /^\W*Status$/ })
    .click();
  const settings = page.getByRole("dialog", { name: "Eigenschaft bearbeiten" });
  await expect(settings.getByLabel("Optionen, durch Komma getrennt")).toHaveValue("Offen, In Arbeit, Erledigt, Café, Wartet auf Kunde");
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();

  // Escape closes without a change.
  await status.click();
  await toSearch(search, mobile);
  await page.keyboard.type("Off");
  await page.keyboard.press("Escape");
  await expect(search).toBeHidden();
  await page.waitForTimeout(300);
  expect((await cells()).status).toBe("Wartet auf Kunde");
  expect(errors).toEqual([]);
});

test("multi-select cells stay open: two options, one of them new", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const mobile = info.project.name === "mobile";
  const { db, cells, options } = await setup(page, `Mehrfach ${info.project.name} ${Date.now()}`);
  await page.goto(`/#page=${db.id}`);
  const row = page.locator(".data-table tbody tr[data-row-id]").first();
  await expect(row).toBeVisible();
  await row.locator("td").nth(3).click();
  const search = page.getByRole("combobox", { name: "Labels: Option suchen oder anlegen" });
  const list = page.getByRole("listbox", { name: "Optionen von Labels" });
  await toSearch(search, mobile);
  await page.keyboard.type("grün");
  await expect(list.getByRole("option")).toHaveText(["„grün“ anlegen"]);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await cells()).labels).toEqual(["grün"]);
  expect(await options("labels")).toEqual(["Rot", "Blau", "grün"]);
  // Still open, empty again, the chosen one left out of the list.
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(list.getByRole("option")).toHaveText(["Rot", "Blau"]);
  await page.keyboard.type("BL");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await cells()).labels).toEqual(["grün", "Blau"]);
  await expect(row.getByRole("group", { name: "Labels", exact: true })).toContainText("grün");
  await expect(list.getByRole("option")).toHaveText(["Rot"]);
  // The one chosen already is no new option.
  await page.keyboard.type("Grün");
  await expect(list.getByRole("option")).toHaveCount(0);
  await expect(page.locator(".option-picker-empty")).toHaveText("Keine passende Option.");
  await page.keyboard.press("Escape");
  await expect(search).toBeHidden();
  await expect(row.locator("td").nth(3)).toHaveText("grünBlau");

  // In the record: the values as chips on a button that opens the same
  // search (#519); a chip goes with its ✕ there.
  await row.getByRole("button", { name: /^Eintrag öffnen/ }).click();
  const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });
  await entry.getByRole("button", { name: "Labels: grün, Blau, ändern" }).click();
  await toSearch(search, mobile);
  await page.getByRole("group", { name: "Gewählt: Labels" }).getByRole("button", { name: "„grün“ entfernen" }).click();
  await expect.poll(async () => (await cells()).labels).toEqual(["Blau"]);
  // A tap or click on an option picks it.
  await page.getByRole("listbox", { name: "Optionen von Labels" }).getByRole("option", { name: "Rot" }).click();
  await expect.poll(async () => (await cells()).labels).toEqual(["Blau", "Rot"]);
  // A phone keeps the keyboard down after the taps: Escape from the search.
  if (mobile) await search.tap();
  await page.keyboard.press("Escape");
  await expect(entry.getByRole("button", { name: "Labels: Blau, Rot, ändern" })).toBeFocused();
  // The single select in the record: the same search.
  await entry.getByRole("button", { name: /^Status: / }).click();
  const statusSearch = page.getByRole("combobox", { name: "Status: Option suchen oder anlegen" });
  await toSearch(statusSearch, mobile);
  await page.keyboard.type("erl");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await cells()).status).toBe("Erledigt");
  await expect(entry.getByRole("button", { name: "Status: Erledigt" })).toBeVisible();
  // Escape closes the search, the record stays open.
  await entry.getByRole("button", { name: "Status: Erledigt" }).click();
  await toSearch(statusSearch, mobile);
  await page.keyboard.press("Escape");
  await expect(entry.getByRole("button", { name: "Status: Erledigt" })).toBeFocused();
  await expect(entry).toBeVisible();
  expect(errors).toEqual([]);
});

// #426: the chosen values stand above the search as chips; Backspace in
// the empty search removes the last one, the arrow keys reach the chips,
// Delete removes the focused one.
test("chosen values above the search: Backspace, Delete and the chips' ✕", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const mobile = info.project.name === "mobile";
  const { db, cells } = await setup(page, `Abwählen ${info.project.name} ${Date.now()}`, { status: "Offen", labels: ["Rot", "Blau"] });
  await page.goto(`/#page=${db.id}`);
  const row = page.locator(".data-table tbody tr[data-row-id]").first();
  await expect(row).toBeVisible();

  // Multi-select: the chips above the search, each with its ✕.
  await row.locator("td").nth(3).click();
  const search = page.getByRole("combobox", { name: "Labels: Option suchen oder anlegen" });
  await toSearch(search, mobile);
  const chosen = page.getByRole("group", { name: "Gewählt: Labels" });
  await expect(chosen.getByRole("button", { name: "„Rot“ entfernen" })).toBeVisible();
  await expect(chosen.getByRole("button", { name: "„Blau“ entfernen" })).toBeVisible();
  // Backspace in the empty search: the last one goes, the search stays.
  await page.keyboard.press("Backspace");
  await expect.poll(async () => (await cells()).labels).toEqual(["Rot"]);
  await expect(search).toBeFocused();
  await expect(chosen.getByRole("button")).toHaveCount(1);
  // Typed text is deleted first, values only from an empty field.
  await page.keyboard.type("x");
  await page.keyboard.press("Backspace");
  await expect(search).toHaveValue("");
  expect((await cells()).labels).toEqual(["Rot"]);
  // Back to two; ArrowLeft reaches the chips, Delete removes the focused one.
  await page.keyboard.type("blau");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await cells()).labels).toEqual(["Rot", "Blau"]);
  await page.keyboard.press("ArrowLeft");
  await expect(chosen.getByRole("button", { name: "„Blau“ entfernen" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(chosen.getByRole("button", { name: "„Rot“ entfernen" })).toBeFocused();
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await cells()).labels).toEqual(["Blau"]);
  await expect(chosen.getByRole("button", { name: "„Blau“ entfernen" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(search).toBeFocused();
  // The chip's ✕ by click or tap.
  await chosen.getByRole("button", { name: "„Blau“ entfernen" }).click();
  await expect.poll(async () => (await cells()).labels).toEqual([]);
  // A phone keeps the keyboard down after the tap: the search takes a tap.
  if (mobile) await search.tap();
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(search).toBeHidden();

  // Select: its value as a chip; Backspace in the empty search clears it.
  await row.locator("td").nth(2).click();
  await expect(page.getByRole("group", { name: "Gewählt: Status" }).getByRole("button", { name: "„Offen“ entfernen" })).toBeVisible();
  const statusSearch = page.getByRole("combobox", { name: /^Status: Option suchen/ });
  await toSearch(statusSearch, mobile);
  await page.keyboard.press("Backspace");
  await expect.poll(async () => (await cells()).status).toBe("");
  await expect(statusSearch).toBeHidden();
  await expect(row.locator("td").nth(2)).toHaveText("");

  // In the record: pick, then the chip's ✕ in the open search.
  await row.getByRole("button", { name: /^Eintrag öffnen/ }).click();
  const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });
  await entry.getByRole("button", { name: "Status: leer" }).click();
  await toSearch(statusSearch, mobile);
  await page.keyboard.type("Erl");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await cells()).status).toBe("Erledigt");
  await entry.getByRole("button", { name: "Status: Erledigt" }).click();
  await page.getByRole("group", { name: "Gewählt: Status" }).getByRole("button", { name: "„Erledigt“ entfernen" }).click();
  await expect.poll(async () => (await cells()).status).toBe("");
  expect(errors).toEqual([]);
});

// #625: on a phone a record's select opens as a sheet with the list, not
// the keyboard over it; hiding the keyboard (the search losing the focus)
// keeps the list, a tap on an option sets it, a tap elsewhere closes it.
test("a phone: the record's select opens without the keyboard and stays open when it hides", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Touch screens only.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { db, row, cells } = await setup(page, `Telefon ${info.project.name} ${Date.now()}`, { status: "Offen" });
  await page.goto(`/#page=${db.id}&row=${row.id}`);
  const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });
  const value = entry.getByRole("button", { name: "Status: Offen, ändern" });
  await expect(value).toBeVisible({ timeout: 30_000 });
  await value.tap();
  const sheet = page.getByRole("dialog", { name: "Status ändern" });
  const search = page.getByRole("combobox", { name: "Status: Option suchen oder anlegen" });
  const list = page.getByRole("listbox", { name: "Optionen von Status" });
  await expect(sheet).toBeVisible();
  // No focus in the search (no keyboard), every option in view.
  await expect(list.getByRole("option")).toHaveText(["Offen", "In Arbeit", "Erledigt", "Café"]);
  for (const option of await list.getByRole("option").all()) await expect(option).toBeInViewport();
  await page.waitForTimeout(300);
  await expect(search).not.toBeFocused();
  // A tap on the search brings up the keyboard; hiding it blurs the
  // search, and the list stays.
  await search.tap();
  await expect(search).toBeFocused();
  await search.evaluate((el) => el.blur());
  await page.waitForTimeout(300);
  await expect(search).not.toBeFocused();
  await expect(list).toBeVisible();
  // A tap on an option sets it and closes the sheet.
  await list.getByRole("option", { name: "Erledigt" }).tap();
  await expect.poll(async () => (await cells()).status).toBe("Erledigt");
  await expect(sheet).toBeHidden();
  await expect(entry.getByRole("button", { name: "Status: Erledigt, ändern" })).toBeVisible();
  // A tap outside the search and its list closes them without a change.
  await entry.getByRole("button", { name: "Status: Erledigt, ändern" }).tap();
  await expect(list).toBeVisible();
  await expect(search).not.toBeFocused();
  await sheet.getByRole("heading", { name: "Status ändern" }).tap();
  await expect(list).toBeHidden();
  await expect(search).toBeHidden();
  await page.waitForTimeout(300);
  expect((await cells()).status).toBe("Erledigt");
  await expect(entry).toBeVisible();
  expect(errors).toEqual([]);
});

// #625, the iOS keyboard: it does not resize the layout, it only shortens
// the visual viewport and may move it down the page – and iOS 26 shortens
// innerHeight by that move as well (modules/app-shell/ui/mobile-tab-bar.tsx). The
// list measured its room below against innerHeight, so it opened above the
// search, out of the top of the screen. Two stand-ins for the keyboard
// (Chromium has no on-screen keyboard): "ios" keeps the layout and shrinks
// a stand-in visualViewport (as tests/browser/hide-keyboard.spec.ts does),
// moved down far enough to show the search, with innerHeight short by that
// move; "resize" shortens the viewport itself (a web view the app resizes,
// Android), with innerHeight short by iOS 26's measured 186 px on top. The
// list stays below the search, every option inside the visible area.
for (const mode of ["ios", "resize"] as const)
  test(`a phone (${mode}): with the keyboard up, the record's select list stays below the search and in view`, async ({ page }, info) => {
    test.skip(info.project.name !== "mobile", "Touch screens only.");
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const KEYBOARD = 336;
    if (mode === "ios")
      await page.addInitScript(() => {
        const real = window.visualViewport;
        if (!real) return;
        const target = new EventTarget();
        const state: KeyboardViewport = { height: null, offsetTop: 0 };
        const fake = new Proxy(target, {
          get(obj, key) {
            if (key === "height") return state.height ?? real.height;
            if (key === "offsetTop") return state.offsetTop;
            if (key in obj) {
              const value = Reflect.get(obj, key, obj);
              return typeof value === "function" ? value.bind(obj) : value;
            }
            const value = Reflect.get(real, key, real);
            return typeof value === "function" ? value.bind(real) : value;
          },
        });
        Object.defineProperty(window, "visualViewport", { configurable: true, get: () => fake });
        const inner = Object.getOwnPropertyDescriptor(window, "innerHeight")!.get!;
        const w: Window & { __keyboard?: (height: number, offsetTop: number) => void } = window;
        w.__keyboard = (height, offsetTop) => {
          const full = inner.call(window);
          state.height = full - height;
          state.offsetTop = offsetTop;
          Object.defineProperty(window, "innerHeight", { configurable: true, get: () => full - offsetTop });
          target.dispatchEvent(new Event("resize"));
          target.dispatchEvent(new Event("scroll"));
        };
      });
    const { db, row, cells } = await setup(page, `Tastatur ${mode} ${Date.now()}`, { status: "In Arbeit" });
    await page.goto(`/#page=${db.id}&row=${row.id}`);
    const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });
    await entry.getByRole("button", { name: "Status: In Arbeit, ändern" }).tap({ timeout: 30_000 });
    const sheet = page.getByRole("dialog", { name: "Status ändern" });
    const search = page.getByRole("combobox", { name: "Status: Option suchen oder anlegen" });
    const list = page.getByRole("listbox", { name: "Optionen von Status" });
    await expect(sheet).toBeVisible();
    await expect(list.getByRole("option")).toHaveText(["Offen", "In Arbeit", "Erledigt", "Café"]);
    await page.waitForTimeout(500);
    await search.tap();
    await expect(search).toBeFocused();
    const { width, height } = page.viewportSize()!;
    if (mode === "ios") {
      // iOS moves the visible area down until the search shows above the
      // keyboard with some room (here at most 186 px, iOS 26's figure).
      const box = (await search.boundingBox())!;
      const move = Math.max(0, Math.min(186, Math.ceil(box.y + box.height + 120 - (height - KEYBOARD))));
      await page.evaluate(([h, o]) => {
        const w: Window & { __keyboard?: (h: number, o: number) => void } = window;
        if (w.__keyboard === undefined) throw new Error("Missing __keyboard");
        return w.__keyboard(h, o);
      }, [KEYBOARD, move]);
    } else {
      await page.setViewportSize({ width, height: height - KEYBOARD });
      await page.evaluate((short) => {
        const real = Object.getOwnPropertyDescriptor(window, "innerHeight")!.get!;
        Object.defineProperty(window, "innerHeight", { configurable: true, get: () => real.call(window) - short });
        window.dispatchEvent(new Event("resize"));
      }, 186);
    }
    await page.waitForTimeout(1200);
    await expect(search).toBeFocused();
    const field = (await search.boundingBox())!;
    // The box around the listbox, which scrolls.
    const shown = (await list.locator("xpath=..").boundingBox())!;
    const view = await page.evaluate(() => ({ top: visualViewport!.offsetTop, bottom: visualViewport!.offsetTop + visualViewport!.height }));
    // Below the search, the search in view.
    expect(shown.y).toBeGreaterThanOrEqual(field.y + field.height - 1);
    expect(field.y).toBeGreaterThanOrEqual(view.top);
    expect(field.y + field.height).toBeLessThanOrEqual(view.bottom);
    // The list ends in the visible area, and all four options show in it.
    expect(shown.y + shown.height).toBeLessThanOrEqual(view.bottom);
    for (const option of await list.getByRole("option").all()) {
      const box = (await option.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(shown.y);
      expect(box.y + box.height).toBeLessThanOrEqual(shown.y + shown.height);
    }
    // Typing filters as before; a tap on an option sets it.
    await page.keyboard.type("erl");
    await expect(list.getByRole("option")).toHaveText(["Erledigt", "„erl“ anlegen"]);
    await list.getByRole("option", { name: "Erledigt" }).tap();
    await expect.poll(async () => (await cells()).status).toBe("Erledigt");
    await expect(sheet).toBeHidden();
    expect(errors).toEqual([]);
  });

// #625: a tap outside the open list closed it as the finger came down;
// with it went the record's sheet, and the click that follows a tap landed
// on what lay under the finger by then – the ✕ opened the property behind
// it (or the same one again). Now the tap closes once it is over and
// reaches only what it was on: the ✕ closes the sheet, nothing else opens.
test("a phone: tapping ✕ with the record's select list open only closes the sheet", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Touch screens only.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { db, row, cells, command } = await setup(page, `Schließen ${info.project.name} ${Date.now()}`, { status: "Offen" });
  // More properties, so values of the record lie under the sheet's ✕.
  const version = (await (await page.request.get(`/api/pages/${db.id}`)).json()).database.version;
  await command({
    action: "database.update",
    pageId: db.id,
    version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      ...["a", "b", "c", "d", "e", "f"].map((id) => ({ id, name: `Notiz ${id.toUpperCase()}`, type: "text" })),
      { id: "status", name: "Status", type: "select", options: ["Offen", "In Arbeit", "Erledigt", "Café"] },
      { id: "labels", name: "Labels", type: "multiselect", options: ["Rot", "Blau"] },
      ...["g", "h", "i", "j"].map((id) => ({ id, name: `Notiz ${id.toUpperCase()}`, type: "text" })),
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  await page.goto(`/#page=${db.id}&row=${row.id}`);
  const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });
  const value = entry.getByRole("button", { name: "Status: Offen, ändern" });
  // Many properties start folded up.
  await entry.getByText(/\+\d+ Eigenschaften/).tap({ timeout: 30_000 });
  await expect(value).toBeVisible();
  const sheets =page.getByRole("dialog", { name: /ändern$/ });
  const sheet = page.getByRole("dialog", { name: "Status ändern" });
  const list = page.getByRole("listbox", { name: "Optionen von Status" });
  for (const scroll of [0, 120, 240]) {
    // Each round with the record scrolled a little: other values under the ✕.
    await entry.evaluate((el, top) => {
      for (const node of [el, ...el.querySelectorAll("*")])
        if (node.scrollHeight > node.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(node).overflowY)) node.scrollTop = top;
    }, scroll);
    await value.scrollIntoViewIfNeeded();
    const at = (await value.boundingBox())!;
    await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
    await expect(list).toBeVisible();
    await animationsDone(sheet);
    const close = (await sheet.getByRole("button", { name: "Schließen", exact: true }).boundingBox())!;
    await page.touchscreen.tap(close.x + close.width / 2, close.y + close.height / 2);
    await expect(sheet).toBeHidden();
    await expect(list).toBeHidden();
    // Nothing opened in its place – not another property, not this one.
    await animationsDone(page);
    await expect(sheets).toHaveCount(0);
    await expect(entry).toBeVisible();
  }
  expect((await cells()).status).toBe("Offen");
  expect(errors).toEqual([]);
});

test("readers see the values but cannot change them or create options", async ({ page, browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(120_000);
  const mobile = info.project.name === "mobile";
  const errors: string[] = [];
  const { origin, boot, db, row, options } = await setup(page, `Lesend ${info.project.name} ${Date.now()}`, { status: "Offen", labels: ["Rot"] });
  const store = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  store.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  store.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, uid, "Lea Lesend", `${uid}@test.invalid`, Date.now());
  store.prepare("INSERT INTO members VALUES(?,?,?)").run(boot.workspace.id, uid, "viewer");
  store
    .prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)")
    .run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600000);
  store.close();
  const context = await browser.newContext({
    viewport: page.viewportSize(),
    isMobile: mobile,
    hasTouch: mobile,
    locale: "de-DE",
    extraHTTPHeaders: { "Accept-Language": "de-DE,de;q=0.9" },
    storageState: { cookies: [], origins: [{ origin: new URL(origin).origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin }]);
  const reader = await context.newPage();
  reader.on("pageerror", (e) => errors.push(e.message));
  await reader.goto(`${origin}/#page=${db.id}&row=${row.id}`);
  const entry = reader.getByRole("dialog", { name: "Eintrag", exact: true });
  // Readers see the values as chips, without a button to change them (#519).
  const properties = entry.locator(".row-properties");
  await expect(properties).toContainText("Offen", { timeout: 30_000 });
  await expect(properties).toContainText("Rot");
  await expect(properties.getByRole("button", { name: /ändern$/ })).toHaveCount(0);
  await expect(reader.getByRole("combobox", { name: /Option suchen/ })).toHaveCount(0);
  // The server refuses a new option from a reader.
  const d = (await (await reader.request.get(`/api/pages/${db.id}`)).json()).database;
  const refused = await reader.request.post("/api/command", {
    headers: { origin },
    data: {
      action: "database.update",
      pageId: db.id,
      version: d.version,
      fields: d.fields.map((f: { id: string; options?: string[] }) => (f.id === "status" ? { ...f, options: [...(f.options || []), "Neu"] } : f)),
      views: d.views,
    },
  });
  expect(refused.status()).toBe(403);
  expect(await options("status")).toEqual(["Offen", "In Arbeit", "Erledigt", "Café"]);
  await context.close();
  expect(errors).toEqual([]);
});
