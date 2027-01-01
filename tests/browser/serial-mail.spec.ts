import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// Serial mail to a database view (#1441, docs/specs/mail.md "Serial mail"):
// "An diese Ansicht senden …" unlocks mail in the dialog, lists the view's
// recipients (one without an address skipped), fills the placeholders per
// recipient in the preview, sends one mail per record from the browser
// through the account's SMTP (a local fake server, as in mail.spec.ts) with
// the unsubscribe line, notes each mail on its record, and the link in the
// mail unsubscribes: the record's new "Abgemeldet" checkbox is ticked.
// Needs the specs' production build (`npm run build:e2e`) and openssl.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const HOSTS = JSON.parse(readFileSync(join(process.cwd(), "tests/fixtures/mail/e2e-hosts.json"), "utf8")) as Record<string, Record<string, number>>;
const HOST = "mail-serial.flowplan.test";
const PASSPHRASE = "Pferd Batterie Heftklammer";
const PASSWORD = "imap-geheim-1";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const database = () => {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  return db;
};
const setting = (key: string, value: string | null) => {
  const db = database();
  try {
    if (value === null) db.prepare("DELETE FROM instance_settings WHERE key=?").run(key);
    else db.prepare("INSERT INTO instance_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);
  } finally {
    db.close();
  }
};
// Quoted-printable bodies as sent.
const unQp = (text: string) => text.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));

async function signedInPerson(page: Page) {
  const db = database();
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  try {
    db.prepare("INSERT INTO users(id,subject,name,email,email_verified,onboarded_at) VALUES(?,?,?,?,1,?)").run(uid, `local:${uid}`, "Anna Serie", `${uid.slice(0, 8)}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(sha(token), uid, "[]", Date.now() + 3_600_000);
  } finally {
    db.close();
  }
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
}

async function setUpMail(page: Page, caPem: string) {
  await page.addInitScript((pem) => {
    (window as unknown as Record<string, string>).__FLOWPLAN_E2E_MAIL_ROOTS__ = pem;
  }, caPem);
  await page.goto("/");
  await expect(page.getByRole("tab", { name: "Mail" })).toBeVisible({ timeout: 30_000 });
  await expect(async () => {
    await page.evaluate(() => {
      if (location.hash !== "#mail") location.hash = "mail";
    });
    await expect(page.getByRole("heading", { name: "Mail einrichten" })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 40_000 });
  await page.getByLabel("Mail-Passphrase").fill(PASSPHRASE);
  await page.getByLabel("Passphrase wiederholen").fill(PASSPHRASE);
  await page.getByRole("button", { name: "Weiter" }).click();
  await expect(page.getByTestId("mail-recovery-key")).toBeVisible({ timeout: 20_000 });
  await page.getByLabel("Ich habe den Wiederherstellungsschlüssel sicher aufbewahrt.").check();
  await page.getByRole("button", { name: "Einrichtung abschließen" }).click();
  await page.getByRole("button", { name: "Konto hinzufügen" }).click();
  const dialog = page.getByRole("dialog", { name: "Konto hinzufügen" });
  await dialog.getByLabel("Mailadresse").fill(`anna@${HOST}`);
  await dialog.getByRole("button", { name: "Manuell einrichten" }).click();
  await dialog.getByLabel("IMAP-Server (Port 993, TLS)").fill(HOST);
  await dialog.getByLabel("SMTP-Server").fill(HOST);
  await dialog.getByLabel("Passwort oder App-Passwort").fill(PASSWORD);
  await dialog.getByRole("button", { name: "Verbindung testen und speichern" }).click();
  await expect(dialog).toBeHidden({ timeout: 60_000 });
}

test("serial mail: preview per recipient, one mail each from the browser, noted on the record, unsubscribe ticks it", async ({ page, browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "The dialog is the same on phones; one run is enough.");
  test.setTimeout(420_000);
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const { FakeMailServer } = await import("../helpers/fake-mail-server");
  const ports = HOSTS[HOST];
  const fake = await FakeMailServer.start({ host: HOST, user: `anna@${HOST}`, password: PASSWORD, imapPort: ports["993"], smtpPort: ports["465"] });
  setting("mailClient", "true");
  try {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await signedInPerson(page);
    await setUpMail(page, fake.caPem);

    const boot = await (await page.request.get("/api/bootstrap")).json();
    const command = async (data: Record<string, unknown>) => {
      const response = await page.request.post("/api/command", { headers: { origin }, data });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    };
    const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Leads", kind: "database" });
    const first = await (await page.request.get(`/api/pages/${db.id}`)).json();
    await command({
      action: "database.update",
      pageId: db.id,
      version: first.database.version,
      fields: [
        { id: "title", name: "Name", type: "text" },
        { id: "first", name: "Vorname", type: "text" },
        { id: "firm", name: "Firma", type: "text" },
        { id: "mail", name: "E-Mail", type: "email" },
      ],
      views: first.database.views,
    });
    const lena = await command({ action: "row.create", pageId: db.id, cells: { title: "Lena Hoffmann", first: "Lena", firm: "Acme", mail: "lena@partner.test" } });
    await command({ action: "row.create", pageId: db.id, cells: { title: "Max Muster", first: "Max", mail: "max@partner.test" } });
    await command({ action: "row.create", pageId: db.id, cells: { title: "Ohne Adresse", first: "Olga" } });

    // A reload (a new hash alone is no reload): mail is locked and unlocks in the dialog.
    await page.goto(`/#page=${db.id}`);
    await page.reload();
    await page.getByRole("button", { name: "An diese Ansicht senden …" }).click();
    const dialog = page.getByRole("dialog", { name: /^An diese Ansicht senden/ });
    // A wrong passphrase: marked, described by the message, the caret back in it.
    await dialog.getByLabel("Mail-Passphrase").fill("falsche Passphrase");
    await dialog.getByRole("button", { name: "Entsperren", exact: true }).click();
    await expect(dialog.getByLabel("Mail-Passphrase")).toHaveAccessibleDescription("Passphrase oder Schlüssel stimmt nicht.", { timeout: 20_000 });
    await expect(dialog.getByLabel("Mail-Passphrase")).toBeFocused();
    await dialog.getByLabel("Mail-Passphrase").fill(PASSPHRASE);
    await dialog.getByRole("button", { name: "Entsperren", exact: true }).click();
    await expect(dialog.getByTestId("serial-mail-count")).toContainText("2 Empfänger", { timeout: 30_000 });
    await expect(dialog.getByTestId("serial-mail-count")).toContainText("1 ohne Adresse");

    await dialog.getByLabel("Betreff", { exact: true }).fill("Neuigkeiten für {Firma|dich}");
    await dialog.getByTestId("serial-mail-text").fill("Hallo {Vorname},\n\nunsere neuen Maschinen sind da.");
    await dialog.getByLabel("Pause zwischen Mails (Sekunden)").fill("2");
    await expect(dialog.getByTestId("serial-mail-preview-subject")).toHaveText("Neuigkeiten für Acme");
    await expect(dialog.getByTestId("serial-mail-preview-text")).toContainText("Hallo Lena,");
    await expect(dialog.getByTestId("serial-mail-preview-text")).toContainText("Hier abmelden:");
    await dialog.getByRole("button", { name: "Nächste Person" }).click();
    await expect(dialog.getByTestId("serial-mail-preview-subject")).toHaveText("Neuigkeiten für dich");
    // A typo in a placeholder holds sending back.
    // (By its test id: a filled field's label reads with its value.)
    await dialog.getByTestId("serial-mail-text").fill("Hallo {Vornam},");
    await expect(dialog.getByRole("button", { name: "An 2 Personen senden" })).toBeDisabled();
    await dialog.getByTestId("serial-mail-text").fill("Hallo {Vorname},\n\nunsere neuen Maschinen sind da.");

    // Not sent yet: closing asks, and the text stays.
    await page.keyboard.press("Escape");
    await page.getByRole("alertdialog", { name: /^Verwerfen\?/ }).getByRole("button", { name: "Weiter bearbeiten" }).click();
    await expect(dialog.getByTestId("serial-mail-text")).toHaveValue(/^Hallo \{Vorname\},/);

    await dialog.getByRole("button", { name: "An 2 Personen senden" }).click();
    // While it sends (two seconds between the mails), closing asks whether to stop.
    await expect(dialog.getByRole("button", { name: "Anhalten" })).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await page.getByRole("alertdialog", { name: /^Senden anhalten\?/ }).getByRole("button", { name: "Weiter senden" }).click();
    await expect(dialog.getByTestId("serial-mail-progress")).toHaveText("2 von 2 gesendet", { timeout: 60_000 });
    await expect(dialog.getByText("Fertig.", { exact: true })).toBeVisible();

    // One mail per recipient, nobody else in To or Cc.
    expect(fake.sent.map((m) => m.to)).toEqual([["lena@partner.test"], ["max@partner.test"]]);
    const toLena = unQp(fake.sent[0].data);
    expect(toLena).toMatch(/^Subject: /m);
    expect(toLena).not.toMatch(/^Cc:/m);
    expect(toLena).toContain("Hallo Lena,");
    const link = /(https?:\/\/\S+\/unsubscribe\?token=[\w-]+)/.exec(toLena)?.[1];
    expect(link).toBeTruthy();

    // Noted on the record for its timeline.
    const history = await (await page.request.get(`/api/mail/serial?page=${db.id}&row=${lena.id}`)).json();
    expect(history.sends.map((s: { subject: string }) => s.subject)).toEqual(["Neuigkeiten für Acme"]);

    // The recipient follows the link, without an account.
    const stranger = await browser.newContext();
    try {
      const other = await stranger.newPage();
      await other.goto(link!.replace(/^https?:\/\/[^/]+/, origin));
      await other.getByRole("button", { name: /^(Abmelden|Unsubscribe)$/ }).click();
      await expect(other.getByRole("heading", { name: /^(Abgemeldet|Unsubscribed)$/ })).toBeVisible();
    } finally {
      await stranger.close();
    }
    const after = await (await page.request.get(`/api/pages/${db.id}`)).json();
    const box = (after.database.fields as { id: string; name: string; type: string }[]).find((f) => f.type === "checkbox")!;
    expect(box.name).toBe("Abgemeldet");
    const row = (after.rows as { id: string; cells: Record<string, unknown> }[]).find((r) => r.id === lena.id)!;
    expect(row.cells[box.id]).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    setting("mailClient", null);
    await fake.close();
  }
});
