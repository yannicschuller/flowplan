import { test, expect, type Page } from "@playwright/test";
import { addMailTab } from "./mail-tab";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { z } from "zod";

// Shared mailboxes and mail cards end to end (docs/specs/mail.md "Shared
// mailboxes", "Mail cards"): Anna shares her account with Ben (who has no
// mail vault yet, so he waits for the key), the server keeps ciphertext
// only; removing Ben warns that he may know the password; ending the
// sharing puts the account back into Anna's vault. Then a mail goes into a
// page as a card, which opens the mail again. Against the local fake
// IMAP/SMTP server of tests/browser/mail.spec.ts; needs the specs' e2e
// build and openssl.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const HOSTS = z.record(z.string(), z.record(z.string(), z.number())).parse(JSON.parse(readFileSync(join(process.cwd(), "tests/fixtures/mail/e2e-hosts.json"), "utf8")));
const idRow = z.object({ id: z.string() });
const countRow = z.object({ n: z.number() });
const HOST = "mail-share.flowplan.test";
const PASSPHRASE = "Pferd Batterie Heftklammer";
const PASSWORD = "imap-geheim-share";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const database = () => {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  return db;
};
function sql<T>(work: (db: DatabaseSync) => T): T {
  const db = database();
  try {
    return work(db);
  } finally {
    db.close();
  }
}

async function signedInPerson(page: Page, name: string) {
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  sql((db) => {
    db.prepare("INSERT INTO instance_settings(key,value) VALUES('mailClient','true') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run();
    db.prepare("INSERT INTO users(id,subject,name,email,email_verified,onboarded_at) VALUES(?,?,?,?,1,?)").run(uid, `local:${uid}`, name, `${uid.slice(0, 8)}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(sha(token), uid, "[]", Date.now() + 3_600_000);
  });
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  return uid;
}

test("shared mailbox: share with a person, encrypted on the server, remove with a warning, stop sharing; a mail card opens the mail", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "Desktop only.");
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const { FakeMailServer, sampleMessages } = await import("../helpers/fake-mail-server");
  const ports = HOSTS[HOST];
  const fake = await FakeMailServer.start({ host: HOST, user: `anna@${HOST}`, password: PASSWORD, imapPort: ports["993"], smtpPort: ports["465"] });
  for (const m of sampleMessages({ to: `anna@${HOST}`, lang: "de", now: new Date() })) fake.deliver(m.path, m.raw, m.flags, m.date);
  try {
    const anna = await signedInPerson(page, "Anna Teilt");
    await page.addInitScript((pem) => {
      Object.assign(window, { __FLOWPLAN_E2E_MAIL_ROOTS__: pem });
    }, fake.caPem);
    await page.goto("/");
    await addMailTab(page);
    await page.reload();
    await expect(page.getByRole("tab", { name: "Mail" })).toBeVisible({ timeout: 30_000 });
    // Ben is in Anna's workspace; a document for the mail card.
    const { workspace, space } = sql((db) => {
      const w = z.object({ workspace_id: z.string() }).parse(db.prepare("SELECT workspace_id FROM members WHERE user_id=?").get(anna));
      const s = idRow.parse(db.prepare("SELECT id FROM spaces WHERE workspace_id=? AND deleted_at IS NULL ORDER BY rowid LIMIT 1").get(w.workspace_id));
      const ben = randomUUID();
      db.prepare("INSERT INTO users(id,subject,name,email,email_verified,onboarded_at) VALUES(?,?,?,?,1,?)").run(ben, `local:${ben}`, "Ben Bekommt", `${ben.slice(0, 8)}@example.test`, Date.now());
      db.prepare("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'editor')").run(w.workspace_id, ben);
      return { workspace: w.workspace_id, space: s.id };
    });
    const created = await page.evaluate(
      async ([workspaceId, spaceId]) =>
        (await fetch("/api/command", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "page.create", workspaceId, spaceId, title: "Mail-Notizen", kind: "document" }) })).status,
      [workspace, space],
    );
    expect(created).toBe(200);
    await page.goto("/");
    await expect(page.getByRole("tab", { name: "Mail" })).toBeVisible({ timeout: 30_000 });

    // Set up mail with the account.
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
    await add.getByLabel("Mailadresse").fill(`anna@${HOST}`);
    await add.getByRole("button", { name: "Manuell einrichten" }).click();
    await add.getByLabel("IMAP-Server (Port 993, TLS)").fill(HOST);
    await add.getByLabel("SMTP-Server").fill(HOST);
    await add.getByLabel("Passwort oder App-Passwort").fill(PASSWORD);
    await add.getByRole("button", { name: "Verbindung testen und speichern" }).click();
    await expect(add).toBeHidden({ timeout: 60_000 });
    await expect(page.locator(".mail-list .mail-row")).toHaveCount(3, { timeout: 60_000 });
    // The vault got its key pair at unlock.
    await expect.poll(() => sql((db) => z.object({ public_key: z.string().nullable() }).parse(db.prepare("SELECT public_key FROM mail_vault WHERE user_id=?").get(anna)).public_key)).toBeTruthy();

    // Share with Ben.
    await page.getByRole("tab", { name: "Mail" }).click();
    const sidebar = page.getByRole("navigation", { name: "Mail" });
    await sidebar.getByRole("button", { name: `Aktionen für anna@${HOST}` }).click();
    await page.getByRole("menuitem", { name: "Teilen …" }).click();
    const share = page.getByRole("dialog", { name: `„anna@${HOST}“ teilen` });
    // People show once a name is typed.
    await share.getByRole("searchbox", { name: "Mit Personen teilen" }).fill("Ben");
    await share.getByRole("checkbox", { name: /Ben Bekommt/ }).check();
    await share.getByRole("button", { name: "Teilen", exact: true }).click();
    await expect(share).toBeHidden({ timeout: 30_000 });
    await expect(sidebar.getByRole("heading", { name: "Geteilte Postfächer" })).toBeVisible({ timeout: 30_000 });
    await expect(sidebar.getByText("Geteilt mit Ben Bekommt")).toBeVisible();
    // The server: ciphertext and sealed keys only; Ben waits for his key.
    const stored = sql((db) => ({
      shares: JSON.stringify(db.prepare("SELECT * FROM mail_shares WHERE owner_id=?").all(anna)),
      people: countRow.parse(db.prepare("SELECT COUNT(*) AS n FROM mail_share_people p JOIN mail_shares s ON s.id=p.share_id WHERE s.owner_id=?").get(anna)).n,
      keys: countRow.parse(db.prepare("SELECT COUNT(*) AS n FROM mail_share_keys k JOIN mail_shares s ON s.id=k.share_id WHERE s.owner_id=?").get(anna)).n,
      vault: JSON.stringify(db.prepare("SELECT * FROM mail_vault WHERE user_id=?").get(anna)),
    }));
    expect(stored.shares).not.toContain(PASSWORD);
    expect(stored.shares).not.toContain(HOST);
    expect(stored.vault).not.toContain(PASSWORD);
    expect(stored.people).toBe(1);
    expect(stored.keys).toBe(1);

    // Remove Ben: the warning about the password.
    await sidebar.getByRole("button", { name: `Aktionen für anna@${HOST}` }).click();
    await page.getByRole("menuitem", { name: "Freigabe verwalten …" }).click();
    const manage = page.getByRole("dialog", { name: `„anna@${HOST}“ teilen` });
    await expect(manage.getByText("noch ohne Mail-Tresor")).toBeVisible();
    await manage.getByRole("button", { name: "Ben Bekommt entfernen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Entfernen" }).click();
    await expect(manage.getByRole("alert")).toContainText("kann das Passwort noch kennen");
    // Stop sharing: back into Anna's own vault.
    await manage.getByRole("button", { name: "Teilen beenden" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Teilen beenden" }).click();
    await expect(sidebar.getByRole("heading", { name: "Geteilte Postfächer" })).toBeHidden({ timeout: 30_000 });
    // The account goes back into Anna's vault first, then the share is deleted.
    await expect.poll(() => sql((db) => countRow.parse(db.prepare("SELECT COUNT(*) AS n FROM mail_shares WHERE owner_id=?").get(anna)).n)).toBe(0);
    await page.keyboard.press("Escape");

    // A mail card: inserted into the document, opening the mail again.
    await page.evaluate(() => {
      location.hash = "mail";
    });
    await page.locator(".mail-list .mail-row", { hasText: "Retro am Donnerstag" }).locator("a").click();
    await expect(page.locator("#mail-reader-subject")).toHaveText("Retro am Donnerstag");
    await page.getByRole("button", { name: "Weitere Aktionen" }).first().click();
    await page.getByRole("menuitem", { name: "In Seite einfügen …" }).click();
    const insert = page.getByRole("dialog", { name: "In Seite einfügen" });
    await expect(insert.getByRole("checkbox", { name: "Kurzen Auszug des Textes zeigen" })).not.toBeChecked();
    const notes = sql((db) => idRow.parse(db.prepare("SELECT id FROM pages WHERE title='Mail-Notizen' AND workspace_id=?").get(workspace)).id);
    await insert.locator("select").selectOption(notes);
    await insert.getByRole("button", { name: "Einfügen" }).click();
    const card = page.locator(".document-editor .mail-card", { hasText: "Retro am Donnerstag" });
    await expect(card).toBeVisible({ timeout: 30_000 });
    // Only what the card shows is in the page.
    const html = sql((db) => z.object({ html: z.string() }).parse(db.prepare("SELECT d.html FROM documents d JOIN pages p ON p.id=d.page_id WHERE p.title='Mail-Notizen' AND p.workspace_id=?").get(workspace)).html);
    expect(html).toContain("data-mail-card");
    expect(html).not.toContain("Notizen der letzten Retro");
    await card.getByRole("button", { name: "Mail öffnen" }).click();
    await expect(page.locator("#mail-reader-subject")).toHaveText("Retro am Donnerstag", { timeout: 30_000 });
  } finally {
    await fake.close();
    sql((db) => db.prepare("DELETE FROM instance_settings WHERE key='mailClient'").run());
  }
});
