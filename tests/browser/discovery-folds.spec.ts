import { test, expect, type Page } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";

// Issue #1201: "Verwandte Seiten" and "Verlinkt von" below a page fold like
// "Nicht verlinkte Erwähnungen" – a real button with the count, open by
// default. The choice is the person's, one for all pages, kept in the
// account (modules/shared/discovery-folds.ts): still folded after a reload and on
// another page. SHOT_DIR=<folder>: screenshots open and folded.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.SHOT_DIR;

async function setup(page: Page, repeat: boolean) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  if (repeat) {
    for (const panel of ["related", "backlinks"]) {
      if (boot.discoveryFolds?.[panel]) await command({ action: "profile.discoveryFold", panel, collapsed: false });
    }
  }
  // A word of letters: pages are related by the words of their titles, and a
  // number alone does not make them so (modules/documents/title-words.ts).
  const stamp = [...`${Date.now()}`].map((digit) => "abcdefghij"[Number(digit)]).join("");
  const spaceId: string = boot.spaces[0].id;
  const create = async (title: string): Promise<string> => (await command({ action: "page.create", spaceId, title, kind: "document" })).id;
  const first = await create(`Erste ${stamp}`);
  const second = await create(`Zweite ${stamp}`);
  const source = await create(`Quelle ${stamp}`);
  const tag = await command({ action: "tag.save", name: `Falten-${stamp}`, spaceId });
  for (const id of [first, second, source]) await command({ action: "page.properties", pageId: id, addTags: [tag.id] });
  // The source links to both: each lists it under "Verlinkt von".
  const { htmlState } = await import("../../modules/document-model/document-server");
  await command({
    action: "document.sync",
    pageId: source,
    generation: (await (await page.request.get(`/api/pages/${source}`)).json()).generation,
    update: Buffer.from(htmlState(`<p><a href="/#page=${first}">Erste ${stamp}</a> und <a href="/#page=${second}">Zweite ${stamp}</a></p>`)).toString("base64"),
  });
  return { stamp, first, second };
}

const toggles = (page: Page) => ({
  related: page.locator(".backlinks").getByRole("button", { name: /^Verwandte Seiten · \d+$/ }),
  linked: page.locator(".backlinks").getByRole("button", { name: /^Verlinkt von · 1$/ }),
});

test("related pages and linked from fold below pages, for all pages and after a reload", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One run covers it.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { stamp, first, second } = await setup(page, testInfo.retry > 0 || testInfo.repeatEachIndex > 0);
  const source = `Quelle ${stamp}`;

  await page.goto(`/#page=${first}`);
  const { related, linked } = toggles(page);
  // Open by default, each a button that names the list it controls.
  await expect(linked).toBeVisible({ timeout: 30_000 });
  await expect(related).toBeVisible({ timeout: 30_000 });
  for (const toggle of [related, linked]) {
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator(`#${await toggle.getAttribute("aria-controls")}`)).toBeVisible();
  }
  const linkedList = page.locator(`#${await linked.getAttribute("aria-controls")}`);
  const relatedList = page.locator(`#${await related.getAttribute("aria-controls")}`);
  await expect(linkedList.getByRole("button", { name: source })).toBeVisible();
  await expect(relatedList).toContainText(`Zweite ${stamp}`);
  if (shots) await page.locator(".backlinks").screenshot({ path: `${shots}/1201-open.png` });

  // Folded with the keyboard and with a click.
  await linked.focus();
  await page.keyboard.press("Enter");
  await expect(linked).toHaveAttribute("aria-expanded", "false");
  await expect(linkedList).toBeHidden();
  await related.click();
  await expect(related).toHaveAttribute("aria-expanded", "false");
  await expect(relatedList).toBeHidden();
  await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).discoveryFolds).toEqual({ related: true, backlinks: true });
  if (shots) {
    await page.mouse.move(0, 0);
    await page.locator(".backlinks").screenshot({ path: `${shots}/1201-folded.png` });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.locator(".backlinks").screenshot({ path: `${shots}/1201-folded-dark.png` });
    await page.emulateMedia({ colorScheme: "light" });
  }

  // Still folded after a reload, and on another page.
  await page.reload();
  await expect(linked).toHaveAttribute("aria-expanded", "false", { timeout: 30_000 });
  await expect(related).toHaveAttribute("aria-expanded", "false", { timeout: 30_000 });
  await expect(page.locator(".backlinks").getByRole("button", { name: source })).toBeHidden();
  await page.goto(`/#page=${second}`);
  await expect(page.locator("textarea.page-title")).toHaveValue(`Zweite ${stamp}`, { timeout: 30_000 });
  await expect(linked).toHaveAttribute("aria-expanded", "false", { timeout: 30_000 });
  await expect(related).toHaveAttribute("aria-expanded", "false", { timeout: 30_000 });

  // Opened again: each on its own.
  await linked.click();
  await expect(linked).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".backlinks").getByRole("button", { name: source })).toBeVisible();
  await expect(related).toHaveAttribute("aria-expanded", "false");
  await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).discoveryFolds).toEqual({ related: true, backlinks: false });
  expect(errors).toEqual([]);
});
