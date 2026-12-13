import { test, expect, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { createdResult } from "../helpers/created-result";

// Two pages side by side in the split view (#988): choosing text or blocks in
// one frame, or dragging on a whiteboard there, chooses nothing in the
// document of the other frame – no tinted blocks, no rectangle, no block
// handle following the pointer – while a rectangle in that document itself
// still chooses its blocks.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.SPLIT_SHOTS;

async function setup(page: Page) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `split-selection:${uid}`, "Selma Split", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3_600_000);
  db.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "workspace.create", name: "Auswahl" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = async (title: string, kind: string) =>
    createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind })).id;
  const { htmlState } = await import("../../modules/document-model/document-server");
  const fill = async (id: string, words: string[]) => {
    const { generation } = await (await page.request.get(`/api/pages/${id}`)).json();
    const html = words.map((w) => `<p>${w} ${"Wort ".repeat(12)}</p>`).join("");
    await command({ action: "document.sync", pageId: id, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  };
  const left = await create("Links", "document"),
    right = await create("Rechts", "document"),
    board = await create("Tafel", "whiteboard");
  await fill(left, ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot"]);
  await fill(right, ["Eins", "Zwei", "Drei", "Vier", "Fünf", "Sechs"]);
  return { left, right, board };
}

const inRight = (page: Page, selector: string) => page.locator(`.split-pane ${selector}`);
const inLeft = (page: Page, selector: string) => page.locator(`.split-primary ${selector}`);

// Nothing chosen or hovered in the document of the right frame (its
// rectangle, .block-select-band, lies in the page's body: counted there).
async function rightUntouched(page: Page) {
  await expect(inRight(page, ".document-block-marked")).toHaveCount(0);
  await expect(inRight(page, ".document-block-handle.hovered")).toHaveCount(0);
  await expect(inRight(page, ".document-block-handle.selected")).toHaveCount(0);
}

test("split view: a selection in one frame stays out of the other (#988)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The split view needs a wide window.");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { left, right } = await setup(page);

  // Two documents side by side (?split=<id>: the right frame's page in the
  // address, modules/app-shell/ui/frame-tabs.tsx).
  await page.goto(`/?split=${right}#page=${left}`);
  await expect(inLeft(page, ".ProseMirror").getByText(/^Alpha/)).toBeVisible({ timeout: 30_000 });
  await expect(inRight(page, ".ProseMirror").getByText(/^Eins/)).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => !document.documentElement.dataset.viewTransition);
  const rightText = (await inRight(page, ".ProseMirror").boundingBox())!;
  const primary = (await page.locator(".split-primary").boundingBox())!;
  const bravo = (await inLeft(page, ".ProseMirror p").nth(1).boundingBox())!;
  const echo = (await inLeft(page, ".ProseMirror p").nth(4).boundingBox())!;

  // Text chosen with the mouse in the left document, to the end of its lines
  // (within reach of the right document's handles).
  await page.mouse.move(bravo.x + 4, bravo.y + 6);
  await page.mouse.down();
  await page.mouse.move(bravo.x + bravo.width - 6, echo.y + 6, { steps: 12 });
  await rightUntouched(page);
  await page.mouse.up();
  expect(await page.evaluate(() => String(window.getSelection() ?? ""))).toContain("Charlie");
  await rightUntouched(page);

  // A rectangle from the right margin of the left document towards the
  // divider: blocks of the left document only.
  const start = { x: primary.x + primary.width - 16, y: bravo.y + 4 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x - 40, echo.y + 6, { steps: 10 });
  // One rectangle (it lies in the page's body): the left document's alone.
  await expect(page.locator(".block-select-band")).toHaveCount(1);
  await expect.poll(() => inLeft(page, ".document-block-marked").count()).toBeGreaterThan(0);
  await rightUntouched(page);
  if (shots) await page.screenshot({ path: `${shots}/split-selection-band.png` });
  await page.mouse.up();
  await rightUntouched(page);
  await page.keyboard.press("Escape");

  // The right document's own rectangle still works.
  const zwei = (await inRight(page, ".ProseMirror p").nth(1).boundingBox())!;
  const vier = (await inRight(page, ".ProseMirror p").nth(3).boundingBox())!;
  await page.mouse.move(rightText.x + rightText.width + 30, zwei.y + 4);
  await page.mouse.down();
  await page.mouse.move(rightText.x + rightText.width - 40, vier.y + 6, { steps: 10 });
  await expect.poll(() => inRight(page, ".document-block-marked").count()).toBeGreaterThan(0);
  await expect(inLeft(page, ".document-block-marked")).toHaveCount(0);
  await page.mouse.up();
  await page.keyboard.press("Escape");
  await expect(inRight(page, ".document-block-marked")).toHaveCount(0);

  expect(errors).toEqual([]);
});

test("split view: dragging on a whiteboard chooses nothing in the document beside it (#988)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The split view needs a wide window.");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { right, board } = await setup(page);
  // The board on the left, the document on the right: the board's selection
  // rectangle, dragged towards the document, chooses nothing there.
  await page.goto(`/?split=${right}#page=${board}`);
  const wb = inLeft(page, ".wb-canvas");
  await expect(wb).toBeVisible({ timeout: 30_000 });
  await expect(inRight(page, ".ProseMirror").getByText(/^Eins/)).toBeVisible();
  const canvas = (await wb.boundingBox())!;
  const eins = (await inRight(page, ".ProseMirror p").first().boundingBox())!;
  const sechs = (await inRight(page, ".ProseMirror p").nth(5).boundingBox())!;
  const x0 = canvas.x + canvas.width - 160;
  await page.mouse.move(x0, eins.y + 4);
  await page.mouse.down();
  await page.mouse.move(canvas.x + canvas.width - 20, sechs.y + 6, { steps: 12 });
  await rightUntouched(page);
  await expect(page.locator(".block-select-band")).toHaveCount(0);
  if (shots) await page.screenshot({ path: `${shots}/split-selection-board.png` });
  await page.mouse.up();
  await rightUntouched(page);
  expect(errors).toEqual([]);
});
