import { test, expect } from "@playwright/test";

// A Trello export becomes a database with its cards.
test("import a Trello board with the import assistant", async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const name = `Trello ${Date.now()}`;
  const board = {
    name,
    lists: [{ id: "l1", name: "Ideen" }],
    cards: [{ id: "c1", name: "Erste Karte", idList: "l1", labels: [] }],
  };
  await page.goto("/#settings/data");
  await page.getByRole("button", { name: "Importieren …", exact: true }).click();
  const wizard = page.getByRole("dialog", { name: "Importieren" });
  await wizard.getByLabel("Datei für den Import").setInputFiles({ name: "board.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(board)) });
  // Recognised as Trello: its cards counted before the import.
  await expect(wizard.getByRole("region", { name: "Vorschau des Imports" })).toContainText(`Trello: ${name}`);
  await wizard.getByRole("button", { name: "Jetzt importieren" }).click();
  await expect(wizard).toContainText("1 Eintrag und 0 Kommentare importiert.", { timeout: 30_000 });
  await wizard.getByRole("button", { name: "Öffnen" }).click();
  await expect(page.getByText(name).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Erste Karte").first()).toBeVisible();
  expect(errors).toEqual([]);
});
