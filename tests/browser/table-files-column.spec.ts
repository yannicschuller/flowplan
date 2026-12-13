import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

// #927: in a table with a Files property (e.g. after turning file pages
// into records, #905) the Files column looked cut off on the right. A
// file's chip was up to 160 px wide, wider than the cell's content box
// (156 px in a 180 px column): the column clipped it and the cell drew its
// own "…" at the column's edge, and the chip's name was cut mid-letter
// (text-overflow did nothing on the chip, a flex container). The chip now
// stays inside its cell with the name's own ellipsis – with the sidebar
// shown and hidden.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

const LONG = [
  "https://example.com/unterlagen/Alignment_whitepaper_2025_final_version_1.pdf",
  "https://example.com/unterlagen/Angebot_Kunde_Mustermann_2026-03_ueberarbeitet.docx",
];

// What sticks out of a Files cell or of the table, in px (0: nothing).
const overflow = (page: Page) =>
  page.evaluate(() => {
    const table = document.querySelector<HTMLTableElement>("table.configurable-table")!;
    const scroller = table.parentElement!;
    const heads = [...table.tHead!.rows[0].cells];
    const column = heads.findIndex((th) => th.textContent?.includes("Dateien 927"));
    const last = heads[heads.length - 1].getBoundingClientRect();
    let chip = 0;
    let name = 0;
    let row = 0;
    let named = 0;
    for (const tr of table.tBodies[0].rows) {
      const td = tr.cells[column];
      if (!td) continue;
      const box = td.getBoundingClientRect();
      const style = getComputedStyle(td);
      const right = box.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
      for (const c of td.querySelectorAll<HTMLElement>(".file-chip")) {
        chip = Math.max(chip, c.getBoundingClientRect().right - right);
        // The chip itself does not overflow: only its name, with an ellipsis.
        name = Math.max(name, c.scrollWidth - c.clientWidth);
        const label = c.querySelector<HTMLElement>(".file-chip-name");
        if (label && label.scrollWidth > label.clientWidth && getComputedStyle(label).textOverflow === "ellipsis") named++;
      }
      // Every row reaches as far as the header (the "+" column).
      row = Math.max(row, Math.abs(tr.cells[tr.cells.length - 1].getBoundingClientRect().right - last.right));
    }
    // The scroller reaches the table's last column.
    const scroll = table.getBoundingClientRect().right - scroller.getBoundingClientRect().left - scroller.scrollWidth;
    return { chip: Math.max(0, chip), name: Math.max(0, name), row, scroll: Math.max(0, scroll), named };
  });

test("#927: the Files column is not cut off on the right, with the sidebar shown or hidden", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the sidebar shown and hidden on a wide screen");
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = createdResult(await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Dateien ${Date.now()}`,
    kind: "database",
  }));
  const initial = await (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: initial.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "media", name: "Dateien 927", type: "files" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  for (const [i, url] of LONG.entries()) await command({ action: "row.create", pageId: db.id, cells: { title: `Eintrag ${i}`, media: [url] } });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Kurz", media: ["https://example.com/a.pdf"] } });

  await page.goto(`/#page=${db.id}`);
  const skip = page.getByRole("dialog").getByRole("button", { name: "Überspringen" });
  if (await skip.waitFor({ timeout: 5000 }).then(() => true, () => false)) await skip.click();
  const table = page.locator("table.configurable-table");
  await expect(table.locator(".file-chip")).toHaveCount(3, { timeout: 30_000 });
  const shell = page.locator(".app-shell");

  const clean = { chip: 0, name: 0, row: 0, scroll: 0, named: LONG.length };
  const check = async () => {
    await expect.poll(async () => {
      const o = await overflow(page);
      // Sub-pixel layout: half a pixel is not a cut.
      return { chip: o.chip > 0.5 ? o.chip : 0, name: o.name, row: o.row > 0.5 ? o.row : 0, scroll: o.scroll > 0.5 ? o.scroll : 0, named: o.named };
    }).toEqual(clean);
  };

  await expect(shell).not.toHaveClass(/\bdesktop-collapsed\b/);
  await check();
  await page.locator(".sidebar-hide").click();
  await expect(shell).toHaveClass(/\bdesktop-collapsed\b/);
  await check();
  await page.locator(".topbar .mobile-menu").click();
  await expect(shell).not.toHaveClass(/\bdesktop-collapsed\b/);
  await check();
});
