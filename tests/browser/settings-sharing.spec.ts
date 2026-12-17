import { test, expect } from "@playwright/test";
import { z } from "zod";
import { createdResult } from "../helpers/created-result";
import { adminContext, devices, origin } from "./setup-wizards";

// Settings → Freigaben (#1232): a page shared by link and published shows
// up with both, found by its title; the link's right changes and the link
// is deleted right there (the share dialog's commands), "Teilen-Dialog
// öffnen" opens the page's dialog, and an administrator switches to "Alle".
// The security check keeps a summary that links here.
test("Freigaben: list, search, change a link's right, delete it, open the share dialog", async ({ browser }, info) => {
  // An administrator of its own, written into the test server's database
  // (demo accounts may not share).
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const { context, page, command } = await adminContext(browser, "settings-sharing", info.project.name === "desktop" ? devices[0] : devices[1]);
  try {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    // The first visit makes the personal workspace.
    expect((await page.request.get(`${origin}/`)).ok()).toBe(true);
    const boot = z.looseObject({ workspace: z.looseObject({ id: z.string() }), spaces: z.array(z.looseObject({ id: z.string() })) }).parse(await (await page.request.get(`${origin}/api/bootstrap`)).json());
    const title = `Freigabe ${Date.now()}-${info.project.name}`;
    const { id: pageId } = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0]!.id, title, kind: "document" }));
    await command({ action: "share.create", workspaceId: boot.workspace.id, pageId, name: "Agentur", role: "viewer" });
    await command({ action: "page.publish", workspaceId: boot.workspace.id, pageId, enabled: true });

    await page.goto(`${origin}/#settings/sharing`);
    const section = page.locator(".sharing-overview");
    await section.getByRole("searchbox", { name: "Nach Seitentitel suchen" }).fill(title);
    const row = section.locator(".sharing-row").filter({ hasText: title });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Im Web veröffentlicht");
    await expect(row).toContainText("Link „Agentur“");

    // The link's right, with the share dialog's checks (share.role).
    await row.getByRole("combobox", { name: "Recht des Links „Agentur“" }).selectOption("editor");
    await expect(row).toContainText("ohne Schutz");
    const opened = z.looseObject({ shareLinks: z.array(z.looseObject({ role: z.string() })) }).parse(await (await page.request.get(`${origin}/api/pages/${pageId}`)).json());
    expect(opened.shareLinks.map((l) => l.role)).toEqual(["editor"]);

    // Deleting it asks first.
    await row.getByRole("button", { name: "Link löschen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Löschen" }).click();
    await expect(row).not.toContainText("Agentur");
    await expect(row).toContainText("Im Web veröffentlicht");

    // Filter by kind: forms only – this page has none.
    const forms = section.getByRole("group", { name: "Nach Art filtern" }).getByRole("button", { name: /^Formulare/ });
    if (await forms.count()) {
      await forms.click();
      await expect(row).toHaveCount(0);
      await section.getByRole("group", { name: "Nach Art filtern" }).getByRole("button", { name: /^Alle/ }).click();
    }

    // The page's share dialog by address.
    await row.getByRole("link", { name: "Teilen-Dialog öffnen" }).click();
    await expect(page.getByRole("dialog", { name: "Seite teilen" })).toBeVisible();
    await page.keyboard.press("Escape");

    // Administrators: everyone's shares.
    await page.goto(`${origin}/#settings/sharing/all`);
    await expect(page.getByRole("heading", { name: "Alle Freigaben der Instanz" })).toBeVisible();
    await expect(page.getByRole("group", { name: "Wessen Freigaben" }).getByRole("button", { name: "Alle" })).toHaveAttribute("aria-pressed", "true");

    // The security check: a summary with the way here.
    await page.goto(`${origin}/#settings/security/shared`);
    await expect(page.locator("#shared").getByRole("link", { name: "Alle Freigaben" })).toHaveAttribute("href", "#settings/sharing");
    await command({ action: "page.publish", workspaceId: boot.workspace.id, pageId, enabled: false });
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
