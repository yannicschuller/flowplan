import { test, expect, type Page } from "@playwright/test";
import * as Y from "yjs";
import { boardInsert } from "./whiteboard-ui";

// Mind maps on the whiteboard (docs/specs/mind-maps.md,
// components/whiteboard/mindmap.tsx): inserting one, the keys (Tab, Enter,
// Shift+Tab, Alt+arrows, Space), panning with Space held on a topic, Delete
// and Ctrl+Z, dragging topics, the right-click menu, the phone's bar and two people on one map.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  return (await page.request.get("/api/bootstrap")).json();
}
async function newBoard(page: Page, title: string) {
  const boot = await signIn(page);
  const r = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "whiteboard" },
  });
  expect(r.ok(), await r.text()).toBe(true);
  return (await r.json()).id as string;
}
const board = (page: Page) => page.getByLabel("Whiteboard", { exact: true });
const topic = (page: Page, name: string) => board(page).getByRole("treeitem", { name, exact: true });
const editor = (page: Page) => board(page).locator("textarea.wb-editor");
// Types a topic's text into the open editor and confirms it.
async function write(page: Page, text: string) {
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
  await expect(editor(page)).toHaveCount(0);
  await expect(topic(page, text)).toBeVisible();
}
const level = (page: Page, name: string) => topic(page, name).getAttribute("aria-level");
// Whether the server has `first` before `second`.
async function storedOrder(page: Page, id: string, first: string, second: string) {
  const data = await (await page.request.get(`/api/pages/${id}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.whiteboard.state, "base64"));
  const items = Object.values(doc.getMap("items").toJSON()) as { text?: string; mindOrder?: number }[];
  const order = (text: string) => items.find((i) => i.text === text)?.mindOrder ?? NaN;
  return order(first) < order(second);
}
const toast = (page: Page) => page.locator(".toast", { hasText: "Ast gelöscht" });
const center = async (page: Page, name: string) => {
  const box = (await topic(page, name).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

// "Plan" with Alpha and Beta, Beta with B1 (built with the keyboard).
async function keyboardMap(page: Page) {
  await boardInsert(board(page), "Mindmap");
  await write(page, "Plan");
  await page.keyboard.press("Tab");
  await write(page, "Alpha");
  await page.keyboard.press("Enter");
  await write(page, "Beta");
  await page.keyboard.press("Tab");
  await write(page, "B1");
  expect(await level(page, "Plan")).toBe("1");
  expect(await level(page, "Alpha")).toBe("2");
  expect(await level(page, "Beta")).toBe("2");
  expect(await level(page, "B1")).toBe("3");
}

test("mind map: keys, folding, Space to pan, delete and undo, the menu", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Keyboard and mouse; the phone has its own test");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const id = await newBoard(page, `Mindmap ${Date.now()}`);
  await page.goto(`/#page=${id}`);
  await expect(board(page).locator("svg.wb-canvas")).toBeVisible();
  await keyboardMap(page);

  // Shift+Tab: B1 one level up, a main branch next to Beta.
  await expect(topic(page, "B1")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Shift+Tab");
  await expect.poll(() => level(page, "B1")).toBe("2");
  // Alt + outwards: back under the topic above it on its side.
  const outwards = (await center(page, "B1")).x < (await center(page, "Plan")).x ? "ArrowLeft" : "ArrowRight";
  await page.keyboard.press(`Alt+${outwards}`);
  await expect.poll(() => level(page, "B1")).toBe("3");
  // Enter on B1: B2 below it; Alt+ArrowUp moves B2 above B1, Alt+ArrowDown back.
  await page.keyboard.press("Enter");
  await write(page, "B2");
  expect(await level(page, "B2")).toBe("3");
  expect((await center(page, "B2")).y).toBeGreaterThan((await center(page, "B1")).y);
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(async () => (await center(page, "B2")).y < (await center(page, "B1")).y).toBe(true);
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(async () => (await center(page, "B2")).y > (await center(page, "B1")).y).toBe(true);
  // Arrow keys walk the map: up from B2 is B1.
  await page.keyboard.press("ArrowUp");
  await expect(topic(page, "B1")).toHaveAttribute("aria-selected", "true");

  // Space on a topic with subtopics folds it when let go, and again unfolds.
  await topic(page, "Beta").click();
  await expect(topic(page, "Beta")).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press(" ");
  await expect(topic(page, "Beta")).toHaveAttribute("aria-expanded", "false");
  await expect(topic(page, "B1")).toHaveCount(0);
  await expect(topic(page, "B2")).toHaveCount(0);
  await page.keyboard.press(" ");
  await expect(topic(page, "B1")).toBeVisible();
  // Space on a topic without subtopics changes nothing.
  await topic(page, "B1").click();
  await page.keyboard.press(" ");
  await expect(topic(page, "B1")).toHaveAttribute("aria-selected", "true");
  await expect(topic(page, "B2")).toBeVisible();

  // Space held and dragging pans the board, on a topic without subtopics
  // and on one with them – which then stays unfolded.
  const canvas = (await board(page).locator("svg.wb-canvas").boundingBox())!;
  for (const name of ["Alpha", "Beta"]) {
    await topic(page, name).click();
    const at = await center(page, name);
    // Below the map, clear of the bars (a press on a topic pans too).
    const from = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height * 0.72 };
    await page.keyboard.down(" ");
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 120, from.y + 60, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up(" ");
    const moved = await center(page, name);
    expect(Math.abs(moved.x - at.x - 120), `${name} moved with the board`).toBeLessThan(3);
    expect(Math.abs(moved.y - at.y - 60)).toBeLessThan(3);
    await expect(topic(page, name)).toHaveAttribute("aria-selected", "true");
  }
  await expect(topic(page, "Beta")).toHaveAttribute("aria-expanded", "true");
  await expect(topic(page, "B1")).toBeVisible();

  // Delete takes the whole branch, Ctrl+Z brings it back in place.
  await expect(topic(page, "Beta")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Delete");
  await expect(topic(page, "Beta")).toHaveCount(0);
  await expect(topic(page, "B1")).toHaveCount(0);
  await expect(toast(page)).toContainText("Ast gelöscht (3 Themen)");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(topic(page, "Beta")).toBeVisible();
  expect(await level(page, "B1")).toBe("3");
  expect(await level(page, "B2")).toBe("3");
  expect(await level(page, "Beta")).toBe("2");
  expect((await center(page, "B2")).y).toBeGreaterThan((await center(page, "B1")).y);

  // Right click: every action of the topic; "Unterthema hinzufügen" adds one.
  await topic(page, "Alpha").click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: /Ast löschen/ })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /Eine Ebene höher/ })).toBeVisible();
  await menu.getByRole("menuitem", { name: /Unterthema hinzufügen/ }).click();
  await write(page, "A1");
  expect(await level(page, "A1")).toBe("3");

  // The undo offer of the toast undoes the deletion, not a later edit.
  await expect(topic(page, "A1")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Delete");
  await expect(topic(page, "A1")).toHaveCount(0);
  await topic(page, "Plan").click();
  await page.keyboard.press("Tab");
  await write(page, "Gamma");
  await toast(page).getByRole("button", { name: /Rückgängig/ }).click();
  await expect(topic(page, "A1")).toBeVisible();
  await expect(topic(page, "Gamma")).toBeVisible();
  expect(await level(page, "A1")).toBe("3");
  expect(errors).toEqual([]);
});

test("mind map: dragging topics to another place", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "A finger pans the board");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const id = await newBoard(page, `Mindmap ziehen ${Date.now()}`);
  await page.goto(`/#page=${id}`);
  await expect(board(page).locator("svg.wb-canvas")).toBeVisible();
  await keyboardMap(page);
  const ghost = board(page).locator(".wb-mind-ghost");
  const take = async (name: string) => {
    const at = await center(page, name);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
  };

  // Beta onto Alpha: the map shows the result while the button is held, the
  // branch as one topic; Escape gives it up.
  const alpha = await center(page, "Alpha");
  await take("Beta");
  await page.mouse.move(alpha.x, alpha.y, { steps: 8 });
  await expect(ghost).toBeVisible();
  await expect(ghost).toContainText("+1");
  await expect(board(page).locator(".wb-mind-hole")).toHaveCount(1);
  await expect(topic(page, "B1")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(ghost).toHaveCount(0);
  await page.mouse.up();
  await expect(topic(page, "B1")).toBeVisible();
  expect(await level(page, "Beta")).toBe("2");

  // The same, let go: Beta below Alpha, B1 along with it.
  await expect.poll(async () => Math.round((await center(page, "Alpha")).y - alpha.y)).toBe(0);
  await take("Beta");
  await page.mouse.move(alpha.x, alpha.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => level(page, "Beta")).toBe("3");
  await expect(ghost).toHaveCount(0);
  await expect(topic(page, "B1")).toBeVisible();
  expect(await level(page, "B1")).toBe("4");
  await expect(topic(page, "Beta")).toHaveAttribute("aria-selected", "true");

  // It is one undo step.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => level(page, "Beta")).toBe("2");
  expect(await level(page, "B1")).toBe("3");

  // The order: Gamma below Alpha, dragged above it.
  await topic(page, "Alpha").click();
  await page.keyboard.press("Enter");
  await write(page, "Gamma");
  await expect.poll(async () => (await center(page, "Gamma")).y > (await center(page, "Alpha")).y).toBe(true);
  const box = (await topic(page, "Alpha").boundingBox())!;
  await take("Gamma");
  await page.mouse.move(box.x + box.width / 2, box.y - 4, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await center(page, "Gamma")).y < (await center(page, "Alpha")).y).toBe(true);
  expect(await level(page, "Gamma")).toBe("2");
  // A click is still a click.
  await topic(page, "Alpha").click();
  await expect(topic(page, "Alpha")).toHaveAttribute("aria-selected", "true");

  // Locked while a topic is dragged: the drag is given up. The order is on the
  // server first: a locked page takes no more changes.
  await expect.poll(() => storedOrder(page, id, "Gamma", "Alpha"), { timeout: 15_000 }).toBe(true);
  const onto = await center(page, "Alpha");
  await take("Gamma");
  await page.mouse.move(onto.x, onto.y, { steps: 8 });
  await expect(ghost).toBeVisible();
  const lock = await page.request.post("/api/command", { headers: { origin }, data: { action: "page.update", pageId: id, patch: { locked: true } } });
  expect(lock.ok(), await lock.text()).toBe(true);
  await expect(ghost).toHaveCount(0, { timeout: 15_000 });
  await page.mouse.up();
  expect(await level(page, "Gamma")).toBe("2");

  // On a locked board topics stay where they are.
  await page.reload();
  await expect(topic(page, "Gamma")).toBeVisible();
  const goal = await center(page, "Alpha");
  await take("Gamma");
  await page.mouse.move(goal.x, goal.y, { steps: 8 });
  await expect(ghost).toHaveCount(0);
  await page.mouse.up();
  expect(await level(page, "Gamma")).toBe("2");
  expect(errors).toEqual([]);
});

test("mind map on a phone: the bar of a tapped topic", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const id = await newBoard(page, `Mindmap Handy ${Date.now()}`);
  await page.goto(`/#page=${id}`);
  await expect(board(page).locator("svg.wb-canvas")).toBeVisible();
  await boardInsert(board(page), "Mindmap");
  await write(page, "Plan");
  const bar = page.getByRole("toolbar", { name: "Thema", exact: true });
  await expect(bar).toBeVisible();
  await bar.getByRole("button", { name: "Unterthema", exact: true }).click();
  await write(page, "Alpha");
  await bar.getByRole("button", { name: "Thema darunter", exact: true }).click();
  await write(page, "Beta");
  await bar.getByRole("button", { name: "Unterthema", exact: true }).click();
  await write(page, "B1");
  expect(await level(page, "B1")).toBe("3");
  await bar.getByRole("button", { name: "Ebene höher", exact: true }).click();
  await expect.poll(() => level(page, "B1")).toBe("2");
  await bar.getByRole("button", { name: "Ebene tiefer", exact: true }).click();
  await expect.poll(() => level(page, "B1")).toBe("3");
  // Fold Beta from its bar, then delete it and undo from the toast.
  await topic(page, "Beta").tap();
  await bar.getByRole("button", { name: "Einklappen", exact: true }).click();
  await expect(topic(page, "B1")).toHaveCount(0);
  await bar.getByRole("button", { name: "Ausklappen", exact: true }).click();
  await expect(topic(page, "B1")).toBeVisible();
  await bar.getByRole("button", { name: "Löschen", exact: true }).click();
  await expect(topic(page, "Beta")).toHaveCount(0);
  await toast(page).getByRole("button", { name: /Rückgängig/ }).click();
  await expect(topic(page, "Beta")).toBeVisible();
  await expect(topic(page, "B1")).toBeVisible();
  // A finger resting on a topic opens its menu; lifting it keeps the sheet.
  const hold = (await topic(page, "Beta").boundingBox())!;
  const touch = await page.context().newCDPSession(page);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: hold.x + hold.width / 2, y: hold.y + hold.height / 2 }] });
  const only = page.getByRole("menuitem", { name: "Nur dieses Thema löschen", exact: true });
  await expect(only).toBeVisible();
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await only.click();
  await expect(topic(page, "Beta")).toHaveCount(0);
  await expect(topic(page, "B1")).toBeVisible();
  await page.locator(".toast", { hasText: "Thema gelöscht" }).getByRole("button", { name: /Rückgängig/ }).click();
  await expect(topic(page, "Beta")).toBeVisible();
  // The bar stays clear of the selected topic.
  const barBox = (await bar.boundingBox())!;
  await topic(page, "Beta").tap();
  const topicBox = (await topic(page, "Beta").boundingBox())!;
  expect(topicBox.y + topicBox.height).toBeLessThanOrEqual(barBox.y);
  expect(errors).toEqual([]);
});

test("two people on one mind map: a subtopic one adds is laid out on the other's screen", async ({ page, browser }, info) => {
  test.skip(info.project.name === "mobile", "Desktop keyboard");
  const id = await newBoard(page, `Mindmap zu zweit ${Date.now()}`);
  await page.goto(`/#page=${id}`);
  await expect(board(page).locator("svg.wb-canvas")).toBeVisible();
  await keyboardMap(page);

  // A context of its own, signed in anew: the demo sign-in ends the session
  // whose cookie it is sent with (lib/auth.ts carryOverSession), so the
  // first person's cookie must not come along.
  const context = await browser.newContext({ viewport: page.viewportSize(), locale: "de-DE" });
  const other = await context.newPage();
  await signIn(other);
  await other.goto(`${origin}/#page=${id}`);
  await expect(topic(other, "B1")).toBeVisible({ timeout: 15_000 });

  // The other person adds a subtopic under Alpha; the first sees it under Alpha.
  await topic(other, "Alpha").click();
  await other.keyboard.press("Tab");
  await write(other, "A1");
  await expect(topic(page, "A1")).toBeVisible({ timeout: 15_000 });
  expect(await level(page, "A1")).toBe("3");
  // Placed beside Alpha, outwards, on both screens alike (relative to the map).
  // In widths of the central topic, so each screen's own zoom does not count.
  const place = async (p: Page) => {
    const [a, c, r] = [await center(p, "Alpha"), await center(p, "A1"), await center(p, "Plan")];
    const unit = (await topic(p, "Plan").boundingBox())!.width;
    return { side: Math.sign(c.x - a.x) === Math.sign(a.x - r.x), dx: Math.round(((c.x - r.x) / unit) * 20), dy: Math.round(((c.y - r.y) / unit) * 20) };
  };
  const there = await place(other);
  expect(there.side).toBe(true);
  await expect
    .poll(async () => {
      const here = await place(page);
      return here.side && Math.abs(here.dx - there.dx) <= 1 && Math.abs(here.dy - there.dy) <= 1;
    })
    .toBe(true);

  // The first folds Beta: folded for the other too.
  await topic(page, "Beta").click();
  await page.keyboard.press(" ");
  await expect(topic(other, "B1")).toHaveCount(0, { timeout: 15_000 });
  await context.close();
});

test("two people on one mind map: one changes it while the other drags a topic", async ({ page, browser }, info) => {
  test.skip(info.project.name === "mobile", "A finger pans the board");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const id = await newBoard(page, `Mindmap ziehen zu zweit ${Date.now()}`);
  await page.goto(`/#page=${id}`);
  await expect(board(page).locator("svg.wb-canvas")).toBeVisible();
  await keyboardMap(page);
  await topic(page, "Alpha").click();
  await page.keyboard.press("Tab");
  await write(page, "A1");
  const context = await browser.newContext({ viewport: page.viewportSize(), locale: "de-DE" });
  const other = await context.newPage();
  await signIn(other);
  await other.goto(`${origin}/#page=${id}`);
  await expect(topic(other, "A1")).toBeVisible({ timeout: 15_000 });
  const ghost = board(page).locator(".wb-mind-ghost");
  // `name` held over the middle of `over`, the button still down.
  const hold = async (name: string, over: string) => {
    const from = await center(page, name);
    const to = await center(page, over);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await expect(ghost).toBeVisible();
  };

  // The dragged topic moves (the other drags A1 below B1, where Beta keeps its
  // place): the drop still counts.
  await hold("A1", "Beta");
  const [a1, b1] = [await center(other, "A1"), await center(other, "B1")];
  await other.mouse.move(a1.x, a1.y);
  await other.mouse.down();
  await other.mouse.move(b1.x, b1.y, { steps: 8 });
  await other.mouse.up();
  await expect.poll(() => level(other, "A1")).toBe("4");
  await other.keyboard.press("Tab");
  await write(other, "A2");
  await expect(ghost).toContainText("+1", { timeout: 15_000 });
  await page.mouse.up();
  await expect.poll(() => level(page, "A1")).toBe("3");
  await expect.poll(() => level(other, "A1"), { timeout: 15_000 }).toBe("3");
  expect(await level(page, "A2")).toBe("4");

  // New topics moved the other's view: the whole map into it again.
  await other.getByRole("button", { name: "Mindmap zentrieren", exact: true }).click();

  // The target is deleted: the dragged topic stays in the map.
  await hold("A1", "Alpha");
  await topic(other, "Alpha").click();
  await other.keyboard.press("Delete");
  await expect(topic(page, "Alpha")).toHaveCount(0, { timeout: 15_000 });
  await page.mouse.up();
  await expect(ghost).toHaveCount(0);
  await expect(topic(page, "A1")).toBeVisible();
  await expect(topic(page, "A2")).toBeVisible();

  // The dragged topic is deleted: the drag ends with nothing, the rest stays.
  await expect.poll(async () => (await level(other, "A1")) === (await level(page, "A1")), { timeout: 15_000 }).toBe(true);
  await hold("A1", "Plan");
  await topic(other, "A1").click();
  await other.keyboard.press("Delete");
  await expect(ghost).toHaveCount(0, { timeout: 15_000 });
  await page.mouse.up();
  await expect(topic(page, "A1")).toHaveCount(0);
  await expect(topic(page, "Beta")).toBeVisible();
  await expect(topic(page, "B1")).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});
