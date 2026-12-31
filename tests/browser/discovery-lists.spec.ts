import { test, expect, type Page } from "@playwright/test";

// Issue #2011: "Verlinkt von" and its neighbours grouped by space, a space
// left out, unlinked mentions as links, and both lists as blocks in the text.
// The choices are the person's (Settings → Appearance & language).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const PLAIN = { skipLinked: false, group: "none", spaces: [] as string[], mentions: "card", records: "properties" };

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  // The account is shared with a run before (a retry).
  await command({ action: "profile.discoveryLists", discoveryLists: PLAIN });
  await command({ action: "profile.discoveryFold", panel: "backlinks", collapsed: false });
  const stamp = [...`${Date.now()}`].map((digit) => "abcdefghij"[Number(digit)]).join("");
  const other = `Archiv ${stamp}`;
  const otherId = (await command({ action: "space.create", name: other })).id as string;
  const create = async (title: string, spaceId: string) => (await command({ action: "page.create", spaceId, title, kind: "document" })).id as string;
  const { htmlState } = await import("../../lib/document-server");
  const write = async (pageId: string, html: string) =>
    command({
      action: "document.sync",
      pageId,
      generation: (await (await page.request.get(`/api/pages/${pageId}`)).json()).generation,
      update: Buffer.from(htmlState(html)).toString("base64"),
    });
  const home = boot.spaces[0].id as string;
  const target = await create(`Ziel ${stamp}`, home);
  const link = `<p><a href="/#page=${target}">dort</a></p>`;
  await write(await create(`Nah ${stamp}`, home), link);
  await write(await create(`Fern ${stamp}`, otherId), link);
  await write(await create(`Wort ${stamp}`, otherId), `<p>Siehe Ziel ${stamp} am Abend.</p>`);
  return { command, stamp, target, other, home: boot.spaces[0].name as string, write };
}

test("linked from: grouped by space, folded, a space left out", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One run covers it.");
  test.setTimeout(120_000);
  const { command, stamp, target, other } = await setup(page);
  try {
    await page.goto(`/#page=${target}`);
    const list = page.locator(".linked-from");
    await expect(list.getByRole("button", { name: `Nah ${stamp}` })).toBeVisible({ timeout: 30_000 });
    await expect(list.locator(".discovery-group")).toHaveCount(0);

    // The setting, by its name.
    await page.goto("/#settings/appearance/discovery-group");
    await page.getByRole("radiogroup", { name: "Listen gruppieren" }).getByText("Nach Bereich", { exact: true }).click();
    await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).discoveryLists.group).toBe("space");
    await page.goto(`/#page=${target}`);
    const group = list.getByRole("group", { name: other });
    await expect(group.getByRole("button", { name: `Fern ${stamp}` })).toBeVisible({ timeout: 30_000 });
    await expect(group.getByRole("button", { name: `Nah ${stamp}` })).toHaveCount(0);
    const toggle = group.getByRole("button", { name: `${other} · 1` });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(group.getByRole("button", { name: `Fern ${stamp}` })).toBeHidden();

    // The space left out: its group and the count go.
    await page.goto("/#settings/appearance/discovery-spaces");
    await page.locator("#discovery-spaces").getByRole("button").click();
    const dialog = page.getByRole("dialog", { name: "Bereiche in diesen Listen" });
    await dialog.getByRole("switch", { name: other }).click();
    await expect(dialog.getByRole("switch", { name: other })).toHaveAttribute("aria-checked", "false");
    await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).discoveryLists.spaces.length).toBe(1);
    await page.keyboard.press("Escape");
    await page.goto(`/#page=${target}`);
    await expect(list.getByRole("button", { name: "Verlinkt von · 1" })).toBeVisible({ timeout: 30_000 });
    await expect(list.getByRole("group", { name: other })).toHaveCount(0);
  } finally {
    await command({ action: "profile.discoveryLists", discoveryLists: PLAIN });
  }
});

test("both lists as blocks in the text, not repeated below", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One run covers it.");
  test.setTimeout(120_000);
  const { command, stamp, target, write } = await setup(page);
  try {
    await command({ action: "profile.discoveryLists", discoveryLists: { ...PLAIN, mentions: "link" } });
    await write(target, `<div data-recent-pages='{"list":"backlinks"}'></div><div data-recent-pages='{"list":"mentions"}'></div><p>Ende</p>`);
    await page.goto(`/#page=${target}`);
    const editor = page.locator(".ProseMirror").first();
    await expect(editor.getByRole("link", { name: `Nah ${stamp}` })).toBeVisible({ timeout: 30_000 });
    await expect(editor.getByRole("link", { name: `Fern ${stamp}` })).toBeVisible();
    // As a link: the title without its sentence.
    await expect(editor.getByRole("button", { name: `Wort ${stamp}` })).toBeVisible();
    await expect(editor.locator(".unlinked-snippet")).toHaveCount(0);
    await expect(page.locator(".backlinks .linked-from")).toHaveCount(0);
    await expect(page.locator(".backlinks .unlinked-mentions")).toHaveCount(0);
  } finally {
    await command({ action: "profile.discoveryLists", discoveryLists: PLAIN });
  }
});
