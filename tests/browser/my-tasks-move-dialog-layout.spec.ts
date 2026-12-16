import { test, expect, type Locator, type Page } from "@playwright/test";
import { bootstrapId } from "../helpers/bootstrap-result";

// "In Seite verschieben" with a long task title (#1036): the title under the
// dialog's heading takes at most two lines (full text as the tooltip), the
// buttons stay on one row below it, clear of the title and the close button,
// and nothing makes the dialog scroll sideways – with spaces in the title
// and without, on desktop and on phones.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function command<Input extends { action: string }>(page: Page, data: Input) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}
async function box(locator: Locator) {
  const b = await locator.boundingBox();
  expect(b).not.toBeNull();
  return b!;
}

test("the move dialog stays tidy with a long task title", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const workspaceId = bootstrapId(boot.workspace);
  await command(page, { action: "task.target", workspaceId, databaseId: null });
  const stamp = `${info.project.name}${Date.now()}`;
  const today = new Date().toISOString().slice(0, 10);
  // About 150 characters each: words, and one word without a break.
  const titles = [
    `Lange Aufgabe ${stamp} ` + "mit einem sehr ausführlichen Titel über alles Wichtige ".repeat(2).trim(),
    `Ohneleerzeichen${stamp}` + "abcdefghijklmnopqrstuvwxyz".repeat(5),
  ];
  for (const text of titles) await command(page, { action: "task.add", workspaceId, text, due: today, today, locale: "de" });

  await page.goto("/#tasks");
  const viewport = page.viewportSize()!;
  for (const text of titles) {
    const row = page.locator(".my-tasks-group li", { hasText: text });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.locator(".my-task-page").click();
    const dialog = page.getByRole("dialog", { name: /In Seite verschieben/ });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("option").first()).toBeVisible({ timeout: 15_000 });
    // On phones the sheet rises from the bottom edge (app/mobile-ux.css,
    // sheet-in): measured while it moved, the buttons (measured later) came
    // out a fraction of a pixel above the heading's end (#1214). Measured
    // once it stands still.
    await dialog.evaluate((el) =>
      Promise.all(
        el
          .getAnimations({ subtree: true })
          .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
          .map((a) => a.finished),
      ),
    );

    // The phone sheet translates while opening. Measure all boxes at rest.
    await dialog.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));

    // No sideways scrolling, inside the window.
    const overflow = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    const d = await box(dialog);
    expect(d.x).toBeGreaterThanOrEqual(-1);
    expect(d.x + d.width).toBeLessThanOrEqual(viewport.width + 1);

    // The title: two lines at most, the full text as the tooltip.
    const subtitle = dialog.locator(".modal-subtitle");
    await expect(subtitle).toHaveAttribute("title", text);
    const lines = await subtitle.evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));
    expect(lines).toBeLessThanOrEqual(2.05);
    const s = await box(subtitle);
    expect(s.x + s.width).toBeLessThanOrEqual(d.x + d.width);

    // The buttons: one row, inside the dialog, below the title, not over ✕.
    const close = await box(dialog.getByRole("button", { name: "Schließen" }));
    const heading = await box(dialog.locator(".modal-heading h2"));
    expect(heading.x + heading.width).toBeLessThanOrEqual(close.x + 1);
    const buttons = [
      dialog.getByRole("button", { name: /„Aufgaben“ öffnen/ }),
      dialog.getByRole("button", { name: "Abbrechen", exact: true }),
      dialog.getByRole("button", { name: "Verschieben", exact: true }),
    ];
    const boxes = [];
    for (const b of buttons) boxes.push(await box(b));
    for (const b of boxes) {
      expect(Math.abs(b.y - boxes[0].y)).toBeLessThanOrEqual(1);
      expect(b.height).toBeLessThanOrEqual(boxes[2].height + 1);
      expect(b.x).toBeGreaterThanOrEqual(d.x);
      expect(b.x + b.width).toBeLessThanOrEqual(d.x + d.width);
      expect(b.y).toBeGreaterThanOrEqual(heading.y + heading.height - 1);
      expect(b.y).toBeGreaterThanOrEqual(close.y + close.height - 1);
    }
    for (let i = 1; i < boxes.length; i++) expect(boxes[i].x).toBeGreaterThanOrEqual(boxes[i - 1].x + boxes[i - 1].width);

    // The destination list keeps the dialog's width.
    const list = await box(dialog.locator(".move-target-list"));
    expect(list.x).toBeGreaterThanOrEqual(d.x);
    expect(list.x + list.width).toBeLessThanOrEqual(d.x + d.width);

    await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
    await expect(dialog).toBeHidden();
  }
  expect(errors).toEqual([]);
});
