import { test, expect, type Page } from "@playwright/test";
import { addMailTab } from "./mail-tab";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { z } from "zod";

// The team inbox of a shared mailbox end to end (#1442, docs/specs/mail.md
// "Team inbox"): Anna shares her account with Ben, assigns the offer
// conversation to herself, sets it to waiting and writes an internal note;
// the views filter the list, the Mail tab says what is assigned to her, the
// server keeps ciphertext only, and after a reload and unlocking again all
// of it is back. Against the local fake IMAP/SMTP server; needs the specs'
// e2e build and openssl.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const HOSTS = z.record(z.string(), z.record(z.string(), z.number())).parse(JSON.parse(readFileSync(join(process.cwd(), "tests/fixtures/mail/e2e-hosts.json"), "utf8")));
const HOST = "mail-team.flowplan.test";
const PASSPHRASE = "Pferd Batterie Heftklammer Team";
const PASSWORD = "imap-geheim-team";
const NOTE = "Rabatt bis fünf Prozent ist in Ordnung";
const memberRow = z.object({ workspace_id: z.string() });
const vaultRow = z.object({ public_key: z.string().nullable() });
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

test("team inbox: assign, status and an internal note in a shared mailbox, views, encrypted on the server", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "Desktop only.");
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const { FakeMailServer, sampleMessages } = await import("../helpers/fake-mail-server");
  const ports = HOSTS[HOST];
  const fake = await FakeMailServer.start({ host: HOST, user: `anna@${HOST}`, password: PASSWORD, imapPort: ports["993"], smtpPort: ports["465"] });
  for (const m of sampleMessages({ to: `anna@${HOST}`, lang: "de", now: new Date() })) fake.deliver(m.path, m.raw, m.flags, m.date);
  try {
    const anna = await signedInPerson(page, "Anna Team");
    await page.addInitScript((pem) => {
      Object.assign(window, { __FLOWPLAN_E2E_MAIL_ROOTS__: pem });
    }, fake.caPem);
    await page.goto("/");
    await addMailTab(page);
    await page.reload();
    await expect(page.getByRole("tab", { name: "Mail" })).toBeVisible({ timeout: 30_000 });
    sql((db) => {
      const w = memberRow.parse(db.prepare("SELECT workspace_id FROM members WHERE user_id=?").get(anna));
      const ben = randomUUID();
      db.prepare("INSERT INTO users(id,subject,name,email,email_verified,onboarded_at) VALUES(?,?,?,?,1,?)").run(ben, `local:${ben}`, "Ben Kollege", `${ben.slice(0, 8)}@example.test`, Date.now());
      db.prepare("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'editor')").run(w.workspace_id, ben);
    });

    // Mail with the account, shared with Ben.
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
    await expect.poll(() => sql((db) => vaultRow.parse(db.prepare("SELECT public_key FROM mail_vault WHERE user_id=?").get(anna)).public_key)).toBeTruthy();
    await page.getByRole("tab", { name: "Mail" }).click();
    const sidebar = page.getByRole("navigation", { name: "Mail" });
    await sidebar.getByRole("button", { name: `Aktionen für anna@${HOST}` }).click();
    await page.getByRole("menuitem", { name: "Teilen …" }).click();
    const share = page.getByRole("dialog", { name: `„anna@${HOST}“ teilen` });
    await share.getByRole("searchbox", { name: "Mit Personen teilen" }).fill("Ben");
    await share.getByRole("checkbox", { name: /Ben Kollege/ }).check();
    await share.getByRole("button", { name: "Teilen", exact: true }).click();
    await expect(share).toBeHidden({ timeout: 30_000 });
    await expect(sidebar.getByRole("heading", { name: "Geteilte Postfächer" })).toBeVisible({ timeout: 30_000 });

    // The shared mailbox's inbox: the views over the list.
    await sidebar.locator("[data-shared]").getByText("Posteingang").click();
    const views = page.getByRole("group", { name: "Team-Ansicht" });
    await expect(views).toBeVisible({ timeout: 30_000 });
    const list = page.locator(".mail-list");
    await expect(list.locator(".mail-row")).toHaveCount(3, { timeout: 60_000 });

    // The offer: assigned to Anna, waiting, with a note.
    await list.locator(".mail-row", { hasText: "Angebot Website-Relaunch" }).locator("a").click();
    const panel = page.getByRole("region", { name: "Team", exact: true });
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await panel.getByLabel("Zugewiesen an").selectOption({ label: "Anna Team (du)" });
    await expect(list.locator(".mail-row", { hasText: "Angebot Website-Relaunch" }).locator(".mail-row-team")).toHaveText(/Du/, { timeout: 20_000 });
    await panel.getByRole("group", { name: "Status" }).getByRole("button", { name: "Wartet" }).click();
    await expect(panel.getByRole("group", { name: "Status" }).getByRole("button", { name: "Wartet" })).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
    await panel.getByRole("button", { name: "Interne Notiz" }).click();
    await panel.getByRole("textbox", { name: "Interne Notiz" }).fill(NOTE);
    await panel.getByRole("button", { name: "Notiz speichern" }).click();
    // In the list: the field still holds the text for a moment.
    await expect(panel.getByRole("list", { name: "Interne Notizen" }).getByText(NOTE)).toBeVisible({ timeout: 20_000 });
    await expect(panel.getByRole("textbox", { name: "Interne Notiz" })).toHaveValue("");

    // Views: waiting has it, open not; "Meine" has it.
    await views.getByRole("button", { name: /Wartet/ }).click();
    await expect(list.locator(".mail-row")).toHaveCount(1);
    await views.getByRole("button", { name: /^Offen/ }).click();
    await expect(list.locator(".mail-row", { hasText: "Angebot Website-Relaunch" })).toHaveCount(0);
    await views.getByRole("button", { name: /Meine/ }).click();
    await expect(list.locator(".mail-row")).toHaveCount(1);
    await expect(sidebar.getByRole("button", { name: "1 Unterhaltung dir zugewiesen" })).toBeVisible();

    // The server: ciphertext only.
    const stored = sql((db) => JSON.stringify(db.prepare("SELECT i.* FROM mail_share_inbox i JOIN mail_shares s ON s.id=i.share_id WHERE s.owner_id=?").all(anna)));
    expect(stored).toContain("ciphertext");
    for (const secret of [NOTE, "Rabatt", anna, "offer-1", "waiting"]) expect(stored).not.toContain(secret);

    // After a reload and unlocking again: all of it back, and the notice.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Mail entsperren" })).toBeVisible({ timeout: 20_000 });
    await page.getByLabel("Mail-Passphrase").fill(PASSPHRASE);
    // The Mail tab offers "Entsperren" as well: the one of the mail screen.
    await page.locator(".mail-screen").getByRole("button", { name: "Entsperren", exact: true }).click();
    await expect(page.getByText(/1 Unterhaltung in „.*“ ist dir zugewiesen\./)).toBeVisible({ timeout: 60_000 });
    await expect(page.locator(".mail-list .mail-row", { hasText: "Angebot Website-Relaunch" }).locator(".mail-row-team")).toHaveText(/Du · Wartet/, { timeout: 60_000 });
  } finally {
    await fake.close();
    sql((db) => db.prepare("DELETE FROM instance_settings WHERE key='mailClient'").run());
  }
});
