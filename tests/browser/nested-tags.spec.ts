import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { namedBootstrapEntry } from "../helpers/bootstrap-result";

// Hierarchical tags (#1045): a tag written as a path brings its ancestors,
// its chip shows the last two levels (the full path in the title), the
// picker offers the tags right below a typed "Parent/", the tag view shows
// the tags as a tree with counts that include the tags below, and the
// tag view of the parent lists the page tagged with the child.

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
    z.looseObject({ tags: z.array(z.looseObject({ id: z.string(), name: z.string(), pagesWithin: z.number() })) }).parse(await (await page.request.get(`/api/tags?workspace=${boot.workspace.id}`)).json()).tags;
  return { boot, command, tags, home: namedBootstrapEntry(boot.spaces[0]) };
}

test("a path tag: ancestors, short chip, children suggested, tree and counts in the tag view", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Same flow on mobile.");
  const { boot, command, tags, home } = await setup(page);
  const root = `Gesundheit${Date.now()}`;
  const title = `Ekzem ${Date.now()}`;
  const doc = await command({ action: "page.create", spaceId: home.id, title, kind: "document" });
  await page.goto(`/#page=${doc.id}`);
  const bar = page.getByRole("region", { name: "Tags und Eigenschaften" });
  const picker = page.getByRole("combobox", { name: "Tag hinzufügen" });

  // A new path, typed with spaces around "/": stored as a path, with its ancestors.
  await bar.getByRole("button", { name: "Tag", exact: true }).click();
  await picker.fill(`${root} / Haut / Ekzem`);
  await page.keyboard.press("Enter");
  const chip = bar.locator(".page-tag", { hasText: "…/Haut/Ekzem" });
  await expect(chip).toBeVisible();
  const names = (await tags()).map((t) => t.name);
  expect(names).toEqual(expect.arrayContaining([root, `${root}/Haut`, `${root}/Haut/Ekzem`]));

  // Typing the parent and "/" offers the tags right below it first, as paths.
  await picker.fill(`${root}/`);
  const options = page.getByRole("listbox", { name: "Tags" }).getByRole("option");
  await expect(options.first()).toContainText(`${root}/Haut`);
  await expect(options.first()).not.toContainText("Ekzem");
  await page.keyboard.press("Escape");

  // The tag view: a tree, the child by its last segment, the parent's
  // count includes the page tagged with the grandchild.
  const parent = (await tags()).find((t) => t.name === root)!;
  expect(parent.pagesWithin).toBe(1);
  await page.goto("/#tags");
  const cloud = page.getByRole("list", { name: "Alle Tags" });
  await expect(cloud).toHaveClass(/tag-view-tree/);
  const branch = cloud.getByRole("list", { name: `Unter #${root}` });
  await expect(branch.getByRole("button", { name: /^Haut/ })).toBeVisible();
  await expect(cloud.getByRole("button", { name: new RegExp(`^${root}`) }).locator(".tag-view-count")).toHaveText("1");

  // The parent's list holds the page.
  await cloud.getByRole("button", { name: new RegExp(`^${root}`) }).click();
  await expect(page.getByRole("list", { name: "Seiten" }).getByText(title)).toBeVisible();

  // The search: #parent finds it.
  const hits = z.array(z.looseObject({ title: z.string() })).parse(await (await page.request.get(`/api/search?workspace=${boot.workspace.id}&q=${encodeURIComponent(`#${root}`)}`)).json());
  expect(hits.map((h) => h.title)).toContain(title);
});
