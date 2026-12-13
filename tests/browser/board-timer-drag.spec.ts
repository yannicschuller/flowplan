import { test, expect, type Locator } from "@playwright/test";

test.skip(({ isMobile }) => isMobile, "Maus-Ziehen");

// #1039: the running timer's button on a board card stayed behind at the
// card's old place while the card was dragged. It now travels in the lifted
// copy of the card, the placeholder hides it, and after the drop it sits on
// the card in its new column.
test("#1039: the running timer travels with a dragged board card", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const db = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Timer-Board ${info.project.name} ${Date.now()}`,
    kind: "database",
  });
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Fertig"] },
      { id: "spent", name: "Aufwand", type: "time" },
    ],
    views: [{ id: "board", name: "Board", type: "board", filters: [], sorts: [], groupBy: "status", timerField: "spent" }],
  });
  const angebot = await command({ action: "row.create", pageId: db.id, cells: { title: "Angebot", status: "Offen" } });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Rechnung", status: "Fertig" } });
  await command({ action: "time.start", pageId: db.id, rowId: angebot.id, fieldId: "spent" });

  await page.goto(`/#page=${db.id}`);
  const column = (name: string) => page.getByRole("region", { name: `Gruppe ${name}`, exact: true });
  const stop = column("Offen").getByRole("button", { name: "Zeiterfassung stoppen: Angebot", exact: true });
  await expect(stop).toBeVisible({ timeout: 30_000 });

  const inside = async (inner: Locator, outer: Locator) => {
    const a = (await inner.boundingBox())!,
      b = (await outer.boundingBox())!;
    expect(a.x).toBeGreaterThanOrEqual(b.x - 1);
    expect(a.y).toBeGreaterThanOrEqual(b.y - 1);
    expect(a.x + a.width).toBeLessThanOrEqual(b.x + b.width + 1);
    expect(a.y + a.height).toBeLessThanOrEqual(b.y + b.height + 1);
  };

  const card = column("Offen").locator(".record-card", { hasText: "Angebot" });
  const target = column("Fertig").locator(".record-card", { hasText: "Rechnung" });
  const from = (await card.boundingBox())!;
  await page.mouse.move(from.x + 30, from.y + 12);
  await page.mouse.down();
  const to = (await target.boundingBox())!;
  await page.mouse.move(to.x + to.width / 2, to.y + to.height - 4, { steps: 12 });

  // During the drag: the copy of the card carries the running timer, inside
  // its box, and the placeholder left behind shows no timer.
  const preview = page.locator(".board-drag-preview > .record-card");
  await expect(preview).toHaveCount(1);
  const pill = preview.locator(".row-timer-copy.running");
  await expect(pill).toBeVisible();
  await expect(pill.getByRole("timer", { includeHidden: true })).toHaveText(/^\d+:\d\d:\d\d$/);
  await inside(pill, preview);
  await expect(stop).toBeHidden();
  // It keeps following the pointer.
  await page.mouse.move(to.x + to.width / 2 + 20, to.y + to.height + 10, { steps: 6 });
  await inside(pill, preview);
  const pillBox = (await pill.boundingBox())!;
  expect(Math.abs(pillBox.y - from.y)).toBeGreaterThan(5);

  await page.mouse.up();
  // After the drop: on the card in its new column.
  await expect(column("Fertig").locator(".record-card-wrap .record-card strong")).toHaveText(["Rechnung", "Angebot"]);
  await expect(page.locator(".board-drag-preview")).toHaveCount(0);
  const moved = column("Fertig").locator(".record-card-wrap", { hasText: "Angebot" });
  const landed = moved.getByRole("button", { name: "Zeiterfassung stoppen: Angebot", exact: true });
  await expect(landed).toBeVisible();
  await expect(column("Offen").getByRole("button", { name: /Zeiterfassung/ })).toHaveCount(0);
  // Once the card has glided into place.
  await expect
    .poll(async () => {
      const a = (await landed.boundingBox())!,
        b = (await moved.locator(".record-card").boundingBox())!;
      return a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height;
    })
    .toBe(true);
  await expect
    .poll(async () => (await read()).rows.find((r: { id: string }) => r.id === angebot.id).cells.status)
    .toBe("Fertig");
  expect(errors).toEqual([]);
});
