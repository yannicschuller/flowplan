import { test, expect, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";

// The controls the whole app uses, with the keyboard and a screen reader
// (#2024): choice fields say the marked entry and take typed words, groups of
// choices move with the arrow keys, toggles and buttons say state and name.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
test.beforeEach(({}, info) => test.skip(info.project.name === "mobile", "Keyboard and top bar of the desktop"));

async function setup(page: Page) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR || join(process.cwd(), "data"), "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `controls:${uid}`, "Tara Taste", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3_600_000);
  db.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "workspace.create", name: "Tasten" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = async (title: string) => (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title })).id as string;
  return { left: await create("Links"), right: await create("Rechts") };
}

test("icon dialog: tabs, colours, icons and the size with the keyboard", async ({ page }) => {
  const { left } = await setup(page);
  await page.goto(`/#page=${left}`);
  await page.getByTitle("Seitensymbol ändern").click();
  const dialog = page.getByRole("dialog", { name: "Seitensymbol" });
  // The arrow keys only move here, Enter opens.
  await dialog.getByRole("tab", { name: "Emoji", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  const icons = dialog.getByRole("tab", { name: "Symbole", exact: true });
  await expect(icons).toBeFocused();
  await expect(icons).toHaveAttribute("aria-selected", "false");
  await page.keyboard.press("Enter");
  await expect(icons).toHaveAttribute("aria-selected", "true");

  // Colours: one Tab stop, an arrow key chooses.
  const colours = dialog.getByRole("radiogroup", { name: "Symbolfarbe" });
  await expect(colours.locator('[tabindex="0"]')).toHaveCount(1);
  await colours.getByRole("radio", { name: "Farbe Rot" }).click();
  await page.keyboard.press("ArrowRight");
  await expect(colours.getByRole("radio", { name: "Farbe Pink" })).toBeFocused();
  await expect(colours.getByRole("radio", { name: "Farbe Pink" })).toHaveAttribute("aria-checked", "true");

  const grid = dialog.getByRole("listbox", { name: "Symbole" });
  await expect(grid.locator('[tabindex="0"]')).toHaveCount(1);
  await grid.getByRole("option").first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(grid.getByRole("option").nth(1)).toBeFocused();

  // The choice field: what is marked is said, typed letters form a word. The
  // mouse still rests where the list opens.
  await dialog.getByLabel("Symbolgröße").focus();
  await page.keyboard.press("ArrowDown");
  const said = page.locator("span[aria-live]:has(+ .fp-select-list)");
  await expect(said).toHaveText("Standard, 1 von 3");
  await page.keyboard.press("ArrowDown");
  await expect(said).toHaveText("Klein");
  await page.keyboard.type("gr");
  await expect(said).toHaveText("Groß");
  await page.keyboard.press("Enter");
  await expect(dialog.getByLabel("Symbolgröße")).toHaveValue("large");

  // Uploading: a button the keyboard reaches.
  await dialog.getByRole("tab", { name: "Bild", exact: true }).click();
  await dialog.getByRole("button", { name: "Bild hochladen", exact: true }).focus();
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  await chooser;
});

test("states and names: navigation, top bar, split view, search filters", async ({ page }) => {
  const { left, right } = await setup(page);
  await page.goto(`/?split=${right}#page=${left}`);
  await expect(page.locator(".split-pane [role=tabpanel]")).toHaveAccessibleName(/Rechts/);

  await page.goto(`/#page=${left}`);
  const bar = page.locator(".topbar");
  const star = bar.getByRole("button", { name: "Favorit", exact: true });
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".sidebar .favorite-nav", { hasText: "Links" })).toHaveAttribute("aria-current", "page");
  await expect(bar.locator(".comments-button")).toHaveAttribute("aria-expanded", "false");
  // The name changes, so there is no pressed state besides.
  await bar.getByRole("button", { name: "Lesemodus" }).click();
  await expect(bar.locator(".read-mode-toggle")).toHaveAccessibleName("Bearbeiten");
  await expect(bar.locator(".read-mode-toggle")).not.toHaveAttribute("aria-pressed");
  await bar.locator(".read-mode-toggle").click();

  // The search's kinds: an arrow key chooses the next one.
  await page.keyboard.press("ControlOrMeta+k");
  const kinds = page.getByRole("radiogroup", { name: "Suchergebnisse filtern" });
  await kinds.getByRole("radio").first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(kinds.getByRole("radio").nth(1)).toBeFocused();
  await expect(kinds.getByRole("radio").nth(1)).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  await page.goto("/#inbox");
  await expect(page.locator('.sidebar [aria-current="page"]')).toHaveCount(1);
  await expect(page.locator('.sidebar [aria-current="page"]')).toHaveAccessibleName(/Posteingang/);
});
