import { test, expect, type Page } from "@playwright/test";
import { openSidebarTool } from "./sidebar-tools";

// German left in the English interface (#750, #762, #765, #768, #774): a
// public share's guest comments, the move dialog's workspace option, the
// saved templates' export link, a chart's CSV file, the whiteboard's sample
// diagrams and the BibTeX placeholder. (#755, the AI's reading lines, is a
// unit test: tests/i18n-sample-content.test.ts.)
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
test.use({ locale: "en-GB", extraHTTPHeaders: { "Accept-Language": "en-GB,en;q=0.9" } });

async function signIn(page: Page) {
  await page.context().addCookies([{ name: "flowplan-lang", value: "en", url: origin }]);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded", workspaceId: boot.workspace.id });
  return { boot, command };
}
const GERMAN = /Gast|Erledigt|aktuell|exportieren|Auswertung|Gruppe|Einträge|Antrag|Kunde|Bestellung|Müller|„/;

test("guest comments, move dialog, templates and chart CSV are English", async ({ page, browser }, info) => {
  test.skip(info.project.name === "mobile", "Desktop is enough");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await signIn(page);
  const tag = `${info.project.name}${Date.now()}`;
  const doc = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Notes ${tag}`, kind: "document" });

  // #750: a guest's comment, resolved, on the public share page.
  const link = await command({ action: "share.create", pageId: doc.id, role: "commenter", name: "Guests" });
  const posted = await page.request.post(`/api/share/${link.token}`, {
    headers: { origin },
    data: { action: "comment", pageId: doc.id, name: "Visitor", body: "Looks good" },
  });
  expect(posted.ok(), await posted.text()).toBe(true);
  const comment = (await posted.json()).comments.find((c: { body: string }) => c.body === "Looks good");
  await command({ action: "comment.resolve", pageId: doc.id, commentId: comment.id, resolved: true });
  const visitor = await browser.newContext({ locale: "en-GB", extraHTTPHeaders: { "Accept-Language": "en-GB,en;q=0.9" } });
  try {
    const guest = await visitor.newPage();
    guest.on("pageerror", (e) => errors.push(e.message));
    await guest.goto(`${origin}/share/${link.token}`);
    const shown = guest.locator(".shared-comment", { hasText: "Looks good" });
    await expect(shown).toContainText("Visitor (guest)");
    await expect(shown).toContainText("· Resolved");
    await expect(shown).not.toContainText(/Gast|Erledigt/);
  } finally {
    await visitor.close();
  }

  // #762: the current workspace in the move dialog.
  await command({ action: "workspace.create", name: `Other ${tag}` });
  await page.goto(`/#page=${doc.id}`);
  await page.getByRole("button", { name: "Page actions" }).click();
  await page.getByRole("menuitem", { name: "Move", exact: true }).click();
  const move = page.getByRole("dialog", { name: "Move page" });
  await expect(move.getByLabel("Workspace").locator("option").first()).toBeAttached();
  const options = await move.getByLabel("Workspace").locator("option").allTextContents();
  expect(options.join(" | ")).toContain(`${boot.workspace.name} (current)`);
  expect(options.join(" | ")).not.toContain("aktuell");
  await page.keyboard.press("Escape");
  await expect(move).toHaveCount(0);

  // #765: the export link of a saved template and the trash question.
  await command({ action: "template.save", pageId: doc.id, name: `Minutes ${tag}` });
  await openSidebarTool(page, "Templates");
  const templates = page.getByRole("dialog", { name: "Templates" });
  await templates.getByLabel("Search templates").fill(`Minutes ${tag}`);
  const row = templates.locator(".saved-template-row", { hasText: `Minutes ${tag}` });
  await expect(row).toHaveCount(1);
  await expect(row.getByRole("link", { name: `Export Minutes ${tag}`, exact: true })).toBeVisible();
  const labels = await templates.locator("[aria-label]").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") || ""));
  expect(labels.join(" | ")).not.toMatch(GERMAN);
  await page.keyboard.press("Escape");

  // #768: the chart's CSV file name and columns.
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Tasks ${tag}`, kind: "database" });
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await (await page.request.get(`/api/pages/${db.id}`)).json()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Open", "Done"] },
    ],
    views: [
      {
        id: "chart",
        name: "Stats",
        type: "chart",
        filters: [],
        sorts: [],
        chart: { kind: "bar", xField: "status", aggregate: "count", dateBucket: "month", order: "label_asc", includeEmpty: false, showValues: true },
      },
    ],
  });
  for (const cells of [{ title: "A", status: "Open" }, { title: "B", status: "Done" }]) await command({ action: "row.create", pageId: db.id, cells });
  await page.goto(`/#page=${db.id}`);
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Results as CSV" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("Stats-chart.csv");
  const stream = await download.createReadStream();
  const csv = await new Promise<string>((resolve) => {
    let data = "";
    stream.on("data", (chunk) => (data += chunk));
    stream.on("end", () => resolve(data));
  });
  expect(csv.replace(/^﻿/, "").split(/\r?\n/)[0]).toBe("Group,Value,Records");
  expect(csv).not.toMatch(GERMAN);

  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: db.id });
  await command({ action: "page.delete", pageId: doc.id });
});

test("the sample diagrams and the BibTeX placeholder are English", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Desktop is enough");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await signIn(page);
  const tag = `${info.project.name}${Date.now()}`;

  // #774: every example of the import dialog.
  const board = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Board ${tag}`, kind: "whiteboard" });
  await page.goto(`/#page=${board.id}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  await expect(wb.locator(".wb-canvas")).toBeVisible();
  await wb.getByRole("button", { name: "Insert and more", exact: true }).click();
  await wb.locator(".wb-plus").getByRole("button", { name: "Import Mermaid/PlantUML …", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import diagram" });
  const text = dialog.getByLabel("Diagram text");
  const example = dialog.getByRole("combobox", { name: "Example", exact: true });
  for (const kind of ["flowchart", "sequence", "class", "er", "activity"]) {
    await example.selectOption(kind);
    await expect(text).not.toHaveValue("");
    expect(await text.inputValue()).not.toMatch(GERMAN);
    await expect(dialog.getByRole("status")).not.toContainText(/error|Fehler/i);
  }
  await example.selectOption("flowchart");
  await expect(text).toHaveValue(/Review request/);
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(wb.locator(".wb-item", { hasText: "Review request" })).toHaveCount(1);

  // #774: the BibTeX placeholder of "Cite a source".
  const doc = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Paper ${tag}`, kind: "document" });
  await page.goto(`/#page=${doc.id}`);
  const editor = page.locator(".ProseMirror").first();
  await expect(editor).toBeVisible({ timeout: 60_000 });
  await editor.click();
  await page.keyboard.type("/Citation");
  await page.keyboard.press("Enter");
  const cite = page.getByRole("dialog", { name: "Cite a source" });
  await cite.getByRole("button", { name: "Import BibTeX or CSL-JSON (Zotero) …" }).click();
  const bibtex = cite.getByLabel("BibTeX or CSL-JSON");
  await expect(bibtex).toHaveAttribute("placeholder", /Smith, Jane/);
  expect(await bibtex.getAttribute("placeholder")).not.toMatch(GERMAN);

  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: board.id });
  await command({ action: "page.delete", pageId: doc.id });
});
