import { test, expect, type Page } from "@playwright/test";
import { addMailTab } from "./mail-tab";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { z } from "zod";

// An invitation's people linked to contacts (#1445, modules/mail/ui/
// invite-contacts.tsx): "In Kalender übernehmen" with a contacts database
// chosen once and kept in the vault, the missing relation added from the
// dialog, a known attendee ticked, an unknown one added as a contact, the
// person's own address and the room left out, and the new appointment
// linked to both. Against the local fake IMAP/SMTP server as in
// mail.spec.ts (needs the e2e build and openssl). Nothing depends on
// today's date: the invitation's date is fixed and only stored.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const HOSTS = z.record(z.string(), z.record(z.string(), z.number())).parse(JSON.parse(readFileSync(join(process.cwd(), "tests/fixtures/mail/e2e-hosts.json"), "utf8")));
const PASSPHRASE = "Pferd Batterie Heftklammer";
const PASSWORD = "imap-geheim-1";
const HOST = "mail-invite-contacts.flowplan.test";
const created = z.object({ id: z.string() });
const bootAnswer = z.object({ workspace: z.object({ id: z.string() }), spaces: z.array(z.object({ id: z.string() })).min(1) });
const fieldsAnswer = z.array(z.looseObject({ id: z.string(), name: z.string(), type: z.string(), relationPage: z.string().optional() }));
const databaseAnswer = z.object({
  database: z.object({ version: z.number(), fields: fieldsAnswer, views: z.array(z.looseObject({ id: z.string() })) }),
  rows: z.array(z.object({ id: z.string(), cells: z.record(z.string(), z.json()) })),
});
type CommandData = NonNullable<Parameters<Page["request"]["post"]>[1]>["data"];
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const database = () => {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  return db;
};

async function signedInPerson(page: Page) {
  const db = database();
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  try {
    db.prepare("INSERT INTO instance_settings(key,value) VALUES('mailClient','true') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run();
    db.prepare("INSERT INTO users(id,subject,name,email,email_verified,onboarded_at) VALUES(?,?,?,?,1,?)").run(uid, `local:${uid}`, "Anna Mail", `${uid.slice(0, 8)}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(sha(token), uid, "[]", Date.now() + 3_600_000);
  } finally {
    db.close();
  }
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
}

function mailClientOff() {
  const db = database();
  try {
    db.prepare("DELETE FROM instance_settings WHERE key='mailClient'").run();
  } finally {
    db.close();
  }
}

const invitation = (to: string) =>
  `From: Lena Hoffmann <lena@partner.test>\nTo: ${to}\nSubject: Einladung: Kickoff Relaunch\nDate: ${new Date(Date.now() - 30 * 60_000).toUTCString().replace("GMT", "+0000")}\nMessage-ID: <kickoff-1@fake.test>\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary="inv"\n\n--inv\nContent-Type: text/plain; charset=utf-8\n\nBis dann!\n--inv\nContent-Type: text/calendar; charset=utf-8; method=REQUEST; name="invite.ics"\nContent-Disposition: attachment; filename="invite.ics"\n\nBEGIN:VCALENDAR\nVERSION:2.0\nMETHOD:REQUEST\nBEGIN:VEVENT\nUID:kickoff@partner.test\nSUMMARY:Kickoff Relaunch\nORGANIZER;CN=Lena Hoffmann:mailto:lena@partner.test\nATTENDEE;CN=Tom Berger;PARTSTAT=NEEDS-ACTION:mailto:tom@partner.test\nATTENDEE;CN=Anna:mailto:${to}\nATTENDEE;CUTYPE=ROOM;CN=Raum 2:mailto:raum2@partner.test\nDTSTART:20270114T090000Z\nDTEND:20270114T100000Z\nEND:VEVENT\nEND:VCALENDAR\n--inv--\n`;

test("mail: an invitation's attendees are matched with contacts and linked to the new appointment", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "The dialog is the same on phones (as a sheet).");
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const { FakeMailServer } = await import("../helpers/fake-mail-server");
  const ports = HOSTS[HOST];
  const address = `anna@${HOST}`;
  const fake = await FakeMailServer.start({ host: HOST, user: address, password: PASSWORD, imapPort: ports["993"], smtpPort: ports["465"] });
  fake.deliver("INBOX", invitation(address));
  try {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await signedInPerson(page);
    await page.addInitScript((pem) => {
      Object.assign(window, { __FLOWPLAN_E2E_MAIL_ROOTS__: pem });
    }, fake.caPem);
    // The first visit sets up the person's workspace.
    await page.goto("/");
    await addMailTab(page);
    await page.reload();
    await expect(page.getByRole("tab", { name: "Mail" })).toBeVisible({ timeout: 30_000 });

    // A contacts database with Lena, an appointments database without a relation yet.
    const command = async (data: CommandData) => {
      const response = await page.request.post("/api/command", { headers: { origin }, data });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    };
    const boot = bootAnswer.parse(await (await page.request.get("/api/bootstrap")).json());
    const stored = async (id: string) => databaseAnswer.parse(await (await page.request.get(`/api/pages/${id}`)).json());
    const make = async (title: string, fields: z.infer<typeof fieldsAnswer>) => {
      const { id } = created.parse(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "database" }));
      const { database: db } = await stored(id);
      await command({ action: "database.update", pageId: id, version: db.version, fields, views: db.views });
      return id;
    };
    const contacts = await make("Kunden", [
      { id: "title", name: "Name", type: "text" },
      { id: "mail", name: "E-Mail", type: "email" },
    ]);
    const lena = created.parse(await command({ action: "row.create", pageId: contacts, cells: { title: "Lena Hoffmann", mail: "Lena@partner.test" } })).id;
    const meetings = await make("Kundentermine", [
      { id: "title", name: "Titel", type: "text" },
      { id: "when", name: "Wann", type: "date" },
    ]);

    // Set up mail (the databases are now in the workspace's list).
    await page.reload();
    await expect(async () => {
      await page.evaluate(() => {
        if (location.hash !== "#mail") location.hash = "mail";
      });
      await expect(page.getByRole("heading", { name: "Mail einrichten" })).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 40_000 });
    await page.getByLabel("Mail-Passphrase").fill(PASSPHRASE);
    await page.getByLabel("Passphrase wiederholen").fill(PASSPHRASE);
    await page.getByRole("button", { name: "Weiter" }).click();
    await page.getByLabel("Ich habe den Wiederherstellungsschlüssel sicher aufbewahrt.").check({ timeout: 20_000 });
    await page.getByRole("button", { name: "Einrichtung abschließen" }).click();
    await page.getByRole("button", { name: "Konto hinzufügen" }).click();
    const account = page.getByRole("dialog", { name: "Konto hinzufügen" });
    await account.getByLabel("Mailadresse").fill(address);
    await account.getByRole("button", { name: "Manuell einrichten" }).click();
    await account.getByLabel("IMAP-Server (Port 993, TLS)").fill(HOST);
    await account.getByLabel("SMTP-Server").fill(HOST);
    await account.getByLabel("Passwort oder App-Passwort").fill(PASSWORD);
    await account.getByRole("button", { name: "Verbindung testen und speichern" }).click();
    await expect(account).toBeHidden({ timeout: 60_000 });

    const row = page.locator(".mail-list .mail-row", { hasText: "Einladung: Kickoff Relaunch" });
    await expect(row).toBeVisible({ timeout: 60_000 });
    await row.locator("a").click();
    await page.getByRole("region", { name: "Einladung" }).getByRole("button", { name: "In Kalender übernehmen" }).click();
    const dialog = page.getByRole("dialog", { name: "In Kalender übernehmen" });
    await expect(dialog).toBeVisible();
    // The label also holds the chosen option's text (modules/ui/ui/select.tsx).
    await dialog.getByLabel(/^Datenbank/).selectOption(meetings);
    await dialog.getByLabel("Kontakte-Datenbank").selectOption(contacts);

    // No relation yet: added from the dialog.
    await expect(dialog).toContainText("Relation zu „Kunden“");
    await dialog.getByRole("button", { name: "Eigenschaft „Kontakte“ anlegen" }).click();
    const people = dialog.getByRole("list", { name: "Teilnehmende" });
    const lenaBox = people.getByRole("checkbox", { name: /Lena Hoffmann/ });
    await expect(lenaBox).toBeEnabled({ timeout: 20_000 });
    await expect(lenaBox).toBeChecked();
    // Tom is no contact yet; the person's own address and the room are not listed.
    await expect(people.getByRole("listitem")).toHaveCount(2);
    await expect(people).not.toContainText(address);
    await expect(people).not.toContainText("raum2@partner.test");
    await people.getByRole("listitem").filter({ hasText: "tom@partner.test" }).getByRole("button", { name: "Als Kontakt anlegen" }).click();
    const tomBox = people.getByRole("checkbox", { name: /Tom Berger/ });
    await expect(tomBox).toBeChecked({ timeout: 20_000 });
    await dialog.getByRole("button", { name: "Übernehmen" }).click();
    await expect(page.getByText("Termin übernommen und mit 2 Kontakten verknüpft.")).toBeVisible({ timeout: 20_000 });

    // On the server: Tom as a contact, the appointment linked to both.
    const tom = (await stored(contacts)).rows.find((r) => r.cells.mail === "tom@partner.test");
    expect(tom?.cells.title).toBe("Tom Berger");
    const calendar = await stored(meetings);
    const relation = calendar.database.fields.find((f) => f.type === "relation" && f.relationPage === contacts);
    expect(relation).toBeTruthy();
    expect(calendar.rows).toHaveLength(1);
    expect(calendar.rows[0].cells.title).toBe("Kickoff Relaunch");
    const linked = z.array(z.string()).parse(calendar.rows[0].cells[relation!.id]);
    expect(linked.sort()).toEqual([lena, tom!.id].sort());

    // The contacts database is remembered for the next invitation.
    await page.getByRole("region", { name: "Einladung" }).getByRole("button", { name: "In Kalender übernehmen" }).click();
    await expect(page.getByRole("dialog", { name: "In Kalender übernehmen" }).getByLabel("Kontakte-Datenbank")).toHaveValue(contacts);
    await page.keyboard.press("Escape");
    expect(errors).toEqual([]);
  } finally {
    await fake.close();
    mailClientOff();
  }
});
