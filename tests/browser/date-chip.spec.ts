import { test, expect } from "@playwright/test";

// A date in the text (#983): "@morgen" offers tomorrow under "Datum
// einfügen", first in the list; Enter inserts it as a date chip shown in
// the reader's format. A click on the chip opens its dialog: the date and
// a time are changed there, straight into the text, and stay after a
// reload. Berlin time, so the stored offset is known.
test.use({ timezoneId: "Europe/Berlin" });

test("@morgen inserts a date chip that is changed in its dialog", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Termine ${info.project.name}${Date.now()}` },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const doc = (await created.json()).id as string;

  await page.goto(`/#page=${doc}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const skip = page.getByRole("button", { name: "Überspringen" });
  if (await skip.waitFor({ timeout: 5000 }).then(() => true, () => false)) await skip.click();
  await editor.click();
  await page.keyboard.type("Abgabe ");

  // Tomorrow in the browser's own day and format.
  const tomorrow = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const label = new Intl.DateTimeFormat("de-DE", {
      weekday: "short",
      day: "numeric",
      month: "short",
      ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}),
      timeZone: "UTC",
    }).format(Date.parse(`${iso}T12:00:00Z`));
    return { iso, label };
  });

  const picker = page.getByRole("dialog", { name: "Seite, Eintrag oder Person erwähnen" });
  await page.keyboard.press("@");
  await expect(picker.getByRole("combobox")).toBeFocused();
  const selected = picker.getByRole("option", { selected: true });
  // "@heute": the link to today's journal day stays first (Enter links the
  // journal as before), today's date chip right below it.
  await page.keyboard.type("heute");
  await expect(picker.getByRole("group", { name: "Link zum Journal-Tag" }).getByRole("option", { selected: true })).toContainText("Heute");
  await expect(picker.getByRole("group", { name: "Datum einfügen" })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(picker.getByRole("group", { name: "Datum einfügen" }).getByRole("option", { selected: true })).toHaveCount(1);
  // Any other date: the date first (highlighted), under its own heading.
  await picker.getByRole("combobox").fill("");
  await page.keyboard.type("morgen");
  await expect(selected).toContainText(tomorrow.label);
  await expect(picker.getByRole("group", { name: "Datum einfügen" })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(picker).toHaveCount(0);

  const chip = editor.locator("time.date-chip");
  await expect(chip).toHaveCount(1);
  await expect(chip).toHaveAttribute("datetime", tomorrow.iso);
  await expect(chip).toHaveText(tomorrow.label);
  // The caret is behind the chip and a space.
  await page.keyboard.type("fertig");
  await expect(editor).toContainText(`${tomorrow.label} fertig`);

  // A click opens the chip's dialog with the date field.
  await chip.click();
  const dialog = page.getByRole("dialog", { name: "Datum ändern" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Datum", { exact: true }).fill("2030-05-17");
  await expect(chip).toHaveAttribute("datetime", "2030-05-17");
  await expect(chip).toHaveText("Fr., 17. Mai 2030");
  // A time: 09:00 to start with, in Berlin (summer time).
  await dialog.getByRole("button", { name: "Uhrzeit hinzufügen: Datum" }).click();
  await expect(chip).toHaveAttribute("datetime", "2030-05-17T09:00+02:00");
  await dialog.getByLabel("Datum: Uhrzeit").fill("14:30");
  await expect(chip).toHaveAttribute("datetime", "2030-05-17T14:30+02:00");
  await expect(chip).toHaveText("Fr., 17. Mai 2030, 14:30");
  // No journal entry that day: the journal button is off.
  await expect(dialog.getByRole("button", { name: "Journal-Tag öffnen" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Fertig" }).click();
  await expect(dialog).toHaveCount(0);

  // Stored as <time> with the ISO value and zone, and so after a reload.
  const read = async () => (await page.request.get(`/api/pages/${doc}`)).json();
  await expect
    .poll(async () => String((await read()).html || ""), { timeout: 15_000 })
    .toContain('<time data-date-chip datetime="2030-05-17T14:30+02:00" data-zone="Europe/Berlin">2030-05-17T14:30+02:00</time> fertig');
  await page.reload();
  await expect(editor.locator("time.date-chip")).toHaveAttribute("datetime", "2030-05-17T14:30+02:00");
  await expect(editor.locator("time.date-chip")).toHaveText("Fr., 17. Mai 2030, 14:30");
  expect(errors).toEqual([]);
});
