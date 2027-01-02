import { test, expect, type Page } from "@playwright/test";
import { toggleReadingMode } from "./page-top-bar";

// The card of a mentioned person (#2081, components/person-mentions.ts,
// components/link-preview.tsx): with Tab and Enter and by a tap where a text
// is read; in a text being written with Enter on the selected mention, which
// is no Tab stop there.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page, more = "") {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const me = boot.user as { id: string; name: string; email: string };
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Erwähnt ${Date.now()}`, kind: "document" });
  const { htmlState } = await import("../../lib/document-server");
  await command({
    action: "document.sync",
    pageId: id,
    generation: (await (await page.request.get(`/api/pages/${id}`)).json()).generation,
    update: Buffer.from(htmlState(`<p>Frag <span data-mention="${me.id}" class="mention">@${me.name}</span> dazu, sie weiß es.</p>${more}`)).toString("base64"),
  });
  return { id, me, command, text: page.getByLabel("Dokumentinhalt", { exact: true }), card: page.getByRole("dialog", { name: me.name, exact: true }) };
}

test("a mentioned person's card opens with the keyboard and by a tap, in reading mode", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { id, me, text, card } = await setup(page);
  await page.goto(`/#page=${id}`);
  const mention = text.locator("span[data-mention]");
  await expect(mention).toHaveText(`@${me.name}`, { timeout: 30_000 });
  // While the text is written it is a part of it.
  await expect(mention).not.toHaveAttribute("role", "button");
  await toggleReadingMode(page);
  await expect(text).toHaveAttribute("contenteditable", "false");
  const button = text.getByRole("button", { name: `@${me.name}`, exact: true });
  await expect(button).toHaveAttribute("tabindex", "0");
  if (info.project.name === "mobile") {
    await button.tap();
    await expect(card).toContainText(me.email);
    // It stays until the next tap beside it.
    await page.waitForTimeout(600);
    await expect(card).toBeVisible();
    await text.locator("p").first().tap({ position: { x: 4, y: 4 } });
    await expect(card).toHaveCount(0);
    expect(errors).toEqual([]);
    return;
  }
  for (const key of ["Enter", "Space"]) {
    await button.press(key);
    await expect(card).toBeFocused();
    await expect(card).toContainText(me.email);
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    await expect(button).toBeFocused();
  }
  // Tab goes on behind the mention, not into the start of the page.
  await button.press("Enter");
  await expect(card).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(card).toHaveCount(0);
  await expect(button).toBeFocused();
  // Written again, it is a part of the text.
  await toggleReadingMode(page, "Bearbeiten");
  await expect(mention).not.toHaveAttribute("role", "button");
  expect(errors).toEqual([]);
});

test("in a text being written Enter opens the card of the selected mention, Escape leads back into the text", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "A keyboard.");
  const { id, me, text, card } = await setup(page);
  await page.goto(`/#page=${id}`);
  const line = text.locator("p").first();
  await expect(line).toHaveText(`Frag @${me.name} dazu, sie weiß es.`, { timeout: 30_000 });
  await line.click();
  await page.keyboard.press("Home");
  // Over "Frag " the next step selects the mention.
  for (const _ of "Frag ") await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(text.locator("span[data-mention]")).toHaveClass(/ProseMirror-selectednode/);
  await page.keyboard.press("Enter");
  await expect(card).toBeFocused();
  await expect(card).toContainText(me.email);
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await expect(text).toBeFocused();
  // Still selected: the next arrow goes behind it, nothing was replaced.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type(",");
  await expect(line).toHaveText(`Frag @${me.name}, dazu, sie weiß es.`);
});

test("a person mentioned in a comment has the card too", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The comments panel's phone layout has its own specs.");
  const { id, me, command, card } = await setup(page);
  await command({ action: "profile.commentMargin", commentMargin: false });
  await command({
    action: "comment.create",
    pageId: id,
    body: "",
    content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Das klärt " }, { type: "mention", attrs: { userId: me.id, label: me.name } }] }] },
  });
  await page.goto(`/#page=${id}`);
  await page.getByTitle("Kommentare", { exact: true }).click();
  const button = page.locator(".comments-panel .comment").getByRole("button", { name: `@${me.name}`, exact: true });
  await button.press("Enter");
  await expect(card).toBeFocused();
  await expect(card).toContainText(me.email);
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();
  // Pointing at it shows the same.
  await page.keyboard.press("Tab");
  await button.hover();
  await expect(card).toBeVisible();
});

test("in a presentation Enter and a click on a mention open the card, the slide stays; Escape closes the card first", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "A keyboard.");
  // Without the full screen, which the browser itself leaves with Escape.
  await page.addInitScript(() => void (Element.prototype.requestFullscreen = () => Promise.reject(new Error("no full screen"))));
  const { id, me, text, card } = await setup(page, "<h2>Zweite</h2><p>Ende</p>");
  await page.goto(`/#page=${id}`);
  await expect(text.locator("span[data-mention]")).toHaveText(`@${me.name}`, { timeout: 30_000 });
  await text.getByText("Ende").click();
  await page.keyboard.press("ControlOrMeta+Alt+p");
  const show = page.locator(".presentation");
  const counter = show.locator(".presentation-counter");
  await expect(counter).toHaveText("Folie 1 von 2");
  const mention = show.getByRole("button", { name: `@${me.name}`, exact: true });
  for (const key of ["Enter", "Space"]) {
    await mention.press(key);
    await expect(card).toBeFocused();
    await expect(card).toContainText(me.email);
    await expect(counter).toHaveText("Folie 1 von 2");
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    await expect(mention).toBeFocused();
    await expect(show).toBeVisible();
  }
  await mention.click();
  await expect(card).toBeVisible();
  await expect(counter).toHaveText("Folie 1 von 2");
});

test("on a flashcard Enter and a press on a mention open the card and do not turn it over", async ({ page }, info) => {
  const { me, command, card } = await setup(page);
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const deck = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Kartei ${Date.now()}`, kind: "database", databaseKind: "flashcards" })).id as string;
  await command({ action: "study.settings", pageId: deck, settings: { version: 1, front: { document: "above" }, back: { document: "below" } } });
  const rowId = (await command({ action: "row.create", pageId: deck, cells: { title: "Zuständig" } })).id as string;
  const { generation } = await (await page.request.get(`/api/pages/${deck}/rows/${rowId}`)).json();
  const { htmlState } = await import("../../lib/document-server");
  await command({
    action: "row.document.sync",
    pageId: deck,
    rowId,
    generation,
    update: Buffer.from(htmlState(`<p>Was macht <span data-mention="${me.id}" class="mention">@${me.name}</span>?</p><hr><p>Die Abrechnung.</p>`)).toString("base64"),
  });
  await page.goto(`/#page=${deck}`);
  await page.getByRole("button", { name: "Lernen starten" }).click();
  const session = page.getByRole("dialog", { name: /^Lernen: / });
  const mention = session.locator(".study-front").getByRole("button", { name: `@${me.name}`, exact: true });
  await expect(mention).toBeVisible();
  if (info.project.name === "mobile") {
    await mention.tap();
    await expect(card).toContainText(me.email);
    // A tap on the card presses nothing under it, one beside it only closes
    // it, the next one turns the flashcard.
    await card.tap();
    await expect(card).toBeVisible();
    await expect(session.locator(".study-back")).toHaveCount(0);
    const front = session.locator(".study-front");
    await front.tap({ position: { x: 4, y: 4 } });
    await expect(card).toHaveCount(0);
    await expect(session.locator(".study-back")).toHaveCount(0);
    await front.tap({ position: { x: 4, y: 4 } });
    await expect(session.locator(".study-back")).toBeVisible();
    return;
  } else {
    await mention.press("Enter");
    await expect(card).toBeFocused();
    await expect(card).toContainText(me.email);
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    await expect(mention).toBeFocused();
    await expect(session).toBeVisible();
    await mention.click();
    await expect(card).toBeVisible();
  }
  await expect(session.locator(".study-back")).toHaveCount(0);
});
