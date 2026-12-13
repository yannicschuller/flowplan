import { test, expect, type Page } from "@playwright/test";
import { boardView } from "./whiteboard-ui";
import { createdResult } from "../helpers/created-result";

// A whiteboard page fills the whole area below the app's top bar (#994):
// no frame around the board, no page that scrolls; title, icon, tags and
// properties float in a card at the board's top left, collapsible to the
// title (kept per device, collapsed on phones at first).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function boardPage(page: Page, title: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "whiteboard" },
  });
  expect(created.ok(), await created.text()).toBe(true);
  return createdResult(await created.json());
}

test("a whiteboard page fills the page, its title card collapses and edits the title", async ({ page }, info) => {
  const mobile = info.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const board = await boardPage(page, `Desktop inspo ${Date.now()}`);
  await page.goto(`/#page=${board.id}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  await expect(wb.locator(".wb-canvas")).toBeVisible();
  // Beside the board in the page, not inside its region.
  const card = page.getByRole("group", { name: "Seite", exact: true });
  await expect(wb.locator(".wb-title-card")).toHaveCount(0);
  await expect(card).toBeVisible();
  const title = card.getByLabel("Seitentitel", { exact: true });
  await expect(title).toHaveValue(/^Desktop inspo/);

  // Edge to edge in the frame's scroll box, which does not scroll.
  const scroll = page.locator(".main-scroll");
  const [frame, area] = [(await scroll.boundingBox())!, (await wb.boundingBox())!];
  expect(Math.abs(area.x - frame.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(area.y - frame.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(area.x + area.width - (frame.x + frame.width))).toBeLessThanOrEqual(1);
  expect(Math.abs(area.y + area.height - (frame.y + frame.height))).toBeLessThanOrEqual(1);
  expect(await scroll.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
  // The page's own head is not drawn above the board as well.
  await expect(page.locator(".page-content > .document-header")).toHaveCount(0);

  // Open on a computer, collapsed on a phone at first.
  const toggle = card.locator(".wb-title-card-toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", mobile ? "false" : "true");
  if (mobile) {
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
  }
  // Tags and properties in the card.
  await expect(card.getByRole("button", { name: "Tag", exact: true })).toBeVisible();
  // Related pages and sub-pages folded away in it.
  const links = card.getByRole("button", { name: "Verwandte Seiten und Unterseiten", exact: true });
  await expect(links).toHaveAttribute("aria-expanded", "false");
  await links.click();
  await expect(card.getByRole("button", { name: "Unterseite hinzufügen" })).toBeVisible();
  await links.click();
  await expect(card.getByRole("button", { name: "Unterseite hinzufügen" })).toHaveCount(0);

  // The board's tools stay clear of the card: the rail below it on a
  // computer, undo and redo below it on a phone.
  const below = mobile ? wb.getByRole("toolbar", { name: "Rückgängig und Wiederholen", exact: true }) : wb.getByRole("toolbar", { name: "Werkzeuge", exact: true });
  await expect
    .poll(async () => {
      const [c, b] = [(await card.boundingBox())!, (await below.boundingBox())!];
      return b.y - (c.y + c.height);
    })
    .toBeGreaterThanOrEqual(0);
  // "Moderation" stays top right, clear of the card.
  if (!mobile) {
    const moderation = wb.getByRole("button", { name: "Moderation", exact: true });
    const [c, m] = [(await card.boundingBox())!, (await moderation.boundingBox())!];
    expect(m.x).toBeGreaterThan(c.x + c.width);
  }

  // The title is edited in the card; keys typed there do not reach the board.
  await title.fill("Moodboard");
  await title.press("Tab");
  await expect
    .poll(async () => (await (await page.request.get(`/api/pages/${board.id}`)).json()).page.title)
    .toBe("Moodboard");
  await expect(wb.locator(".wb-sticky")).toHaveCount(0);

  // Collapsed: the title only; kept on this device.
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(card.getByRole("button", { name: "Tag", exact: true })).toHaveCount(0);
  await expect(title).toBeVisible();
  await page.reload();
  await expect(wb.locator(".wb-canvas")).toBeVisible();
  await expect(card.locator(".wb-title-card-toggle")).toHaveAttribute("aria-expanded", "false");
  await expect(card.getByLabel("Seitentitel", { exact: true })).toHaveValue("Moodboard");

  // Full screen shows the board alone (over the card); the card is back after it.
  const topmost = () =>
    card.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) ? "card" : "board";
    });
  await boardView(wb, "Vollbild");
  await expect(wb).toHaveClass(/wb-fullscreen/);
  await expect.poll(topmost).toBe("board");
  await boardView(wb, "Vollbild beenden");
  await expect(wb).not.toHaveClass(/wb-fullscreen/);
  await expect.poll(topmost).toBe("card");
  expect(errors).toEqual([]);
  await page.request.post("/api/command", { headers: { origin }, data: { action: "page.delete", pageId: board.id } });
});
