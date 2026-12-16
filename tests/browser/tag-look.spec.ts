import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { namedBootstrapEntry } from "../helpers/bootstrap-result";

// A tag's colour and icon (#948): a tag named like a colour gets that
// colour, a new tag's colour can be picked in the tag picker, and "Farbe
// und Symbol" in the tag view changes the colour and adds an icon that the
// page's chip then shows in the tag's colour.

async function setup(page: Page) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const tags = async () =>
    z.looseObject({ tags: z.array(z.looseObject({ id: z.string(), name: z.string(), color: z.string(), icon: z.string().optional() })) }).parse(await (await page.request.get(`/api/tags?workspace=${boot.workspace.id}`)).json()).tags;
  return { boot, command, tags, home: namedBootstrapEntry(boot.spaces[0]) };
}

test("tag colours from names, chosen in the picker, and a tag's colour and icon", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Same flow on mobile.");
  const { command, tags, home } = await setup(page);
  const doc = await command({ action: "page.create", spaceId: home.id, title: `Farben ${Date.now()}`, kind: "document" });
  await page.goto(`/#page=${doc.id}`);
  const bar = page.getByRole("region", { name: "Tags und Eigenschaften" });
  const picker = page.getByRole("combobox", { name: "Tag hinzufügen" });

  // A colour name: that colour, without choosing.
  await bar.getByRole("button", { name: "Tag", exact: true }).click();
  await picker.fill("Blau");
  await page.keyboard.press("Enter");
  await expect(bar.locator(".page-tag", { hasText: "Blau" })).toHaveClass(/page-tag-blue/);

  // Another name with a colour picked under the list.
  const name = `Kunde-${Date.now()}`;
  await picker.fill(name);
  const colours = page.getByRole("radiogroup", { name: "Farbe des neuen Tags" });
  await expect(colours.getByRole("radio", { name: "Automatisch" })).toHaveAttribute("aria-checked", "true");
  await colours.getByRole("radio", { name: "Grün" }).click();
  await expect(picker).toBeFocused();
  await page.keyboard.press("Enter");
  const chip = bar.locator(".page-tag", { hasText: name });
  await expect(chip).toHaveClass(/page-tag-green/);
  const made = (await tags()).find((t) => t.name === name)!;
  expect(made.color).toBe("green");

  // The tag view: "Farbe und Symbol".
  await page.goto(`/#tags/${made.id}`);
  await page.getByRole("button", { name: "Farbe und Symbol" }).click();
  const dialog = page.getByRole("dialog", { name: `Farbe und Symbol von „${name}“` });
  await dialog.getByRole("radiogroup", { name: "Farbe" }).getByRole("radio", { name: "Lila" }).click();
  await expect(dialog.locator(".tag-look-preview .page-tag")).toHaveClass(/page-tag-purple/);
  await dialog.getByRole("tab", { name: "Symbole" }).click();
  // Tag symbols take the tag's colour: no colours to pick.
  await expect(dialog.getByRole("radiogroup", { name: "Symbolfarbe" })).toHaveCount(0);
  await dialog.getByRole("option", { name: "Symbol Star" }).click();
  await expect(dialog.locator(".tag-look-preview .page-tag svg.page-tag-icon")).toBeVisible();
  await dialog.getByRole("button", { name: "Fertig" }).click();
  await expect(dialog).toBeHidden();
  const changed = (await tags()).find((t) => t.id === made.id)!;
  expect([changed.color, changed.icon]).toEqual(["purple", "icon:Star"]);

  // The page's chip: the new colour, the icon in it, in the chip's colour.
  await page.goto(`/#page=${doc.id}`);
  const shown = bar.locator(".page-tag", { hasText: name });
  await expect(shown).toHaveClass(/page-tag-purple/);
  const icon = shown.locator("svg.page-tag-icon");
  await expect(icon).toBeVisible();
  const [iconColour, textColour] = await shown.evaluate((el) => [getComputedStyle(el.querySelector("svg")!).color, getComputedStyle(el).color]);
  expect(iconColour).toBe(textColour);
  // A chip without an icon looks as before.
  await expect(bar.locator(".page-tag", { hasText: "Blau" }).locator(".page-tag-icon")).toHaveCount(0);

  // Removing the icon in the settings' dialog.
  await page.goto("/#settings/tags");
  await page.getByRole("button", { name: `Farbe und Symbol von ${name}` }).click();
  const again = page.getByRole("dialog", { name: `Farbe und Symbol von „${name}“` });
  await again.getByRole("button", { name: "Symbol entfernen" }).click();
  await expect(again.locator(".tag-look-preview .page-tag-icon")).toHaveCount(0);
  expect((await tags()).find((t) => t.id === made.id)!.icon).toBeUndefined();
});
