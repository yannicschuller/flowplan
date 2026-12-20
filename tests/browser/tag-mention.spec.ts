import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
import { bootstrapId } from "../helpers/bootstrap-result";

// Tags in the text (#984): "#" in a document lists the matching tags, Enter
// or a click puts the tag in as a chip in its colour, a click on the chip
// opens the tag's pages; a new name creates the tag. "# " still makes a
// heading, Escape keeps the text, "#" and Enter is a line break, and code
// blocks get no list. The chip stays after a reload and does not tag the
// page. TAG_MENTION_SHOTS=<dir> saves the open list and the chips, in dark
// mode with TAG_MENTION_DARK=1.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.TAG_MENTION_SHOTS;
const scheme = process.env.TAG_MENTION_DARK ? "dark" : "light";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  // Letters only, so the tags are this run's alone.
  const s = Array.from({ length: 6 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join("");
  const space = bootstrapId(boot.spaces[0]);
  const roadmap = createdResult(await command({ action: "tag.save", name: `${s}Roadmap`, spaceId: space, color: "teal", icon: "icon:Rocket" })).id;
  await command({ action: "tag.save", name: `${s}Rollout`, spaceId: space, color: "purple" });
  const page_ = createdResult(await command({ action: "page.create", spaceId: space, title: `Tags im Text ${s}`, kind: "document" })).id;
  if (shots) await page.emulateMedia({ colorScheme: scheme });
  await page.goto(`/#page=${page_}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  return { s, roadmap, pageId: page_, editor, workspaceId: bootstrapId(boot.workspace) };
}

test("“#” suggests tags, Enter puts in a chip that opens the tag; a new name creates the tag", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { s, roadmap, pageId, editor, workspaceId } = await setup(page);
  const list = page.getByRole("listbox", { name: "Passende Tags" });

  await page.keyboard.type(`Plan für #${s}ro`);
  await expect(list).toBeVisible({ timeout: 15000 });
  await expect(list.getByRole("option")).toHaveText([`#${s}Roadmap`, `#${s}Rollout`, `Tag „${s}ro“ erstellen`]);
  await expect(list.getByRole("option", { selected: true })).toHaveText(`#${s}Roadmap`);
  // The editor keeps the focus and names the highlighted tag.
  await expect(editor).toHaveAttribute("aria-activedescendant", (await list.getByRole("option", { selected: true }).getAttribute("id"))!);
  if (shots) await page.screenshot({ path: `${shots}/tag-mention-list-${info.project.name}-${scheme}.png` });
  await page.keyboard.press("Enter");
  await expect(list).toHaveCount(0);
  const chip = editor.locator(`span.tag-mention[data-tag="${roadmap}"]`);
  await expect(chip).toHaveText(`#${s}Roadmap`);
  await expect(chip).toHaveClass(/page-tag-teal/);
  // Drawn in that colour, not only named so: in v0.14.0 a rule of
  // .tag-mention turned every chip in the text gray again.
  const look = await chip.evaluate((element) => {
    const paint = (className: string) => {
      const probe = document.createElement("span");
      probe.className = className;
      document.body.append(probe);
      const { backgroundColor, color } = getComputedStyle(probe);
      probe.remove();
      return `${backgroundColor} ${color}`;
    };
    const { backgroundColor, color } = getComputedStyle(element);
    return { chip: `${backgroundColor} ${color}`, teal: paint("page-tag page-tag-teal"), gray: paint("page-tag") };
  });
  expect(look.teal).not.toBe(look.gray);
  expect(look.chip).toBe(look.teal);
  await expect(chip.locator("svg")).toHaveCount(1);
  await expect(editor.locator("p").first()).toHaveText(`Plan für #${s}Roadmap `);

  // ↓ and a click choose too.
  await page.keyboard.type(`und #${s}ro`);
  await page.keyboard.press("ArrowDown");
  await expect(list.getByRole("option", { selected: true })).toHaveText(`#${s}Rollout`);
  await list.getByRole("option", { name: `#${s}Rollout` }).click();
  await expect(editor.locator("span.tag-mention")).toHaveCount(2);

  // A name no tag has: "Tag „…“ erstellen" creates it in the page's space.
  await page.keyboard.type(`#${s}Neu`);
  await expect(list.getByRole("option")).toHaveText([`Tag „${s}Neu“ erstellen`]);
  await page.keyboard.press("Enter");
  await expect(editor.locator("span.tag-mention")).toHaveCount(3);
  await expect(editor.locator("span.tag-mention").nth(2)).toHaveText(`#${s}Neu`);
  await expect
    .poll(async () => z.looseObject({ tags: z.array(z.looseObject({ name: z.string() })) }).parse(await (await page.request.get(`/api/tags?workspace=${workspaceId}`)).json()).tags.some((t) => t.name === `${s}Neu`))
    .toBe(true);

  // Escape keeps the text; "#" and Enter is a line break; "# " a heading.
  await page.keyboard.type(`#${s}ro`);
  await expect(list).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await page.keyboard.type("x");
  await expect(list).toHaveCount(0);
  await page.keyboard.type(" #");
  await expect(list).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(editor.locator("p")).toHaveCount(2);
  await page.keyboard.type("# Überschrift");
  await expect(editor.locator("h1")).toHaveText("Überschrift");
  await expect(list).toHaveCount(0);
  await page.keyboard.press("Enter");
  // In a code block "#" stays a character.
  await page.keyboard.type("```");
  await page.keyboard.press("Enter");
  await page.keyboard.type(`#${s}ro`);
  await page.waitForTimeout(300);
  await expect(list).toHaveCount(0);
  if (shots) await page.screenshot({ path: `${shots}/tag-mention-chips-${info.project.name}-${scheme}.png` });

  // Saved and read back; the page itself carries no tag.
  await expect.poll(async () => (await (await page.request.get(`/api/pages/${pageId}`)).text()).includes(`data-tag=\\"${roadmap}\\"`), { timeout: 15000 }).toBe(true);
  await page.reload();
  await expect(chip).toHaveText(`#${s}Roadmap`, { timeout: 15000 });
  const pageData = await (await page.request.get(`/api/pages/${pageId}`)).json();
  expect(pageData.properties?.tags ?? []).toEqual([]);

  // A click on the chip opens the tag's pages.
  await chip.click();
  await expect(page).toHaveURL(new RegExp(`#tags/${roadmap}$`));
  expect(errors).toEqual([]);
});
