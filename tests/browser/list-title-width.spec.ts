import { test, expect, type Page } from "@playwright/test";

// #932: in a list view the properties sat at the far right of the row, far
// from the title. Dragging the titles' edge gives the titles a width of
// their own, the properties follow right after it, and the width is saved
// with the view; a double-click goes back to automatic. Phones keep the
// stacked rows.
async function setup(page: Page, title: string, listTitleWidth?: number) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "note", name: "Notiz", type: "text" },
    ],
    views: [{ id: "list", name: "Liste", type: "list", filters: [], sorts: [], ...(listTitleWidth ? { listTitleWidth } : {}) }],
  });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Kurz", note: "Erste Notiz" } });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Etwas länger", note: "Zweite Notiz" } });
  const stored = async () => (await read()).database.views[0].listTitleWidth as number | undefined;
  return { db, stored };
}

// The first row's title and properties on screen.
const firstRow = (page: Page) =>
  page.locator(".record-list-item").first().evaluate((row) => {
    const title = row.querySelector(".record-list-title")!.getBoundingClientRect();
    const props = row.querySelector(".record-list-properties:last-child")!.getBoundingClientRect();
    return { titleLeft: title.left, titleRight: title.right, titleBottom: title.bottom, propsLeft: props.left, propsTop: props.top };
  });

test("dragging the titles' edge brings the properties closer and is saved", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "phones keep the stacked rows (next test)");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { db, stored } = await setup(page, `Listentitel ${Date.now()}`);
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".record-list-item")).toHaveCount(2, { timeout: 30_000 });

  // Automatic: the properties at the far edge of the row.
  const before = await firstRow(page);
  expect(before.propsLeft - before.titleRight).toBeGreaterThan(150);

  const handle = page.getByRole("separator", { name: "Breite des Titels" });
  await page.locator(".record-list").hover();
  await expect(handle).toBeVisible();
  const box = (await handle.boundingBox())!;
  const startX = box.x + box.width / 2,
    y = box.y + Math.min(box.height / 2, 20);
  // The drag starts from the widest title and moves the edge to 300 px.
  const target = before.titleLeft + 300 + (startX - box.x);
  await page.mouse.move(startX, y);
  await page.mouse.down();
  await page.mouse.move(target, y, { steps: 8 });
  await page.mouse.up();

  await expect.poll(stored).toBeGreaterThan(290);
  const width = (await stored())!;
  expect(width).toBeLessThan(310);
  const after = await firstRow(page);
  expect(Math.round(after.titleRight - after.titleLeft)).toBe(width);
  // The properties follow right after the title (the row's 12 px gap).
  expect(after.propsLeft - after.titleRight).toBeLessThan(20);
  expect(after.propsLeft).toBeLessThan(before.propsLeft);

  // Kept after a reload.
  await page.reload();
  await expect(page.locator(".record-list-item")).toHaveCount(2, { timeout: 30_000 });
  const reloaded = await firstRow(page);
  expect(Math.round(reloaded.titleRight - reloaded.titleLeft)).toBe(width);
  expect(reloaded.propsLeft - reloaded.titleRight).toBeLessThan(20);

  // The arrow keys change it in steps of 20 px.
  await handle.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(stored).toBe(width + 20);

  // A double-click goes back to automatic.
  await page.locator(".record-list").hover();
  await handle.dblclick();
  await expect.poll(stored).toBeUndefined();
  await expect.poll(async () => {
    const row = await firstRow(page);
    return row.propsLeft - row.titleRight;
  }).toBeGreaterThan(150);
  expect(errors).toEqual([]);
});

test("on a phone a saved title width keeps the stacked rows, without a handle", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "the phone layout");
  test.setTimeout(120_000);
  const { db } = await setup(page, `Listentitel mobil ${Date.now()}`, 300);
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".record-list-item")).toHaveCount(2, { timeout: 30_000 });
  await expect(page.locator(".list-title-resizer")).toBeHidden();
  const row = await firstRow(page);
  // The properties below the title, as before.
  expect(row.propsTop).toBeGreaterThanOrEqual(row.titleBottom - 1);
});

// #1825: a list shows as many of its properties as fit into the line, none
// of them half; phones show three.
test("a list shows every property that fits", async ({ page }, info) => {
  test.setTimeout(120_000);
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const { db } = await setup(page, `Listenbreite ${info.project.name} ${Date.now()}`);
  const { database } = await (await page.request.get(`/api/pages/${db.id}`)).json();
  const names = Array.from({ length: 12 }, (_, i) => `p${i + 1}`);
  const post = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
  };
  await post({ action: "database.update", pageId: db.id, version: database.version, fields: [{ id: "title", name: "Name", type: "text" }, ...names.map((id) => ({ id, name: id, type: "text" }))], views: database.views });
  await post({ action: "row.create", pageId: db.id, cells: { title: "Sechs", ...Object.fromEntries(names.slice(0, 6).map((id) => [id, `W${id}`])) } });
  await post({ action: "row.create", pageId: db.id, cells: { title: "Lang", ...Object.fromEntries(names.map((id) => [id, `Ein längerer Wert für ${id}`])) } });
  await page.goto(`/#page=${db.id}`);
  const shown = (title: string) =>
    page.locator(".record-list-item", { hasText: title }).evaluate((row) => {
      const line = row.querySelector(".record-list-properties")!;
      const box = line.getBoundingClientRect();
      const props = [...line.children].map((el) => el.getBoundingClientRect()).filter((p) => p.width > 0);
      // Those inside the line, and any cut in half by its edges.
      return {
        inside: props.filter((p) => p.bottom <= box.bottom + 1 && p.right <= box.right + 1).length,
        cut: props.filter((p) => p.top < box.bottom && (p.bottom > box.bottom + 1 || p.right > box.right + 1)).length,
        height: row.getBoundingClientRect().height,
      };
    });
  await expect(page.locator(".record-list-item", { hasText: "Sechs" })).toBeVisible({ timeout: 30_000 });
  const six = await shown("Sechs");
  const long = await shown("Lang");
  expect(six.cut).toBe(0);
  expect(long.cut).toBe(0);
  if (info.project.name === "mobile") {
    expect(six.inside).toBe(3);
    expect(long.inside).toBe(3);
  } else {
    expect(six.inside).toBe(6);
    expect(long.inside).toBeGreaterThan(1);
    expect(long.inside).toBeLessThan(12);
    expect(long.height).toBe(six.height);
  }
});

// #1822: a long text before a date is shortened and leaves the date its place.
test("a date shows in a list after a long text", async ({ page }, info) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const { db } = await setup(page, `Listendatum ${info.project.name} ${Date.now()}`);
  const { database } = await (await page.request.get(`/api/pages/${db.id}`)).json();
  const post = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
  };
  await post({ action: "database.update", pageId: db.id, version: database.version, fields: [{ id: "title", name: "Name", type: "text" }, { id: "note", name: "Notiz", type: "text" }, { id: "due", name: "Fällig", type: "date" }], views: database.views });
  await post({ action: "row.create", pageId: db.id, cells: { title: "Bericht", note: "Ein langer Text. ".repeat(30).trim(), due: "2026-10-15" } });
  await page.goto(`/#page=${db.id}`);
  const row = page.locator(".record-list-item", { hasText: "Bericht" });
  await expect(row).toBeVisible({ timeout: 30_000 });
  // By its middle: a value's box may be a little higher than the line.
  const inside = await row.locator(".record-list-properties").evaluate((line) => {
    const box = line.getBoundingClientRect();
    return [...line.children].map((el) => el.getBoundingClientRect()).map((p) => p.width > 0 && (p.top + p.bottom) / 2 < box.bottom && p.left >= box.left - 1 && p.right <= box.right + 1);
  });
  expect(inside).toEqual([true, true]);
});

// Four choices are wider than a text may be: all of them show, the date too.
test("several choices stay whole in a list, with the date after them", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "phones stack the properties");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const { db } = await setup(page, `Listenthemen ${Date.now()}`);
  const { database } = await (await page.request.get(`/api/pages/${db.id}`)).json();
  const post = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
  };
  const options = ["Marketing", "Vertrieb", "Einkauf", "Buchhaltung"];
  await post({ action: "database.update", pageId: db.id, version: database.version, fields: [{ id: "title", name: "Name", type: "text" }, { id: "topics", name: "Themen", type: "multiselect", options }, { id: "due", name: "Fällig", type: "date" }], views: database.views });
  await post({ action: "row.create", pageId: db.id, cells: { title: "Messe", topics: options, due: "2026-10-15" } });
  await page.goto(`/#page=${db.id}`);
  const row = page.locator(".record-list-item", { hasText: "Messe" });
  await expect(row).toBeVisible({ timeout: 30_000 });
  const cut = await row.locator(".record-list-properties").evaluate((line) => {
    const box = line.getBoundingClientRect();
    const parts = [...line.querySelectorAll(".tags > *"), line.children[1]];
    return parts.map((el) => {
      const own = el.getBoundingClientRect(),
        value = el.closest(".record-list-properties > span")!.getBoundingClientRect();
      return own.right > value.right + 1 || own.right > box.right + 1 || (own.top + own.bottom) / 2 > box.bottom || own.top < box.top - 1;
    });
  });
  expect(cut).toEqual([false, false, false, false, false]);
});

// Longer ones end in "…", the fifth is counted; none is missing without a sign.
test("long choices in a list are shortened and counted, with the date after them", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "phones stack the properties");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.setViewportSize({ width: 1100, height: 900 });
  const { db } = await setup(page, `Lange Themen ${Date.now()}`);
  const { database } = await (await page.request.get(`/api/pages/${db.id}`)).json();
  const post = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
  };
  const options = ["Öffentlichkeitsarbeit und Kommunikation", "Vertrieb Norddeutschland und Skandinavien", "Einkauf Rohstoffe und Verpackung", "Buchhaltung und Jahresabschluss", "Personal"];
  await post({ action: "database.update", pageId: db.id, version: database.version, fields: [{ id: "title", name: "Name", type: "text" }, { id: "topics", name: "Themen", type: "multiselect", options }, { id: "due", name: "Fällig", type: "date" }], views: database.views });
  await post({ action: "row.create", pageId: db.id, cells: { title: "Messe", topics: options, due: "2026-10-15" } });
  await page.goto(`/#page=${db.id}`);
  const line = page.locator(".record-list-item", { hasText: "Messe" }).locator(".record-list-properties");
  await expect(line).toBeVisible({ timeout: 30_000 });
  await expect(line.locator(".tag")).toHaveCount(4);
  await expect(line.locator(".tags > .muted")).toHaveText("+1");
  const inside = await line.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return [...el.querySelectorAll(".tags > *"), el.children[1]].every((part) => {
      const own = part.getBoundingClientRect();
      return own.width > 0 && own.right <= box.right + 1 && own.left >= box.left - 1 && (own.top + own.bottom) / 2 < box.bottom && own.top > box.top - 2;
    });
  });
  expect(inside).toBe(true);
});
