import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

// Coloured mentions of records (#1066): the database's ⋯ menu "Erwähnungen
// färben nach …" names a select property; a page-link chip of a record in a
// document then shows the colour of the record's option, follows a change
// of the record's value without reloading, and goes back to the plain look
// when the setting is switched off.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page, name: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: name, kind: "database", starterTemplate: "project" })).id;
  const read = await (await page.request.get(`/api/pages/${db}`)).json();
  const status = z.looseObject({ options: z.array(z.string()), optionColors: z.record(z.string(), z.string()) }).parse(read.database.fields.find((f: { id: string }) => f.id === "status"));
  const row = createdResult(await command({ action: "row.create", pageId: db, cells: { title: "Aurelie", status: status.options[0] } }));
  const doc = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${name} Notizen`, kind: "document" })).id;
  const { htmlState } = await import("../../modules/document-model/document-server");
  const generation = (await (await page.request.get(`/api/pages/${doc}`)).json()).generation;
  await command({
    action: "document.sync",
    pageId: doc,
    generation,
    update: Buffer.from(htmlState(`<p>Heute trifft <a data-page-link="" href="/#page=${db}&amp;row=${row.id}">Aurelie</a> ein.</p>`)).toString("base64"),
  });
  return { db, doc, row: row.id, status, command };
}

test("mentions take the colour of the record's option", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { db, doc, row, status, command } = await setup(page, `Figuren ${info.project.name} ${Date.now()}`);
  const [first, second] = status.options;

  // Switched on in the database's ⋯ menu.
  await page.goto(`/#page=${db}`);
  await page.getByRole("button", { name: "Weitere Werkzeuge" }).click();
  await page.getByRole("menuitem", { name: /Erwähnungen färben nach/ }).click();
  // Over to the submenu the way a hand moves: a jump leaves the submenu's
  // pointer grace area and closes it.
  const choice = page.getByRole("menuitemradio", { name: "Status" });
  const box = (await choice.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
  await choice.click();
  await expect
    .poll(async () => (await (await page.request.get(`/api/pages/${db}`)).json()).database.settings?.mentionColor)
    .toBe("status");

  // The document's chip shows the option's colour.
  await page.goto(`/#page=${doc}`);
  const chip = page.locator(".split-primary a[data-page-link]", { hasText: "Aurelie" });
  await expect(chip).toHaveAttribute("data-mention-color", status.optionColors[first]);
  await expect(chip).toHaveClass(new RegExp(`opt-${status.optionColors[first]}`));
  // No style attribute (strict CSP): only classes and data attributes.
  expect(await chip.getAttribute("style")).toBeNull();

  // The record's status changes elsewhere: the chip follows, no reload.
  await command({ action: "row.update", pageId: db, rowId: row, cells: { status: second }, base: { status: first } });
  await expect(chip).toHaveAttribute("data-mention-color", status.optionColors[second], { timeout: 30_000 });

  // The hover preview is as before.
  if (info.project.name === "desktop") {
    await chip.hover();
    await expect(page.locator(".link-preview, [role=tooltip]").first()).toBeVisible();
  }

  // Switched off: the plain look again.
  await command({ action: "database.settings", pageId: db, settings: { mentionColor: null } });
  await expect(chip).not.toHaveAttribute("data-mention-color", /.+/, { timeout: 30_000 });
  await expect(chip).not.toHaveClass(/mention-colored/);
  expect(errors).toEqual([]);
});
