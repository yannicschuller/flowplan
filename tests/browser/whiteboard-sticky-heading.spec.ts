import { test, expect, type Page } from "@playwright/test";

// Issue #1084: a heading line on sticky notes – "# " at the start of a line
// or the "Überschrift" button of the style bar, larger and bold in the
// note's own size; Backspace right after "# " makes it text again. Under
// "Mehr": the size of a selection, a symbol at the caret, the typeface and
// a cover picture.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function setup(page: Page, title: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  await command({ action: "profile.onboarded" });
  return command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "whiteboard" });
}

test("a sticky note's line becomes a heading by the button, by '# ' and back by Backspace", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Desktop pointer gestures");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const board = await setup(page, `Überschrift ${Date.now()}`);
  await page.goto(`/#page=${board.id}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  const canvas = wb.locator(".wb-canvas");
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;

  // A note with two lines; the button turns the caret's line into a heading.
  await canvas.dblclick({ position: { x: box.width / 2, y: box.height / 2 } });
  const field = wb.locator("textarea.wb-editor");
  await expect(field).toBeFocused();
  await page.keyboard.type("Sprint-Ziele");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Login schneller machen");
  await page.keyboard.press("ArrowUp");
  await wb.getByRole("button", { name: "Überschrift", exact: true }).click();
  await expect(field).toHaveValue("# Sprint-Ziele\nLogin schneller machen");
  await expect(field).toBeFocused();

  // "# " typed at the start of a line is a heading too.
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("# Nächste Woche");
  await page.keyboard.press("Escape");
  const note = wb.locator(".wb-sticky", { hasText: "Sprint-Ziele" });
  const headings = note.locator(".wb-rich .wb-heading");
  await expect(headings).toHaveText(["Sprint-Ziele", "Nächste Woche"]);
  const size = (selector: string) =>
    note.locator(selector).first().evaluate((el) => {
      const style = getComputedStyle(el);
      return { size: parseFloat(style.fontSize), weight: Number(style.fontWeight) };
    });
  const heading = await size(".wb-heading");
  const body = await size(".wb-rich p:not(.wb-heading)");
  expect(heading.size / body.size).toBeCloseTo(1.35, 1);
  expect(heading.weight).toBeGreaterThanOrEqual(700);
  await note.screenshot({ path: info.outputPath("sticky-heading.png") });

  // Without editing, the button reads the note's first line.
  const button = wb.getByRole("button", { name: "Überschrift", exact: true });
  await expect(button).toHaveAttribute("aria-pressed", "true");

  // Backspace right after "# " makes the line text again.
  await note.dblclick();
  await expect(field).toBeFocused();
  await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 2));
  await page.keyboard.press("Backspace");
  await expect(field).toHaveValue("Sprint-Ziele\nLogin schneller machen\n# Nächste Woche");
  await page.keyboard.press("Escape");
  await expect(note.locator(".wb-heading")).toHaveText(["Nächste Woche"]);
  expect(errors).toEqual([]);
});

test("'Mehr': a larger word, a symbol, handwriting and a cover picture", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Desktop pointer gestures");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const board = await setup(page, `Mehr ${Date.now()}`);
  await page.goto(`/#page=${board.id}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  const canvas = wb.locator(".wb-canvas");
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  await canvas.dblclick({ position: { x: box.width / 2, y: box.height / 2 } });
  const field = wb.locator("textarea.wb-editor");
  await expect(field).toBeFocused();
  await page.keyboard.type("# Sprint-Ziele");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Login wird schneller");
  // "schneller" larger: selected, then "Groß" under "Mehr".
  await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length - 9, el.value.length));
  const more = wb.getByRole("button", { name: "Mehr", exact: true });
  await more.click();
  const menu = wb.getByRole("dialog", { name: "Mehr", exact: true });
  await menu.getByRole("button", { name: "Groß", exact: true }).click();
  await expect(field).toHaveValue("# Sprint-Ziele\nLogin wird [schneller](size:l)");
  await expect(field).toBeFocused();
  // A symbol at the caret, from the icon library.
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" ");
  await more.click();
  await menu.getByRole("button", { name: "Emoji oder Symbol einfügen …" }).click();
  const picker = page.getByRole("dialog", { name: "Emoji oder Symbol einfügen" });
  await picker.getByRole("tab", { name: "Symbole" }).click();
  await picker.getByRole("option", { name: "Symbol Rakete" }).or(picker.getByRole("button", { name: "Symbol Rakete" })).first().click();
  await expect(picker).toBeHidden();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(/ \[Rocket\]\(icon:Rocket:#[0-9a-f]{6}\)$/);
  await page.keyboard.press("Escape");
  const note = wb.locator(".wb-sticky", { hasText: "Sprint-Ziele" });
  await expect(note.locator(".wb-size-l")).toHaveText("schneller");
  await expect(note.locator(".wb-inline-icon svg")).toHaveCount(1);

  // The whole note: its parts differ in size, so none is marked; then one is.
  const size = (name: string) => menu.getByRole("button", { name, exact: true });
  await more.click();
  await expect(size("Serif")).toBeVisible();
  for (const name of ["Klein", "Normal", "Groß", "Sehr groß"]) await expect(size(name)).toHaveAttribute("aria-pressed", "false");
  await size("Normal").click();
  await more.click();
  await expect(size("Normal")).toHaveAttribute("aria-pressed", "true");
  await expect(size("Klein")).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");

  // Handwriting for the whole note.
  await more.click();
  await menu.getByRole("button", { name: "Handschrift", exact: true }).click();
  await expect(note.locator(".wb-text")).toHaveClass(/wb-font-patrick/);
  // A cover picture, uploaded: the text moves below it.
  await more.click();
  // A picture drawn in the page (a sky with a sun), as PNG.
  const png = Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 320;
      c.height = 180;
      const g = c.getContext("2d")!;
      const sky = g.createLinearGradient(0, 0, 0, 180);
      sky.addColorStop(0, "#4dabf7");
      sky.addColorStop(1, "#d0ebff");
      g.fillStyle = sky;
      g.fillRect(0, 0, 320, 180);
      g.fillStyle = "#ffd43b";
      g.beginPath();
      g.arc(240, 60, 30, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#69db7c";
      g.fillRect(0, 140, 320, 40);
      return c.toDataURL("image/png").split(",")[1];
    }),
    "base64",
  );
  const chooser = page.waitForEvent("filechooser");
  await menu.getByRole("button", { name: "Titelbild hochladen …" }).click();
  await (await chooser).setFiles({ name: "cover.png", mimeType: "image/png", buffer: png });
  await expect(note.locator("svg.wb-sticky-cover image").last()).toHaveAttribute("href", /^\/api\/files\//, { timeout: 15_000 });
  const cover = (await note.locator("svg.wb-sticky-cover").boundingBox())!;
  const text = (await note.locator(".wb-text").boundingBox())!;
  expect(text.y).toBeGreaterThanOrEqual(cover.y + cover.height - 1);
  await page.mouse.click(box.x + 20, box.y + 20);
  await note.screenshot({ path: info.outputPath("sticky-more.png") });
  expect(errors).toEqual([]);
});
