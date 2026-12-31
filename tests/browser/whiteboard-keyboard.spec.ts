// The whiteboard without a pointer (#2026): keys reach a button, menu or
// dialog of the board before the board, elements are selected, opened and
// placed by keyboard and read out by name.
import { test, expect, type Page } from "@playwright/test";
import * as Y from "yjs";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function open(page: Page, title: string, items: Record<string, Record<string, unknown>>) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  await command({ action: "profile.onboarded" });
  const board = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "whiteboard" });
  const { whiteboard } = await (await page.request.get(`/api/pages/${board.id}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  Object.entries(items).forEach(([id, item], z) => doc.getMap("items").set(id, new Y.Map<unknown>(Object.entries({ z, w: 200, h: 200, ...item }))));
  await command({ action: "whiteboard.sync", pageId: board.id, generation: whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
  await page.goto(`/#page=${board.id}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  await expect(wb.locator("[data-item]")).toHaveCount(Object.keys(items).length);
  return wb;
}
const sticky = (x: number, y: number, text: string) => ({ type: "sticky", x, y, text, fill: "#fff6b6" });

test("elements are selected, read out, opened and placed by keyboard", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Needs a hardware keyboard.");
  const wb = await open(page, `Tastatur ${Date.now()}`, {
    a: sticky(0, 0, "Erster"),
    b: sticky(400, 0, "Zweiter"),
    pin: { type: "comment", x: 0, y: 500, w: 32, h: 32, messages: [{ id: "m", author: "x", name: "Anna", text: "Bitte prüfen", at: "2026-01-01T10:00:00.000Z" }] },
  });
  const active = () => wb.evaluate((el) => document.getElementById(el.getAttribute("aria-activedescendant") || "")?.getAttribute("aria-label"));
  await wb.focus();
  await page.keyboard.press("ControlOrMeta+ArrowRight");
  await expect.poll(active).toBe("Notizzettel: Erster");
  await page.keyboard.press("ControlOrMeta+ArrowRight");
  await expect.poll(active).toBe("Notizzettel: Zweiter");
  // To the element's tools and back, the selection stays.
  await page.keyboard.press("Shift+F10");
  const bar = wb.locator(".wb-style-bar");
  await expect(bar.locator(":focus")).toHaveCount(1);
  // Escape closes a panel of the bar first.
  const more = bar.getByRole("button", { name: "Mehr", exact: true });
  await more.press("Enter");
  await expect(bar.getByRole("dialog", { name: "Mehr Textformate" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(bar.getByRole("dialog", { name: "Mehr Textformate" })).toHaveCount(0);
  await expect(more).toBeFocused();
  // From a list of the bar as from a button.
  await bar.locator("select").first().focus();
  await page.keyboard.press("Escape");
  await expect(wb).toBeFocused();
  await expect(wb.locator('[data-item="b"]')).toHaveClass(/selected/);
  await page.keyboard.press("Enter");
  await expect(wb.locator("textarea.wb-editor")).toBeFocused();
  await page.keyboard.press("Escape");
  // The comment opens; Escape leads back to the board.
  await wb.focus();
  await page.keyboard.press("ControlOrMeta+End");
  await expect.poll(active).toBe("Kommentar von Anna");
  await page.keyboard.press("Enter");
  await expect(wb.getByRole("dialog", { name: "Kommentar" })).toContainText("Bitte prüfen");
  await wb.getByRole("button", { name: "Kommentar schließen" }).press("Enter");
  await expect(wb).toBeFocused();
  // A tool and Enter: its element in the middle.
  await page.keyboard.press("r");
  await page.keyboard.press("Enter");
  await expect(wb.locator("[data-item]")).toHaveCount(4);
  await expect.poll(active).toBe("Form");
});

test("a focused control keeps its keys; search and embeds work without a pointer", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Needs a hardware keyboard.");
  await page.route(/^https:\/\/www\.youtube-nocookie\.com\//, (route) => route.fulfill({ body: "<p>player</p>", contentType: "text/html" }));
  const wb = await open(page, `Tasten ${Date.now()}`, {
    a: sticky(0, 0, "Budget"),
    video: { type: "embed", x: 400, y: 0, w: 480, h: 270, src: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" },
  });
  // Tab after the pointer: from here on the keyboard leads.
  const shape = wb.getByRole("button", { name: "Form", exact: true });
  await wb.focus();
  await page.keyboard.press("Tab");
  await shape.focus();
  await page.keyboard.press("n");
  await expect(wb.getByRole("button", { name: "Notizzettel", exact: true })).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Space");
  await expect(shape).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  // The hit is selected once the search is closed.
  await wb.focus();
  await page.keyboard.press("ControlOrMeta+f");
  await wb.getByRole("search").getByLabel("Suchbegriff").fill("Budget");
  await expect(wb.locator(".wb-search-hit.current")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(wb.locator('[data-item="a"]')).toHaveClass(/selected/);
  await wb.getByRole("button", { name: "YouTube laden" }).press("Enter");
  await expect(wb.locator('[data-item="video"] iframe')).toHaveCount(1);
  await expect(wb.getByRole("button", { name: "Einbettung schließen" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(wb.locator('[data-item="video"] iframe')).toHaveCount(0);
  await expect(wb.locator("[data-item]")).toHaveCount(2);
});
