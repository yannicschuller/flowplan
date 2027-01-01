import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
// CRM on a record (#1439, #1440) against the local fake IMAP/SMTP server
// (tests/helpers/fake-mail-server.ts, see tests/browser/mail.spec.ts):
// a contact with an e-mail property shows the mails with its address,
// searched live in the browser (only Lena's and the answer to her in
// Sent, not the others); "Anhängen"
// stores what the card shows after the notice; "Verlauf" shows the live
// and attached mail and takes a call; "Letzter Kontakt" is filled;
// "Schreiben" opens a new mail to the address. Needs the specs'
// production build (`npm run build:e2e`), openssl and FLOWPLAN_DATA_DIR.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const HOSTS = JSON.parse(readFileSync(join(process.cwd(), "tests/fixtures/mail/e2e-hosts.json"), "utf8")) as Record<string, Record<string, number>>;
const HOST = "mail-crm.flowplan.test";
const PASSPHRASE = "Pferd Batterie Heftklammer";
const PASSWORD = "imap-geheim-crm";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
function sql<T>(work: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  try {
    return work(db);
  } finally {
    db.close();
  }
}
// A person of their own (the mail client is not for demo accounts) and the
// mail client switched on for the instance.
async function signedInPerson(page: Page) {
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  sql((db) => {
    db.prepare("INSERT INTO instance_settings(key,value) VALUES('mailClient','true') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run();
    db.prepare("INSERT INTO users(id,subject,name,email,email_verified,onboarded_at) VALUES(?,?,?,?,1,?)").run(uid, `local:${uid}`, "Clara Vertrieb", `${uid.slice(0, 8)}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(sha(token), uid, "[]", Date.now() + 3_600_000);
  });
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  return uid;
}

test("a contact's mails live from the mailbox, attached on purpose, in the history with a call", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "Desktop only.");
  test.setTimeout(240_000);
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const { FakeMailServer, sampleMessages } = await import("../helpers/fake-mail-server");
  const ports = HOSTS[HOST];
  const fake = await FakeMailServer.start({ host: HOST, user: `clara@${HOST}`, password: PASSWORD, imapPort: ports["993"], smtpPort: ports["465"] });
  for (const m of sampleMessages({ to: `clara@${HOST}`, lang: "de", now: new Date() })) fake.deliver(m.path, m.raw, m.flags, m.date);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    const clara = await signedInPerson(page);
    await page.addInitScript((pem) => {
      (window as unknown as Record<string, string>).__FLOWPLAN_E2E_MAIL_ROOTS__ = pem;
    }, fake.caPem);
    await page.goto("/");
    await expect(page.getByRole("tab", { name: "Mail" })).toBeVisible({ timeout: 30_000 });

    // Mail set up with the account.
    await expect(async () => {
      await page.evaluate(() => {
        if (location.hash !== "#mail") location.hash = "mail";
      });
      await expect(page.getByRole("heading", { name: "Mail einrichten" })).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 40_000 });
    await page.getByLabel("Mail-Passphrase").fill(PASSPHRASE);
    await page.getByLabel("Passphrase wiederholen").fill(PASSPHRASE);
    await page.getByRole("button", { name: "Weiter" }).click();
    await page.getByLabel("Ich habe den Wiederherstellungsschlüssel sicher aufbewahrt.").check();
    await page.getByRole("button", { name: "Einrichtung abschließen" }).click();
    await page.getByRole("button", { name: "Konto hinzufügen" }).click();
    const add = page.getByRole("dialog", { name: "Konto hinzufügen" });
    await add.getByLabel("Mailadresse").fill(`clara@${HOST}`);
    await add.getByRole("button", { name: "Manuell einrichten" }).click();
    await add.getByLabel("IMAP-Server (Port 993, TLS)").fill(HOST);
    await add.getByLabel("SMTP-Server").fill(HOST);
    await add.getByLabel("Passwort oder App-Passwort").fill(PASSWORD);
    await add.getByRole("button", { name: "Verbindung testen und speichern" }).click();
    await expect(add).toBeHidden({ timeout: 60_000 });
    await expect(page.locator(".mail-list .mail-row").first()).toBeVisible({ timeout: 60_000 });

    // A contact with Lena's address, last contact and next step.
    const { workspace, space } = sql((db) => {
      const w = db.prepare("SELECT workspace_id FROM members WHERE user_id=?").get(clara) as { workspace_id: string };
      const s = db.prepare("SELECT id FROM spaces WHERE workspace_id=? AND deleted_at IS NULL ORDER BY rowid LIMIT 1").get(w.workspace_id) as { id: string };
      return { workspace: w.workspace_id, space: s.id };
    });
    const ids = await page.evaluate(
      async ([workspaceId, spaceId]) => {
        const command = async (body: Record<string, unknown>) => (await fetch("/api/command", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
        const db = await command({ action: "page.create", workspaceId, spaceId, title: "Kontakte", kind: "database" });
        const { database } = await (await fetch(`/api/pages/${db.id}`)).json();
        await command({
          action: "database.update",
          pageId: db.id,
          version: database.version,
          fields: [...database.fields, { id: "mail", name: "E-Mail", type: "email" }, { id: "last", name: "Letzter Kontakt", type: "last_contact" }, { id: "next", name: "Nächster Schritt", type: "next_step" }],
          views: database.views,
        });
        const row = await command({ action: "row.create", pageId: db.id, cells: { title: "Lena Hoffmann", mail: "lena@partner.test" } });
        return { db: db.id as string, row: row.id as string };
      },
      [workspace, space],
    );
    await page.evaluate((hash) => (location.hash = hash), `#page=${ids.db}&row=${ids.row}`);
    const record = page.getByRole("dialog", { name: /^Eintrag „/ });
    await expect(record).toBeVisible();

    // "Mail": Lena's two mails and the answer to her in Sent, searched in
    // the browser; not the others.
    const mail = record.locator(".record-mail");
    await expect(mail.locator(".record-mail-row")).toHaveCount(3, { timeout: 60_000 });
    await expect(mail.getByText("Angebot Website-Relaunch", { exact: true })).toBeVisible();
    await expect(mail.getByText(/^an Lena Hoffmann/)).toBeVisible();
    await expect(mail.getByText("Retro am Donnerstag")).toHaveCount(0);
    expect(sql((db) => db.prepare("SELECT COUNT(*) AS n FROM record_entries WHERE row_id=?").get(ids.row) as { n: number }).n).toBe(0);

    // "Anhängen": the notice, then the card is stored with the record.
    // The newest: Lena's answer with the schedule.
    await mail.locator(".record-mail-row").first().getByRole("button", { name: "Anhängen" }).click();
    const attach = page.getByRole("dialog", { name: "Mail an Eintrag anhängen" });
    await expect(attach.getByText(/unverschlüsselt mit dem Eintrag gespeichert/)).toBeVisible();
    await attach.getByRole("button", { name: "Anhängen" }).click();
    await expect(attach).toBeHidden();
    await expect(mail.getByRole("heading", { name: "Angehängt" })).toBeVisible();
    const stored = sql((db) => db.prepare("SELECT mail FROM record_entries WHERE row_id=? AND kind='mail'").get(ids.row) as { mail: string });
    expect(stored.mail).toContain("Re: Angebot Website-Relaunch");
    expect(stored.mail).not.toContain(PASSWORD);
    expect(stored.mail).not.toContain("Zeitplan");

    // "Verlauf": the mails, the attached one, and a call noted by hand.
    await record.getByRole("button", { name: "Verlauf", exact: true }).click();
    const history = record.locator(".record-history");
    await expect(history.getByText("Angebot Website-Relaunch", { exact: true })).toBeVisible({ timeout: 30_000 });
    await history.getByRole("button", { name: "Anruf" }).click();
    await history.getByLabel("Worum ging es?").fill("Rückruf wegen Zeitplan");
    // Another kind: the text stays.
    await history.getByRole("button", { name: "Treffen" }).click();
    await expect(history.getByLabel("Was wurde besprochen?")).toHaveValue("Rückruf wegen Zeitplan");
    await history.getByRole("button", { name: "Anruf" }).click();
    await history.getByRole("button", { name: "Speichern" }).click();
    await expect(history.getByText("Rückruf wegen Zeitplan")).toBeVisible();
    await expect(history.locator(".history-summary")).toContainText("Letzter Kontakt");
    // One list: a mail's icon and text stand in the call's columns, the call's
    // pencil on its first line.
    const call = history.locator(".history-manual").first(),
      live = history.locator("button.record-mail-open").first();
    const left = (of: typeof call, selector: string) => of.locator(selector).first().evaluate((el) => el.getBoundingClientRect().left);
    expect(Math.abs((await left(call, "strong")) - (await left(live, "strong")))).toBeLessThan(1);
    const middle = (selector: string) => call.locator(selector).first().evaluate((el) => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2);
    expect(Math.abs((await middle(".history-actions svg")) - (await middle("strong")))).toBeLessThanOrEqual(1.5);
    // "Bearbeiten" once more on the entry being edited keeps the text; another form asks first.
    const edit = history.getByRole("button", { name: /^Anruf vom .+ bearbeiten$/ });
    await edit.click();
    await history.getByLabel("Worum ging es?").fill("Rückruf, halb");
    await edit.click();
    await expect(history.getByLabel("Worum ging es?")).toHaveValue("Rückruf, halb");
    await history.getByRole("group", { name: "Im Verlauf festhalten" }).getByRole("button", { name: "Notiz" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Weiter bearbeiten" }).click();
    await expect(history.getByLabel("Worum ging es?")).toHaveValue("Rückruf, halb");
    await history.getByRole("button", { name: "Abbrechen", exact: true }).click();
    // The property got the call's time.
    await expect.poll(() => sql((db) => JSON.parse((db.prepare("SELECT cells FROM rows WHERE id=?").get(ids.row) as { cells: string }).cells).last as string | undefined)).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);

    // "Schreiben": a new mail to Lena in the mail client.
    await mail.getByRole("button", { name: "Schreiben" }).click();
    await expect(page).toHaveURL(/#mail/);
    await expect(page.getByLabel("An", { exact: true })).toHaveValue("lena@partner.test", { timeout: 30_000 });
    expect(errors).toEqual([]);
  } finally {
    sql((db) => db.prepare("DELETE FROM instance_settings WHERE key='mailClient'").run());
    await fake.close();
  }
});
