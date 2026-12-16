import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { bootstrapId } from "../helpers/bootstrap-result";

// #1043: editing an open task's title in My tasks (#962) and selecting its
// text showed it struck through, in a field 100 px high. Neither the field
// nor the text around it nor the selection may carry a line-through, the
// field is about one line high, and the saved title has no strike mark.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function command<Input extends { action: string }>(page: Page, data: Input) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}

test("editing a title: no line-through on the field or the selection, one line high, saved without a strike mark", async ({ page }, info) => {
  test.skip(info.project.name.includes("mobile") || info.project.name.includes("phone"), "double click is for mouse and pen");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const workspaceId = bootstrapId(boot.workspace);
  await command(page, { action: "task.target", workspaceId, databaseId: null });
  const today = new Date().toISOString().slice(0, 10);
  const text = `Durchgestrichen ${info.project.name} ${Date.now()}`;
  const added = await command(page, { action: "task.add", workspaceId, text, due: today, today, locale: "de" });

  await page.goto("/#tasks");
  const row = page.locator(".my-tasks-group li", { hasText: text });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row.getByRole("checkbox")).not.toBeChecked();
  await row.locator(".my-task-text").dblclick();
  const field = row.locator("textarea.my-task-title-edit");
  await expect(field).toBeFocused();
  await field.press("ControlOrMeta+a");

  const style = await field.evaluate((el: HTMLTextAreaElement) => {
    const area = el;
    const lines: Record<string, string> = {};
    // The field, the text it sits in, and every box up to the row: a
    // decoration of any of them would reach the field's text.
    for (let n: Element | null = area; n && n.tagName !== "LI"; n = n.parentElement)
      lines[n.className || n.tagName] = getComputedStyle(n).textDecorationLine;
    const selection = getComputedStyle(area, "::selection");
    return {
      lines,
      selection: selection.textDecorationLine,
      selected: area.selectionEnd - area.selectionStart,
      length: area.value.length,
      height: area.getBoundingClientRect().height,
      lineHeight: parseFloat(getComputedStyle(area).lineHeight),
    };
  });
  expect(style.selected).toBe(style.length);
  for (const [box, line] of Object.entries(style.lines)) expect(line, box).not.toContain("line-through");
  expect(style.selection).not.toContain("line-through");
  // One line plus padding and border, not the 100 px of a textarea.
  expect(style.height).toBeLessThan(style.lineHeight * 2 + 12);

  await field.fill(`${text} neu`);
  await field.press("Enter");
  await expect(page.locator(".my-tasks-group li", { hasText: `${text} neu` })).toBeVisible();

  // The saved line in its document: the new text, without a strike mark.
  const html = async () => z.string().nullish().parse((await (await page.request.get(`/api/pages/${added.pageId}`)).json()).html) || "";
  await expect.poll(html, { timeout: 15_000 }).toContain(`${text} neu`);
  const saved = await html();
  const line = saved.slice(saved.lastIndexOf("<li", saved.indexOf(`${text} neu`)), saved.indexOf("</li>", saved.indexOf(`${text} neu`)));
  expect(line).not.toMatch(/<(s|del|strike)\b|line-through/);
  expect(errors).toEqual([]);
});
