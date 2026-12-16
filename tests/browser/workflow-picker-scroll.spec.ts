import { test, expect } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

// #182: picking a placeholder took the workflow builder down in the desktop
// app (Electron 45, Chrome 156) – newer Chromium returns a Promise from
// scrollIntoView/scrollTo/scrollBy, and the picker's effect returned that
// Promise, which React called as its cleanup when the picker closed ("i is
// not a function"). Playwright's Chromium may still return undefined, so the
// page gets the newer behaviour here.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("a placeholder picked with the mouse while scroll methods return a Promise", async ({ page, context }, info) => {
  test.skip(info.project.name !== "desktop", "Editing is for tablets and computers.");
  await context.addInitScript(() => {
    const scrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (options) {
      scrollIntoView.call(this, options);
      return Promise.resolve();
    };
    for (const name of ["scrollTo", "scrollBy"] as const) {
      const scroll = Element.prototype[name];
      Element.prototype[name] = function (...args: [options?: ScrollToOptions] | [x: number, y: number]) {
        const invoke = scroll.bind(this);
        if (args.length === 2) invoke(args[0], args[1]);
        else invoke(args[0]);
        return Promise.resolve();
      };
    }
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(`${m.text()} ${m.location().url}`));

  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const where = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  const workflow = createdResult(await command({ action: "page.create", ...where, title: "Platzhalter 182", kind: "workflow" })).id;
  await page.goto(`/#page=${workflow}`);
  expect(await page.evaluate(() => {
    const result: unknown = document.body.scrollIntoView({ block: "nearest" });
    return result instanceof Promise;
  })).toBe(true);
  const welcome = page.getByRole("dialog", { name: "Willkommen bei K-Note" });
  if (await welcome.waitFor({ timeout: 3000 }).then(() => true, () => false)) await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Leer beginnen" }).click();
  const add = page.getByRole("dialog", { name: "Knoten hinzufügen" });
  await add.getByRole("combobox", { name: "Knoten suchen" }).fill("Neue Seite");
  await add.getByRole("combobox", { name: "Knoten suchen" }).press("Enter");
  await page.locator(".wf-side").getByRole("option", { name: "KI: Eigene Anweisung" }).click();
  const panel = page.locator(".wf-panel");
  await expect(panel.getByRole("heading", { name: "KI: Eigene Anweisung" })).toBeVisible();

  // The issue's steps: the {} button, then a click on a variable.
  const insert = panel.getByRole("button", { name: /Platzhalter einfügen in/ }).first();
  await insert.click();
  const picker = panel.getByRole("dialog", { name: "Platzhalter wählen" });
  await picker.getByRole("combobox", { name: "Platzhalter suchen" }).press("ArrowDown");
  await picker.getByRole("option").filter({ hasText: "Titel" }).first().click();
  await expect(picker).toBeHidden();
  await expect(panel.getByRole("heading", { name: "KI: Eigene Anweisung" })).toBeVisible();
  // Inserted, in the display form.
  await expect
    .poll(() => panel.locator(".wf-template textarea, .wf-template input").evaluateAll((fields: (HTMLTextAreaElement | HTMLInputElement)[]) => fields.map((f) => f.value).join("\n")))
    .toContain("{{Neue Seite.");
  await expect(panel.getByRole("alert")).toHaveCount(0);
  expect(errors).toEqual([]);
});
