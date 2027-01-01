import { test, expect } from "@playwright/test";

// The sidebar's head on the building blocks (#1354, the "Quire" sidebar):
// one main button "Neue Seite" with its shortcut opens the dialog of that
// name, the search is a field with ⌘K that opens the quick search; both are
// named by their visible text (axe: label-content-name-mismatch); the navigation below no
// longer has a "Suchen" row. Section titles are small capitals whose + and …
// wait for the pointer; the open page's row is calm grey, not the accent.
// On a phone the bottom bar has both (the compact drawer, #1082).

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("“Neue Seite” and the search field at the top of the sidebar", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "A window with a mouse; phones use the bottom bar.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");

  // The search field: a button named by its text "Suchen …" and the shortcut.
  const search = sidebar.locator(".sidebar-actions").getByRole("button", { name: /^Suchen …/ });
  await expect(search).toBeVisible({ timeout: 30_000 });
  await expect(search).toHaveAttribute("aria-haspopup", "dialog");
  await expect(search.locator("kbd")).toHaveText(/K$/);
  await expect(sidebar.locator(".main-nav").getByRole("button", { name: /^Suchen/ })).toHaveCount(0);
  await search.click();
  const palette = page.getByRole("dialog", { name: "Schnellsuche" });
  await expect(palette).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);

  // "Neue Seite": the one primary button, with ⌘N / Ctrl + N.
  const create = sidebar.locator(".sidebar-actions").getByRole("button", { name: /^Neue Seite/ });
  await expect(create).toHaveText(/^Neue Seite/);
  await expect(create).toHaveClass(/\bui-button-primary\b/);
  await expect(create.locator("kbd")).toHaveText(/N$/);
  await create.click();
  const dialog = page.getByRole("dialog", { name: "Neue Seite" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // Home is the open place: the calm grey of the rows, not the accent.
  const home = sidebar.locator(".main-nav").getByRole("button", { name: "Startseite" });
  await expect(home).toHaveClass(/\bselected\b/);
  await expect(page.locator("html")).not.toHaveAttribute("data-route-pending", /.*/);
  const colours = await home.evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.backgroundColor = "var(--hover)";
    probe.style.color = "var(--text)";
    document.body.append(probe);
    const want = getComputedStyle(probe);
    const got = getComputedStyle(el);
    const result = { background: got.backgroundColor, color: got.color, wantBackground: want.backgroundColor, wantColor: want.color };
    probe.remove();
    return result;
  });
  expect(colours.background).toBe(colours.wantBackground);
  expect(colours.color).toBe(colours.wantColor);

  // A space's title in small capitals; its tools show on hover.
  const title = sidebar.locator(".nav-section[data-space-id] > .nav-section-title").first();
  await expect(title.locator(".space-toggle")).toHaveCSS("text-transform", "uppercase");
  await page.mouse.move(900, 400);
  await expect(title.locator(".nav-section-tools")).toHaveCSS("opacity", "0");
  // Until then the name has the whole row (200 px cut it to a few letters).
  const room = async () => (await title.locator(".space-toggle").boundingBox())!.width;
  const whole = await room();
  await title.hover();
  await expect(title.locator(".nav-section-tools")).toHaveCSS("opacity", "1");
  expect(await room()).toBeLessThan(whole - 40);
  expect(errors).toEqual([]);
});

test("pages in the tree have one guide line per level", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The tree with a mouse; the drawer shows the same rows.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = (await (await page.request.get("/api/bootstrap")).json()) as { workspace: { id: string }; spaces: { id: string }[] };
  const create = async (title: string, parentId: string | null) =>
    (
      await (
        await page.request.post("/api/command", {
          headers: { origin },
          data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId, kind: "document", title },
        })
      ).json()
    ).id as string;
  const stamp = Date.now();
  const top = await create(`Ebene 0 ${stamp}`, null);
  const middle = await create(`Ebene 1 ${stamp}`, top);
  const deep = await create(`Ebene 2 ${stamp}`, middle);
  try {
    await page.goto(`/#page=${deep}`);
    const row = (id: string) => page.locator(`aside.sidebar .page-nav[data-page-id="${id}"]`);
    await expect(row(deep)).toBeVisible({ timeout: 30_000 });
    await expect(row(top).locator(".tree-guide")).toHaveCount(0);
    await expect(row(middle).locator(".tree-guide")).toHaveCount(1);
    await expect(row(deep).locator(".tree-guide")).toHaveCount(2);
    // No inline indent any more (strict CSP): the guides make it.
    await expect(row(deep)).not.toHaveAttribute("style", /padding/);
    // The caret turns with the row's aria-expanded.
    await expect(row(middle)).toHaveAttribute("aria-expanded", "true");
    await expect(row(middle).locator(".nav-caret")).not.toHaveCSS("transform", "none");
  } finally {
    await page.request.post("/api/command", { headers: { origin }, data: { action: "page.delete", pageId: top } });
  }
});
