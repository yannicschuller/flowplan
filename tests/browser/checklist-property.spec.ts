import { test, expect } from "@playwright/test";

// The items of a "Checkliste" property in an open record: added by leaving
// the field, renamed in place, removed with ✕ (and back with "Rückgängig")
// or by emptying the text (components/checklist-input.tsx).
test("a checklist's items are renamed, removed and kept without Enter", async ({ page }, info) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Einkauf ${info.project.name}`, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "list", name: "Liste", type: "checklist" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const row = await command({
    action: "row.create",
    pageId: db.id,
    cells: { title: "Samstag", list: [{ text: "Milhc", done: true }, { text: "Brot", done: false }, { text: "Eier", done: false }] },
  });
  const saved = async () => ((await read()).rows as { id: string; cells: { list: { text: string; done: boolean }[] } }[]).find((r) => r.id === row.id)!.cells.list.map((i) => `${i.done ? "x" : "-"} ${i.text}`);

  await page.goto(`/#page=${db.id}&row=${row.id}`);
  const list = page.getByRole("group", { name: "Liste" });
  await expect(list).toBeVisible({ timeout: 30_000 });

  // One line beside its tick, a long text in full: the field is as high as
  // its lines.
  const long = "Brot vom Bäcker am Markt, dazu die kleinen Brötchen, falls es noch welche gibt";
  await list.getByRole("textbox", { name: "Punkt „Eier“" }).fill(long);
  const fields = await list.locator(".cell-check-text > textarea").evaluateAll((all) => all.map((el) => ({ inside: el.clientHeight, text: el.scrollHeight, line: parseFloat(getComputedStyle(el).lineHeight), padding: parseFloat(getComputedStyle(el).paddingTop) * 2 })));
  for (const f of fields) expect(f.text, JSON.stringify(f)).toBeLessThanOrEqual(f.inside);
  expect(fields[0].inside, "one line").toBeLessThan(fields[0].line * 2 + fields[0].padding);
  expect(fields[2].inside, "several lines").toBeGreaterThanOrEqual(fields[0].inside);
  await list.getByRole("textbox", { name: "Punkt „Eier“" }).fill("Eier");

  // A typo, saved with Enter; the tick stays.
  const milk = list.getByRole("textbox", { name: "Punkt „Milhc“" });
  await milk.fill("Milch");
  await milk.press("Enter");
  await expect.poll(saved).toEqual(["x Milch", "- Brot", "- Eier"]);

  // Text left in the field without Enter counts.
  await list.getByRole("textbox", { name: "Punkt hinzufügen" }).fill("Käse");
  await list.getByRole("checkbox", { name: "Brot" }).click();
  await expect.poll(saved).toEqual(["x Milch", "x Brot", "- Eier", "- Käse"]);

  await list.getByRole("button", { name: "„Eier“ entfernen" }).click();
  await expect.poll(saved).toEqual(["x Milch", "x Brot", "- Käse"]);
  await page.locator(".toast").getByRole("button", { name: "Rückgängig" }).click();
  await expect.poll(saved).toEqual(["x Milch", "x Brot", "- Eier", "- Käse"]);

  // Emptied, then a press on another item's ✕: that item goes, not the one
  // that moved up.
  await list.getByRole("textbox", { name: "Punkt „Milch“" }).fill("");
  await page.keyboard.press("Enter");
  await expect.poll(saved).toEqual(["x Brot", "- Eier", "- Käse"]);
  await expect(list.getByRole("textbox", { name: /^Punkt „/ })).toHaveCount(3);
});
