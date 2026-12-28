import { test, expect, type Page } from "@playwright/test";
import { openViewSettings, escapeViewSettings, closeViewSettings } from "./database-controls";

// #1014: calmer board cards. Columns are tinted with their option's colour
// by default ("Spalten einfärben" turns it off, kept with the view); cards
// show the title, then related records, people, dates and the rest on
// lines of their own, without empty properties; related records are grey,
// not accent links; the drag handle and the "open" mark appear on hover or
// keyboard focus with a mouse and stay on touch screens; a database's
// active chips are neutral, not in the accent colour.
async function setup(page: Page, title: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const read = async (id: string) => (await page.request.get(`/api/pages/${id}`)).json();
  const space = boot.spaces[0].id;
  const projects = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: space, title: `Projekte ${title}`, kind: "database" });
  const project = await command({ action: "row.create", pageId: projects.id, cells: { title: "Retainer" } });
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: space, title, kind: "database" });
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await read(db.id)).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "note", name: "Notiz", type: "text" },
      { id: "due", name: "Fällig", type: "date" },
      { id: "owner", name: "Person", type: "person" },
      { id: "project", name: "Projekt", type: "relation", relationPage: projects.id },
      { id: "status", name: "Status", type: "select", options: ["Geplant", "Fertig"], optionColors: { Geplant: "purple", Fertig: "green" } },
    ],
    // The view lists the properties in another order than the card shows.
    views: [{ id: "board", name: "Board", type: "board", groupBy: "status", filters: [], sorts: [], hiddenFields: ["status"], fieldOrder: ["title", "note", "due", "owner", "project", "status"] }],
  });
  const projectId = project.id ?? project.row?.id;
  await command({ action: "row.create", pageId: db.id, cells: { title: "Mit allem", status: "Geplant", note: "Druckfreigabe", due: "2026-11-20", owner: boot.user.id, project: [projectId] } });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Ohne Datum", status: "Geplant", owner: boot.user.id, project: [projectId] } });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Ohne Status" } });
  return { db, read };
}
// #1822, #1823: a card shows what the view shows. A hidden date stays
// hidden, and a visible checkbox is there with its name, ticked or not.
test("gallery cards: hidden dates stay hidden, checkboxes show ticked or not", async ({ page }, info) => {
  const { db, read } = await setup(page, `Karten ${info.project.name} ${Date.now()}`);
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const update = async (hiddenFields: string[]) => {
    const { database } = await read(db.id);
    const response = await page.request.post("/api/command", {
      headers: { origin },
      data: {
        action: "database.update",
        pageId: db.id,
        version: database.version,
        fields: database.fields.some((f: { id: string }) => f.id === "paid") ? database.fields : [...database.fields, { id: "paid", name: "Bezahlt", type: "checkbox" }],
        views: [{ id: "cards", name: "Karten", type: "gallery", filters: [], sorts: [], hiddenFields }],
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
  };
  await update(["due"]);
  const paid = await page.request.post("/api/command", { headers: { origin }, data: { action: "row.create", pageId: db.id, cells: { title: "Rechnung", due: "2026-11-20", paid: true } } });
  expect(paid.ok()).toBe(true);
  await page.goto(`/#page=${db.id}`);
  const open = page.locator(".record-card", { hasText: "Mit allem" });
  const done = page.locator(".record-card", { hasText: "Rechnung" });
  await expect(open).toBeVisible({ timeout: 30_000 });
  await expect(open.locator(".card-check")).toHaveText("Bezahlt: Nicht abgehakt");
  await expect(done.locator(".card-check")).toHaveText("Bezahlt: Abgehakt");
  await expect(done.locator(".check-display.checked")).toBeVisible();
  await expect(open.locator(".date-cell")).toHaveCount(0);
  await expect(done.locator(".date-cell")).toHaveCount(0);

  await update(["paid"]);
  await page.reload();
  await expect(open.locator(".date-cell")).toHaveCount(1);
  await expect(page.locator(".card-check")).toHaveCount(0);
});
const opacity = (el: Element) => getComputedStyle(el).opacity;

test("#1014: tinted columns, card lines, grey relations, neutral chips", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { db, read } = await setup(page, `Ruhige Karten ${info.project.name} ${Date.now()}`);
  await page.goto(`/#page=${db.id}`);
  const board = page.locator(".board");
  const full = page.locator(".record-card", { hasText: "Mit allem" });
  await expect(full).toBeVisible({ timeout: 30_000 });

  // Tinted by default: the option's colour as a light background; the
  // column without a value stays neutral.
  await expect(board).toHaveClass(/board-tinted/);
  const planned = page.locator(".board-column", { has: page.locator("header", { hasText: "Geplant" }) });
  await expect(planned).toHaveClass(/column-tinted/);
  await expect(planned).toHaveClass(/opt-purple/);
  expect(await planned.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  const none = page.locator(".board-column", { has: page.locator(".record-card", { hasText: "Ohne Status" }) });
  await expect(none).not.toHaveClass(/column-tinted/);

  // Fixed lines: relation, people, date, the rest – not the view's order.
  await expect(full.locator(".card-row")).toHaveCount(4);
  expect(await full.locator(".card-row").evaluateAll((rows) => rows.map((r) => r.className.replace("card-row ", "")))).toEqual([
    "card-row-relation",
    "card-row-people",
    "card-row-date",
    "card-row-other",
  ]);
  // The title is the largest and boldest text on the card.
  const sizes = await full.evaluate((card) => {
    const title = getComputedStyle(card.querySelector(":scope > strong")!);
    const line = getComputedStyle(card.querySelector(".card-row")!);
    return { title: parseFloat(title.fontSize), weight: Number(title.fontWeight), line: parseFloat(line.fontSize) };
  });
  expect(sizes.title).toBeGreaterThan(sizes.line);
  expect(sizes.weight).toBeGreaterThanOrEqual(600);

  // Empty properties take no line and show no "—".
  const bare = page.locator(".record-card", { hasText: "Ohne Datum" });
  await expect(bare.locator(".card-row-date")).toHaveCount(0);
  await expect(bare.locator(".card-row-other")).toHaveCount(0);
  await expect(bare).not.toContainText("—");
  await expect(page.locator(".record-card", { hasText: "Ohne Status" }).locator(".card-properties")).toHaveCount(0);

  // The related record: grey text with a dot, still a link.
  const link = full.locator(".relation-links a", { hasText: "Retainer" });
  await expect(link.locator(".relation-dot")).toBeVisible();
  const colors = await link.evaluate((a) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--secondary)";
    document.body.append(probe);
    const secondary = getComputedStyle(probe).color;
    probe.style.color = "var(--blue)";
    const accent = getComputedStyle(probe).color;
    probe.remove();
    return { link: getComputedStyle(a).color, secondary, accent };
  });
  expect(colors.link).toBe(colors.secondary);
  expect(colors.link).not.toBe(colors.accent);
  await expect(link).toHaveAttribute("href", /#page=/);

  // The group setting is active ("Status") but not in the accent colour: in
  // the desktop's view settings, on a phone the Group tool (#1605).
  const panel = info.project.name === "desktop" ? await openViewSettings(page, "root") : null;
  const group = panel
    ? panel.getByRole("button", { name: /^Gruppieren/ }).locator(".panel-row-value")
    : page.locator(".phone-tool.active").filter({ hasText: "Gruppieren" });
  await expect(group).toBeVisible();
  if (panel) await expect(group).toContainText("Status");
  expect(await group.evaluate((el) => getComputedStyle(el).color)).not.toBe(colors.accent);
  if (panel) await closeViewSettings(panel);

  if (info.project.name === "desktop") {
    // Handle and the pencil and "…": hidden until hover or keyboard focus,
    // and nothing moves when they appear.
    const wrap = page.locator(".record-card-wrap", { hasText: "Mit allem" });
    const handle = wrap.locator(".row-order-handle");
    const actions = wrap.locator(".card-actions");
    await page.mouse.move(5, 5);
    await expect.poll(() => handle.evaluate(opacity)).toBe("0");
    await expect.poll(() => actions.evaluate(opacity)).toBe("0");
    const before = await full.boundingBox();
    await full.hover();
    await expect.poll(() => handle.evaluate(opacity)).toBe("1");
    await expect.poll(() => actions.evaluate(opacity)).toBe("1");
    expect(await full.boundingBox()).toEqual(before);
    await page.mouse.move(5, 5);
    await expect.poll(() => handle.evaluate(opacity)).toBe("0");
    await full.focus();
    await expect.poll(() => handle.evaluate(opacity)).toBe("1");
  } else {
    // Touch screens and phones: always there.
    const handle = page.locator(".record-card-wrap", { hasText: "Mit allem" }).locator(".row-order-handle");
    await expect.poll(() => handle.evaluate(opacity)).toBe("1");
  }

  // Off in "Ansicht konfigurieren": no tint, kept with the view.
  const settings = await openViewSettings(page, "more");
  const tint = settings.getByRole("checkbox", { name: "Spalten einfärben", exact: true });
  await expect(tint).toBeChecked();
  await tint.uncheck();
  await expect.poll(async () => (await read(db.id)).database.views[0].tintColumns).toBe(false);
  await escapeViewSettings(page, settings);
  await expect(board).not.toHaveClass(/board-tinted/);
  await expect(planned).not.toHaveClass(/column-tinted/);
  await page.reload();
  await expect(page.locator(".record-card", { hasText: "Mit allem" })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".board")).not.toHaveClass(/board-tinted/);
  expect(errors).toEqual([]);
});
