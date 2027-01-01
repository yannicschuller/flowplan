// The whiteboard without a pointer (#2026): keys reach a button, menu or
// dialog of the board before the board, elements are selected, opened and
// placed by keyboard and read out by name.
import { test, expect, type Page } from "@playwright/test";
import * as Y from "yjs";
import { walksBar } from "./toolbar-keys";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function open(page: Page, title: string, items: Record<string, Record<string, unknown>>, meta: Record<string, unknown> = {}) {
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
  for (const [key, value] of Object.entries(meta)) doc.getMap("meta").set(key, value);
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
  await expect(bar.getByRole("dialog", { name: "Mehr", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(bar.getByRole("dialog", { name: "Mehr", exact: true })).toHaveCount(0);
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

test("the board's bars are one Tab stop each, the arrow keys go along them", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Needs a hardware keyboard.");
  const wb = await open(page, `Leisten ${Date.now()}`, { a: sticky(0, 0, "Erster"), b: sticky(400, 0, "Zweiter") });
  const note = wb.locator('[data-item="a"]');
  const left = async () => (await note.boundingBox())!.x;
  await wb.focus();
  await page.keyboard.press("ControlOrMeta+ArrowRight");
  await expect(note).toHaveClass(/selected/);
  const before = await left();
  await page.keyboard.press("Shift+F10");
  const style = wb.getByRole("toolbar", { name: "Element gestalten" });
  await expect(style.locator("button").first()).toBeFocused();
  await walksBar(style);
  // The tools stand in a column: Up and Down.
  const tools = wb.getByRole("toolbar", { name: "Werkzeuge" });
  await expect(tools).toHaveAttribute("aria-orientation", "vertical");
  await walksBar(tools, "ArrowDown", "ArrowUp");
  await walksBar(wb.getByRole("toolbar", { name: "Ansicht" }));
  expect(Math.abs((await left()) - before)).toBeLessThan(1);
  // A button clicked with the mouse leaves the arrow keys to the note.
  await style.locator("button").nth(1).click();
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(left).toBeGreaterThan(before + 1);
});

// Boards from before 0.18.0 hold "Unbekannt" and "Jemand" for a missing name,
// every board "Gast" for a guest of an edit link.
test("a missing name is said in the reader's language", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Needs a hardware keyboard.");
  await page.context().addCookies([{ name: "flowplan-lang", value: "en", url: origin }]);
  const message = (id: string, name: string) => ({ id, author: "x", name, text: "Hm", at: "2026-01-01T10:00:00.000Z" });
  const wb = await open(
    page,
    `Namen ${Date.now()}`,
    { pin: { type: "comment", x: 0, y: 0, w: 32, h: 32, messages: [message("m1", "Unbekannt"), message("m2", ""), message("m3", "Anna"), message("m4", "Gast · Kunde")] } },
    { presenter: { userId: "x", name: "Jemand", since: 1 } },
  );
  await expect(wb.locator(".wb-presenting")).toContainText("You follow Someone");
  await wb.getByRole("button", { name: "Unfollow" }).click();
  await expect(wb.locator(".wb-presenting")).toContainText("Someone is presenting");
  await expect(wb.locator('[data-item="pin"]')).toHaveAttribute("aria-label", "Comment by Unknown, 3 replies");
  await wb.focus();
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.press("Enter");
  await expect(wb.locator(".wb-comment-message strong")).toHaveText(["Unknown", "Unknown", "Anna", "Guest · Kunde"]);
});

// The bar of a table started with a separator, a device's had two in a row.
test("separators of the selection's bar stand only between two groups of a line", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Needs a hardware keyboard.");
  const items = {
    note: sticky(0, 0, "Zettel"),
    table: { type: "table", x: 300, y: 0, cells: [["Was", "Wer"], ["Planen", "Anna"]] },
    text: { type: "text", x: 600, y: 0, h: 32, text: "Text" },
    shape: { type: "shape", x: 900, y: 0, text: "Form" },
    line: { type: "connector", x: 0, y: 300, h: 0, from: { x: 0, y: 300 }, to: { x: 200, y: 300 } },
    frame: { type: "frame", x: 300, y: 300, text: "Rahmen" },
    device: { type: "device", x: 600, y: 300, text: "Server", device: { kind: "server", height: 1, ports: [] } },
    rack: { type: "rack", x: 900, y: 300, h: 400, text: "Rack", rack: { u: 12, width: 19 } },
  };
  const wb = await open(page, `Trenner ${Date.now()}`, items);
  const bar = wb.getByRole("toolbar", { name: "Element gestalten" });
  // What the bar shows, line by line, separators as "|".
  const lines = () =>
    bar.evaluate((el) => {
      const lines: { bottom: number; text: string }[] = [];
      for (const part of el.querySelectorAll<HTMLElement>(":scope > .wb-style-scroll > *, :scope > .wb-style-delete")) {
        const box = part.getBoundingClientRect();
        if (!box.height || getComputedStyle(part).visibility === "hidden") continue;
        let line = lines.at(-1);
        if (!line || box.top >= line.bottom) lines.push((line = { bottom: box.bottom, text: "" }));
        line.bottom = Math.max(line.bottom, box.bottom);
        line.text += part.matches(".wb-sep") ? "|" : "x";
      }
      return lines.map((line) => line.text);
    });
  const wrong = async (what: string) => {
    await expect(bar).toBeVisible();
    // Past its scale-in the bar has its final size.
    await bar.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished.catch(() => {}))));
    const shown = await lines();
    return shown.some((line) => /^\||\|\||\|$/.test(line)) ? [`${what}: ${shown.join(" / ")}`] : [];
  };
  const found: string[] = [];
  for (const width of [1280, 900]) {
    await page.setViewportSize({ width, height: 900 });
    await wb.focus();
    await page.keyboard.press("ControlOrMeta+Home");
    const seen = new Set<string>();
    for (const _ of Object.keys(items)) {
      const active = () => wb.evaluate((el) => document.getElementById(el.getAttribute("aria-activedescendant") || "")?.getAttribute("aria-label") || "");
      await expect.poll(async () => !["", ...seen].includes(await active())).toBe(true);
      const name = await active();
      seen.add(name);
      found.push(...(await wrong(`${name} at ${width} px`)));
      await page.keyboard.press("ControlOrMeta+ArrowRight");
    }
    await wb.focus();
    await page.keyboard.press("ControlOrMeta+a");
    found.push(...(await wrong(`all at ${width} px`)));
  }
  expect(found, found.join("\n")).toEqual([]);
});

test("size, rotation and the ends of a line are set from the ⋯ menu", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Needs a hardware keyboard.");
  const wb = await open(page, `Größe ${Date.now()}`, {
    a: sticky(0, 0, "Erster"),
    b: sticky(400, 0, "Zweiter"),
    c: { type: "shape", shape: "rectangle", x: 0, y: 500, h: 100, text: "Kasten", textFit: "grow" },
    line: { type: "connector", x: 0, y: 0, w: 0, h: 0, from: { id: "a", x: 100, y: 100 }, to: { id: "b", x: 500, y: 100 } },
  });
  const active = () => wb.evaluate((el) => document.getElementById(el.getAttribute("aria-activedescendant") || "")?.getAttribute("aria-label"));
  const more = wb.locator(".wb-style-bar").getByRole("button", { name: "Mehr", exact: true });
  const frame = wb.locator(".wb-selection");
  await wb.focus();
  await page.keyboard.press("ControlOrMeta+End");
  await expect.poll(active).toBe("Form: Kasten");
  await more.press("Enter");
  await wb.getByRole("button", { name: "Größe …" }).press("Enter");
  const size = page.getByRole("dialog", { name: "Größe", exact: true });
  await expect(size.getByLabel("Breite")).toBeFocused();
  await expect(size.getByLabel("Breite")).toHaveValue("200");
  await page.keyboard.type("300");
  await size.getByLabel("Drehung").fill("90");
  await page.keyboard.press("Enter");
  await expect(size).toHaveCount(0);
  await expect(wb).toBeFocused();
  // Around the middle it had, and one step to undo.
  await expect(frame).toHaveAttribute("transform", "rotate(90 100 550)");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(frame).not.toHaveAttribute("transform");
  await more.press("Enter");
  await wb.getByRole("button", { name: "Größe …" }).press("Enter");
  await expect(size.getByLabel("Breite")).toHaveValue("200");
  await page.keyboard.press("Escape");
  await expect(size).toHaveCount(0);

  await expect(wb).toBeFocused();
  await page.keyboard.press("ControlOrMeta+ArrowUp");
  await expect.poll(active).toBe("Verbindungslinie von „Erster“ zu „Zweiter“");
  await expect(more).toHaveCount(1);
  await more.press("Enter");
  const menu = wb.getByRole("menu", { name: "Mehr" });
  await expect(menu.getByRole("menuitem")).toHaveText(["Start …", "Ende …"]);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  const end = page.getByRole("dialog", { name: "Ende der Verbindung" });
  const target = end.getByLabel("Verbunden mit");
  await expect(target).toBeFocused();
  await expect(target).toHaveValue("b");
  await expect(target.locator("option")).toHaveText(["Nicht verbunden", "Notizzettel: Zweiter", "Form: Kasten"]);
  await target.selectOption("c");
  await target.press("Enter");
  await expect(end).toHaveCount(0);
  await expect(wb).toBeFocused();
  await expect.poll(active).toBe("Verbindungslinie von „Erster“ zu „Kasten“");
  // Escape leaves the line as it is, and selected.
  await more.press("Enter");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Start der Verbindung" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(wb).toBeFocused();
  await expect(wb.locator('[data-item="line"]')).toHaveClass(/selected/);
});

test("on phones the ⋯ menu has large targets, and an emoji keeps its proportions", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The phone's bar.");
  const wb = await open(page, `Emoji ${Date.now()}`, { e: { type: "emoji", emoji: "🎉", x: 0, y: 0, w: 100, h: 50 } });
  await wb.locator('[data-item="e"]').click();
  await wb.locator(".wb-style-bar").getByRole("button", { name: "Mehr", exact: true }).click();
  // A sheet from below, as the bar's other menus on phones.
  const entry = page.getByRole("dialog", { name: "Mehr" }).getByRole("menuitem", { name: "Größe …" });
  // Once its opening animation is through.
  await expect.poll(async () => (await entry.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await entry.click();
  const size = page.getByRole("dialog", { name: "Größe", exact: true });
  await size.getByLabel("Breite").fill("160");
  await expect(size.getByLabel("Höhe")).toHaveValue("80");
  await size.getByLabel("Breite").fill("");
  await expect(size.getByLabel("Höhe")).toHaveValue("50");
  // Below the smallest size the proportions stay too.
  await size.getByLabel("Breite").fill("10");
  await size.getByRole("button", { name: "Speichern" }).click();
  await expect(size).toHaveCount(0);
  await wb.locator(".wb-style-bar").getByRole("button", { name: "Mehr", exact: true }).click();
  await entry.click();
  await expect(size.getByLabel("Breite")).toHaveValue("40");
  await expect(size.getByLabel("Höhe")).toHaveValue("20");
});
