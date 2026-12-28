import { test, expect, type Page } from "@playwright/test";

// A property of a record in the text (#1885): "@", the record, the arrow to
// the right, the property – with the keyboard, and on a phone with the small
// arrow of the record's row. The element shows the record's current value,
// follows a change without touching the text and opens the record.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  // Letters only, and in no page title, so the search finds this run's record alone.
  const name = `Bruecke${Array.from({ length: 8 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join("")}`;
  const at = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  const db = (await command({ action: "page.create", ...at, title: "Vorhaben im Text", kind: "database" })).id as string;
  const { database } = await (await page.request.get(`/api/pages/${db}`)).json();
  await command({
    action: "database.update",
    pageId: db,
    version: database.version,
    views: database.views,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Fertig"], optionColors: { Offen: "blue", Fertig: "green" } },
      { id: "city", name: "Ort", type: "text" },
    ],
  });
  const row = (await command({ action: "row.create", pageId: db, cells: { title: name, status: "Offen", city: "Hamburg" } })).id as string;
  const doc = (await command({ action: "page.create", ...at, title: "Bericht", kind: "document" })).id as string;
  // The workspace search knows the record.
  await expect
    .poll(async () => ((await (await page.request.get(`/api/search?workspace=${boot.workspace.id}&kind=row&q=${name}`)).json()) as unknown[]).length, { timeout: 30_000 })
    .toBeGreaterThan(0);
  await page.goto(`/#page=${doc}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  const stored = async () => (await (await page.request.get(`/api/pages/${doc}`)).text()) as string;
  return { command, name, db, row, doc, editor, stored };
}
const dialog = (page: Page, name: string | RegExp) => page.getByRole("dialog", { name });

test("a property goes into the sentence, follows its record and opens it", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, name, db, row, editor, stored } = await setup(page);
  const phone = info.project.name === "mobile";
  await page.keyboard.type("Der Stand ist @");
  const records = dialog(page, "Seite, Eintrag oder Person erwähnen");
  await expect(records).toBeVisible();
  await page.keyboard.type(name);
  const hit = records.getByRole("option", { name: new RegExp(`^${name}`) });
  await expect(hit).toHaveAttribute("aria-selected", "true", { timeout: 15_000 });
  const properties = dialog(page, `Eigenschaften von „${name}“`);
  const open = async () => {
    if (!phone) return page.keyboard.press("ArrowRight");
    const more = records.getByRole("button", { name: "Eigenschaft einfügen" });
    const box = (await more.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    await more.click();
  };
  await open();
  await expect(properties.getByRole("option")).toHaveText([`Name${name}`, "StatusOffen", "OrtHamburg"]);
  // Escape goes back to the records, not out of the dialog.
  await page.keyboard.press("Escape");
  await expect(hit).toBeVisible();
  await open();
  if (phone) await properties.getByRole("option", { name: /^Status/ }).click();
  else {
    await expect(properties.getByRole("option").first()).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
  }
  await expect(properties).toHaveCount(0);
  const value = editor.locator("span.live-value");
  await expect(value).toHaveText("Offen");
  await expect(value.locator(".tag")).toHaveClass(/opt-blue/);
  await expect(value).toHaveAttribute("title", `Status von ${name}: Offen`);
  // Writing goes on right behind it.
  await page.keyboard.type("heute");
  await expect(editor.locator("p").first()).toHaveText("Der Stand ist Offen heute");
  await expect.poll(stored, { timeout: 15_000 }).toContain(`data-record-field=\\"status\\"`);
  expect(await stored()).not.toContain("Offen");

  // Taken out, the value goes along, formatted too; pasted back it is the
  // element again.
  if (!phone) {
    await page.keyboard.press("ControlOrMeta+a");
    await page.evaluate(() => document.addEventListener("copy", (e) => Object.assign(window, { copied: [e.clipboardData!.getData("text/html"), e.clipboardData!.getData("text/plain")] }), { once: true }));
    await page.keyboard.press("ControlOrMeta+c");
    const [html, text] = await page.evaluate(() => (window as unknown as { copied: string[] }).copied);
    expect(text).toContain("Der Stand ist Offen heute");
    expect(html).toContain(">Offen</span>");
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.press("ControlOrMeta+v");
    await expect(value).toHaveText(["Offen", "Offen"]);
    await expect.poll(async () => (await stored()).split("data-record-field").length, { timeout: 15_000 }).toBe(3);
    expect(await stored()).not.toContain("Offen");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(value).toHaveCount(1);
  }

  // The record changes elsewhere: the text follows, no reload.
  await command({ action: "row.update", pageId: db, rowId: row, cells: { status: "Fertig" }, base: { status: "Offen" } });
  await expect(value).toHaveText("Fertig", { timeout: 30_000 });
  await expect(value.locator(".tag")).toHaveClass(/opt-green/);
  // A record that is gone: "Not available", still in the text.
  await value.click();
  await expect(page).toHaveURL(new RegExp(`page=${db}&row=${row}`));
  await page.goBack();
  await command({ action: "row.delete", pageId: db, rowId: row });
  await expect(value).toHaveText("Nicht verfügbar", { timeout: 30_000 });
  await expect(value).not.toHaveAttribute("title", /./);
  expect(errors).toEqual([]);
});

test("/Eigenschaft eines Eintrags finds records only and goes straight to the properties", async ({ page }) => {
  const { name, editor } = await setup(page);
  await page.keyboard.type("/Eigenschaft eines Eintrags");
  await page.keyboard.press("Enter");
  const records = dialog(page, "Eigenschaft eines Eintrags");
  await expect(records).toBeVisible();
  await page.keyboard.type(name);
  await expect(records.getByRole("option")).toHaveCount(1, { timeout: 15_000 });
  await page.keyboard.press("Enter");
  const properties = dialog(page, `Eigenschaften von „${name}“`);
  await expect(properties.getByRole("option")).toHaveCount(3);
  await page.keyboard.type("Ort");
  await expect(properties.getByRole("option")).toHaveText(["OrtHamburg"]);
  await page.keyboard.press("Enter");
  await expect(editor.locator("span.live-value")).toHaveText("Hamburg");
});
