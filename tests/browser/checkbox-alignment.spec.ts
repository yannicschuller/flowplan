import { test, expect, type Page, type Locator } from "@playwright/test";

// #676, #677: checkboxes and chips stand where they belong. "Select all" in
// a table's header stands right above the rows' checkboxes (desktop and
// touch, also with the header stuck to the top); a checkbox next to a label
// with an explanation and the box of a record in My tasks are centred on
// their first line; on phones the chips of a multi-select keep their height
// and are hit in at least 40 px.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

let created: string[] = [];
test.afterEach(async ({ page }) => {
  for (const pageId of created.reverse())
    await page.request.post("/api/command", { headers: { origin }, data: { action: "page.delete", pageId } });
  created = [];
});

async function fixture(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const read = async (id: string) => (await page.request.get(`/api/pages/${id}`)).json();
  return { boot, command, read };
}

async function centre(locator: Locator) {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, height: box.height, top: box.y };
}

test("#676: \"select all\" stands right above the rows' checkboxes", async ({ page }) => {
  test.setTimeout(120_000);
  const { boot, command, read } = await fixture(page);
  const id = (await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Auswahl 676 ${Date.now()}`,
    kind: "database",
  })).id as string;
  created.push(id);
  await command({
    action: "database.update",
    pageId: id,
    version: (await read(id)).database.version,
    fields: [{ id: "title", name: "Name", type: "text" }],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  for (let i = 1; i <= 40; i++) await command({ action: "row.create", pageId: id, cells: { title: `Eintrag ${i}` } });
  await page.goto(`/#page=${id}`);
  const table = page.locator("table.configurable-table");
  await expect(table.locator("tbody tr[data-row-id]")).toHaveCount(40, { timeout: 30_000 });
  const all = table.locator("thead").getByRole("checkbox", { name: "Alle sichtbaren Einträge auswählen" });
  const rows = table.locator("tbody tr[data-row-id] td.selection-cell input[type=checkbox]");
  // The rows have their drag handle; the header keeps its room.
  await expect(table.locator("tbody tr[data-row-id]").first().locator(".row-order-handle")).toBeVisible();
  const head = await centre(all);
  for (const n of [0, 1, 2]) expect(Math.abs((await centre(rows.nth(n))).x - head.x)).toBeLessThanOrEqual(0.5);
  // The spacer is not read out.
  await expect(table.locator("thead .row-order-handle-spacer")).toHaveAttribute("aria-hidden", "true");

  // The header stuck to the top while the page scrolls: still above them.
  await rows.nth(30).scrollIntoViewIfNeeded();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const stuck = await centre(all);
  expect(Math.abs((await centre(rows.nth(30))).x - stuck.x)).toBeLessThanOrEqual(0.5);
});

test("#677: a checkbox with an explanation is centred on the first line", async ({ page }) => {
  await fixture(page);
  await page.goto("/");
  await expect(page.locator("body")).toBeVisible();
  // A label as the app renders it (e.g. components/markdown-export-settings.tsx),
  // with the app's own stylesheet.
  const geometry = await page.evaluate(() => {
    const label = document.createElement("label");
    label.className = "checkbox-label";
    label.dataset.test = "677";
    const input = document.createElement("input");
    input.type = "checkbox";
    const span = document.createElement("span");
    span.append("Erste Zeile");
    const small = document.createElement("small");
    small.textContent = "Eine Erklärung darunter";
    span.append(small);
    label.append(input, span);
    document.body.prepend(label);
    const range = document.createRange();
    range.selectNodeContents(span.firstChild!);
    const text = range.getBoundingClientRect();
    const lineHeight = parseFloat(getComputedStyle(span).lineHeight);
    const box = input.getBoundingClientRect();
    const spanTop = span.getBoundingClientRect().top;
    return { box, lineCentre: spanTop + lineHeight / 2, textHeight: text.height };
  });
  expect(geometry.box.width).toBe(16);
  expect(geometry.box.height).toBe(16);
  expect(Math.abs(geometry.box.top + 8 - geometry.lineCentre)).toBeLessThanOrEqual(0.5);
});

test("#677: a record in My tasks has its box on the title's first line, on phones as large as a task's", async ({ page }, info) => {
  test.setTimeout(90_000);
  const { boot, command } = await fixture(page);
  const workspaceId = boot.workspace.id as string;
  const name = `Projekt 677 ${info.project.name} ${Date.now()}`;
  const db = await command({ action: "page.create", workspaceId, spaceId: boot.spaces[0].id, title: name, kind: "database", databaseKind: "tasks" });
  created.push(db.id);
  await command({ action: "task.target", workspaceId, databaseId: db.id });
  try {
    await page.goto("/#tasks");
    const field = page.getByRole("combobox", { name: "Aufgabe hinzufügen" });
    await expect(field).toBeVisible({ timeout: 30_000 });
    const text = `Angebot 677 ${Date.now()} mit einem langen Titel, der auf schmalen Bildschirmen umbricht`;
    await field.fill(text);
    await field.press("Enter");
    const record = page.locator(".my-tasks-group li.my-record", { hasText: "Angebot 677" });
    await expect(record).toBeVisible({ timeout: 15_000 });
    const box = await centre(record.locator(':scope > input[type="checkbox"]'));
    const size = info.project.name === "mobile" ? 24 : 16;
    expect(box.width).toBe(size);
    expect(box.height).toBe(size);
    // Measured together: the list scrolls to a new task.
    const apart = await record.evaluate((el) => {
      const check = el.querySelector(':scope > input[type="checkbox"]')!.getBoundingClientRect();
      const title = el.querySelector(".my-record-title")!;
      return check.top + check.height / 2 - (title.getBoundingClientRect().top + parseFloat(getComputedStyle(title).lineHeight) / 2);
    });
    expect(Math.abs(apart)).toBeLessThanOrEqual(0.5);
  } finally {
    await page.request.post("/api/command", { headers: { origin }, data: { action: "task.target", workspaceId, databaseId: null } });
  }
});

test("#677: multi-select chips keep their height on phones, hit in 40 px", async ({ page }, info) => {
  test.setTimeout(90_000);
  const { boot, command } = await fixture(page);
  const workspaceId = boot.workspace.id as string;
  // A page property of the multi-select type (components/page-properties.tsx
  // renders it with the chips of components/cell-input.tsx).
  const id = (await command({ action: "page.create", workspaceId, spaceId: boot.spaces[0].id, title: `Chips 677 ${Date.now()}`, kind: "document" })).id as string;
  created.push(id);
  const property = (await command({
    action: "property.save",
    workspaceId,
    name: `Farben 677 ${info.project.name} ${Date.now()}`,
    type: "multiselect",
    options: ["Rot", "Blau", "Grün", "Gelb", "Violett", "Orange", "Schwarz", "Weiß", "Türkis", "Braun"],
  })).id as string;
  try {
    await command({ action: "page.properties", pageId: id, values: { [property]: ["Blau"] } });
    await page.goto(`/#page=${id}`);
    await chips(page, info.project.name === "mobile");
  } finally {
    await page.request.post("/api/command", { headers: { origin }, data: { action: "property.delete", workspaceId, propertyId: property } });
  }
});

async function chips(page: Page, mobile: boolean) {
  const chips = page.locator(".page-properties .multi-options > label.checkbox-label");
  await expect(chips.first()).toBeVisible({ timeout: 15_000 });
  const chip = (await chips.first().boundingBox())!;
  // As on desktop: about 30 px, not the 44 px of a form's checkbox row.
  expect(chip.height).toBeLessThan(34);
  if (mobile) {
    const hit = await chips.first().evaluate((el) => {
      const after = getComputedStyle(el, "::after");
      const r = el.getBoundingClientRect();
      const top = parseFloat(after.top);
      const bottom = parseFloat(after.bottom);
      // From the padding box (1 px border).
      return { content: after.content, height: r.height - 2 - top - bottom };
    });
    expect(hit.content).not.toBe("none");
    expect(hit.height).toBeGreaterThanOrEqual(40);
    // Just outside the chip, the point still belongs to it (as
    // hit-areas.spec.ts measures), and a click there toggles it. The chip
    // itself still toggles with a tap.
    const first = chips.first();
    await chips.nth(2).tap();
    await expect(chips.nth(2).locator("input")).toBeChecked();
    const edge = { x: chip.x + chip.width / 2, y: chip.y - 4 };
    expect(await first.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), edge)).toBe(true);
    await page.mouse.click(edge.x, edge.y);
    await expect(first.locator("input")).toBeChecked();
    // Neighbouring lines: their areas do not overlap.
    const boxes = await chips.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
    const lines = [...new Set(boxes.map((t) => Math.round(t)))].sort((a, b) => a - b);
    if (lines.length > 1) expect(lines[1] - lines[0]).toBeGreaterThanOrEqual(hit.height);
  }
}
