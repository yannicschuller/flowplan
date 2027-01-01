// Pins on whiteboards (#1071) and "Auf Whiteboards" (#1072): a record card
// switched to "Darstellung: Pin" in its bar shows as a small marker with
// the title, in the colour of the database's mention colour (#1066); the
// record lists the board under "Auf Whiteboards", and a click there opens
// the board at the pin, which lights up.
import { test, expect, type Page } from "@playwright/test";
import * as Y from "yjs";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.BOARD_PINS_SHOTS || "test-results/board-pins";
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  // page.create answers with the id only; the title is the one sent.
  const create = async (title: string, kind: string) => ({ ...((await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind })) as { id: string }), title });
  return { command, create };
}

test("a record card as a pin, and the record's way back to it", async ({ page }, info) => {
  test.setTimeout(180_000);
  const phone = info.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, create } = await setup(page);
  const stamp = Date.now();
  const places = await create(`Orte ${stamp}`, "database");
  const db = await (await page.request.get(`/api/pages/${places.id}`)).json();
  await command({
    action: "database.update",
    pageId: places.id,
    version: db.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "kind", name: "Art", type: "select", options: ["Stadt"], optionColors: { Stadt: "teal" } },
    ],
    views: db.database.views,
  });
  await command({ action: "database.settings", pageId: places.id, settings: { mentionColor: "kind" } });
  const harbour = await command({ action: "row.create", pageId: places.id, cells: { title: "Hafenstadt", kind: "Stadt" } });
  const board = await create(`Weltkarte ${stamp}`, "whiteboard");

  // A record card on the board, through the board's own sync.
  const data = await (await page.request.get(`/api/pages/${board.id}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  const card = new Y.Map<unknown>();
  for (const [k, v] of Object.entries({ type: "card", pageId: places.id, rowId: harbour.id, x: 100, y: 100, w: 260, h: 110, z: 1, fill: "#e0782c" })) card.set(k, v);
  doc.getMap<Y.Map<unknown>>("items").set("harbour", card);
  await command({ action: "whiteboard.sync", pageId: board.id, generation: data.whiteboard.generation, update: b64(Y.encodeStateAsUpdate(doc, before)), vector: b64(Y.encodeStateVector(doc)) });

  await page.goto(`/#page=${board.id}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  await expect(wb.locator(".wb-card")).toHaveCount(1, { timeout: 30_000 });
  await expect(wb.locator(".wb-row-card")).toContainText("Hafenstadt", { timeout: 30_000 });

  // Select the card, switch it to a pin.
  const box = (await wb.locator(".wb-card").boundingBox())!;
  await page.mouse.click(box.x + 40, box.y + 20);
  const bar = wb.getByRole("toolbar", { name: "Element gestalten" });
  await expect(bar).toBeVisible();
  await bar.getByLabel("Darstellung der Karte").selectOption("pin");
  const pin = wb.locator(".wb-pin");
  await expect(pin).toHaveCount(1);
  await expect(pin).toContainText("Hafenstadt");
  // The mention colour of the record's option (teal).
  await expect(pin.locator("circle").first()).toHaveAttribute("fill", "#0c8599");
  // Phones show the saving state in the actions menu (closed again after).
  const actions = wb.getByRole("button", { name: "Ansicht und Aktionen" });
  if (phone) await actions.click();
  await expect(wb.getByText("Gespeichert", { exact: true })).toBeVisible({ timeout: 10_000 });
  if (phone) {
    await actions.click();
    await expect(wb.getByRole("dialog", { name: "Ansicht und Aktionen" })).toHaveCount(0);
  }
  // Nothing selected: the pin on its own.
  // Off it first: Escape would close the preview the resting pointer brings.
  await page.mouse.move(5, 5);
  await page.keyboard.press("Escape");
  await expect(bar).toBeHidden();
  await page.screenshot({ path: `${shots}/pin.png` });

  // Hovering shows the quick preview of the record's link.
  const pinBox = (await pin.boundingBox())!;
  await page.mouse.move(pinBox.x + pinBox.width / 2, pinBox.y + pinBox.height / 2);
  await expect(page.locator(".link-preview")).toBeVisible({ timeout: 5_000 });

  // Stored on the element; a reload keeps the pin.
  const stored = await (await page.request.get(`/api/pages/${board.id}`)).json();
  const after = new Y.Doc();
  Y.applyUpdate(after, Buffer.from(stored.whiteboard.state, "base64"));
  expect(after.getMap<Y.Map<unknown>>("items").get("harbour")?.get("cardStyle")).toBe("pin");
  await page.reload();
  await expect(page.getByLabel("Whiteboard", { exact: true }).locator(".wb-pin")).toContainText("Hafenstadt", { timeout: 30_000 });

  // The record lists the board; a click opens it at the pin, which lights up.
  await page.goto(`/#page=${places.id}&row=${harbour.id}`);
  const list = page.getByRole("region", { name: "Auf Whiteboards" });
  await expect(list).toBeVisible({ timeout: 30_000 });
  await list.getByRole("link", { name: board.title }).click();
  const again = page.getByLabel("Whiteboard", { exact: true });
  await expect(again.locator(".wb-item.wb-flash .wb-pin")).toHaveCount(1, { timeout: 30_000 });
  await page.screenshot({ path: `${shots}/flown-to.png` });

  // Back to the card.
  const shown = (await again.locator(".wb-pin").boundingBox())!;
  await page.mouse.click(shown.x + shown.height / 2, shown.y + shown.height / 2);
  await again.getByRole("toolbar", { name: "Element gestalten" }).getByLabel("Darstellung der Karte").selectOption("card");
  await expect(again.locator(".wb-row-card")).toContainText("Hafenstadt");
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: board.id });
  await command({ action: "page.delete", pageId: places.id });
});
