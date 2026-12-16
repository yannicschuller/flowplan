import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

// #249: a task ticked off and then reworded in the editor stays in
// "An diesem Tag erledigt" below the journal day – with its new text. The
// editor gives the task a block id; the done log follows it (modules/tasks/doc-tasks.ts).

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const localDay = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
async function open(page: Page, id: string) {
  await page.goto(`/#page=${id}`);
  const welcome = page.getByRole("dialog", { name: "Willkommen bei K-Note" });
  if (await welcome.waitFor({ timeout: 3000 }).then(() => true, () => false)) await page.keyboard.press("Escape");
}

test("a done task reworded in the editor stays under “An diesem Tag erledigt”", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const where = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  const stamp = `${info.project.name} ${Date.now()}`;
  const journal = createdResult(await command({ action: "page.create", ...where, title: `Journal ${stamp}`, kind: "journal" })).id;
  const { dayId } = await command({ action: "journal.roll", workspaceId: boot.workspace.id, pageId: journal, date: localDay() });
  // A task in another page, ticked off in the editor.
  const doc = createdResult(await command({ action: "page.create", ...where, title: `Projekt ${stamp}`, kind: "document" })).id;
  await open(page, doc);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  await page.keyboard.type(`[] Angebot ${stamp}`);
  const item = editor.locator("li[data-checked]");
  await expect(item).toHaveCount(1);
  await item.locator("> label input").click();
  await expect(item).toHaveAttribute("data-checked", "true");
  const completed = async () =>
    z.looseObject({ items: z.array(z.looseObject({ title: z.string() })) }).parse(await (await page.request.get(`/api/journals/${dayId}/completed?zone=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}&mine=0`)).json()).items.map(
      (i) => i.title,
    );
  await expect.poll(completed, { timeout: 15_000 }).toContain(`Angebot ${stamp}`);
  // Reworded – more characters, as in the report.
  const paragraph = editor.locator(`p:text-is("Angebot ${stamp}")`);
  await paragraph.click();
  // End can scroll the page or stop at a line break on narrow screens.
  await paragraph.evaluate((el) => window.getSelection()!.collapse(el, el.childNodes.length));
  await page.keyboard.type(" und nachfassen");
  await expect.poll(completed, { timeout: 15_000 }).toContain(`Angebot ${stamp} und nachfassen`);
  expect(await completed()).not.toContain(`Angebot ${stamp}`);
  // The day shows it.
  await open(page, dayId);
  await expect(page.locator(".journal-completed")).toContainText(`Angebot ${stamp} und nachfassen`);
  // The filter sits beside the heading, not in it (#743): the heading's
  // name is the title and the count, the radiogroup has its own label.
  const section = page.getByRole("region", { name: "An diesem Tag erledigt" });
  const heading = section.getByRole("heading", { level: 3 });
  await expect(heading).toHaveAccessibleName(/^An diesem Tag erledigt \d+$/);
  await expect(heading.getByRole("radiogroup")).toHaveCount(0);
  const filter = section.getByRole("radiogroup", { name: "Erledigtes" });
  await expect(filter.getByRole("radio")).toHaveCount(2);
  await filter.locator("label", { hasText: "Nur meine" }).click();
  await expect(filter.getByRole("radio", { name: "Nur meine" })).toBeChecked();
  expect(errors).toEqual([]);
});
