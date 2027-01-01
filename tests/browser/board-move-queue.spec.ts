import { test, expect, type Locator, type Page } from "@playwright/test";

test.skip(({ isMobile }) => isMobile, "Maus-Ziehen");

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function board(page: Page, title: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${title} ${Date.now()}`, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Fertig"] },
    ],
    views: [{ id: "b", name: "Board", type: "board", filters: [], sorts: [], groupBy: "status" }],
  });
  for (const [name, status] of [["Eins", "Offen"], ["Zwei", "Offen"], ["Drei", "Offen"], ["Vier", "Fertig"]])
    await command({ action: "row.create", pageId: p.id, cells: { title: name, status } });
  const column = (name: string) => page.getByRole("region", { name: `Gruppe ${name}`, exact: true });
  const titles = (name: string) => column(name).locator(".record-card-wrap .record-card strong");
  await page.goto(`/#page=${p.id}`);
  await expect(titles("Offen")).toHaveText(["Eins", "Zwei", "Drei"]);
  return { read, column, titles, card: (name: string) => page.locator(".record-card", { hasText: name }) };
}
// The moves wait until they are let through, one by one.
async function held(page: Page) {
  const waiting: ((status: number) => void)[] = [];
  let sent = 0;
  await page.route("**/api/command", async (route) => {
    if (route.request().postDataJSON()?.action !== "row.move") return route.fallback();
    sent++;
    const status = await new Promise<number>((resolve) => waiting.push(resolve));
    if (status === 200) return route.continue();
    await route.fulfill({ status, json: { error: "Abgelehnt." } });
  });
  return {
    sent: () => sent,
    async next(status = 200) {
      await expect.poll(() => waiting.length).toBeGreaterThan(0);
      waiting.shift()!(status);
    },
  };
}
async function dragTo(page: Page, card: Locator, target: Locator) {
  await card.hover();
  await page.mouse.down();
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 6, { steps: 12 });
  await expect(page.locator(".board-drag-preview")).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator(".board-drag-preview")).toHaveCount(0);
}

test("the next card is dragged while the one before is still saving", async ({ page }) => {
  const { read, titles, card } = await board(page, "Karten nacheinander");
  const moves = await held(page);
  await dragTo(page, card("Eins"), card("Vier"));
  await expect(titles("Fertig")).toHaveText(["Eins", "Vier"]);
  await dragTo(page, card("Zwei"), card("Vier"));
  await dragTo(page, card("Drei"), card("Vier"));
  // All three stand where they were put; the server has been asked for one.
  await expect(titles("Fertig")).toHaveText(["Eins", "Zwei", "Drei", "Vier"]);
  await expect(titles("Offen")).toHaveCount(0);
  expect(moves.sent()).toBe(1);
  for (let i = 0; i < 3; i++) {
    await moves.next();
    await expect(titles("Fertig")).toHaveText(["Eins", "Zwei", "Drei", "Vier"]);
  }
  await expect
    .poll(async () => (await read()).rows.map((r: { cells: { title: string; status: string } }) => `${r.cells.title}: ${r.cells.status}`).sort())
    .toEqual(["Drei: Fertig", "Eins: Fertig", "Vier: Fertig", "Zwei: Fertig"]);
  await page.reload();
  await expect(titles("Fertig")).toHaveText(["Eins", "Zwei", "Drei", "Vier"]);
});

test("a refused card goes back with a message, the one after it stays", async ({ page }) => {
  const { titles, card } = await board(page, "Karte abgelehnt");
  const moves = await held(page);
  await dragTo(page, card("Eins"), card("Vier"));
  await dragTo(page, card("Zwei"), card("Vier"));
  await expect(titles("Fertig")).toHaveText(["Eins", "Zwei", "Vier"]);
  await moves.next(403);
  await expect(page.getByText("Abgelehnt.").first()).toBeVisible();
  await expect(titles("Offen")).toHaveText(["Eins", "Drei"]);
  await expect(titles("Fertig")).toHaveText(["Zwei", "Vier"]);
  await moves.next();
  await expect.poll(() => moves.sent()).toBe(2);
  await expect(titles("Fertig")).toHaveText(["Zwei", "Vier"]);
});
