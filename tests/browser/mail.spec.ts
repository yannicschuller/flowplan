import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// The mail client end to end (docs/specs/mail.md, components/mail): set up
// the vault (passphrase, recovery key), add an account by hand, read (HTML
// in the sandboxed frame, remote images blocked until allowed, open = read),
// reply with the undo window, archive with a shortcut, search, new mail
// through IDLE, and unlock after a reload – against a local fake IMAP/SMTP
// server over TLS 1.3 (tests/helpers/fake-mail-server.ts) that the relay
// reaches through the e2e build's route for made-up *.test hosts
// (scripts/e2e-server.mjs, tests/fixtures/mail/e2e-hosts.json) and whose
// throwaway CA the page trusts in that build only (lib/mail/tls.ts).
// Needs the specs' production build (`npm run build:e2e`) and openssl.
// The fake servers' fixed ports stay below Linux's ephemeral range
// (32768–60999), where an outgoing connection could already hold them.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const HOSTS = JSON.parse(readFileSync(join(process.cwd(), "tests/fixtures/mail/e2e-hosts.json"), "utf8")) as Record<string, Record<string, number>>;
const PASSPHRASE = "Pferd Batterie Heftklammer";
const PASSWORD = "imap-geheim-1";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const database = () => {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  return db;
};

// A person of their own (the mail client is not for demo accounts) and the
// mail client switched on for the instance.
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

// Off again afterwards: the specs after this one on the same server see
// the instance as it was (no Mail tab).
function mailClientOff() {
  const db = database();
  try {
    db.prepare("DELETE FROM instance_settings WHERE key='mailClient'").run();
  } finally {
    db.close();
  }
}

async function startFake(host: string) {
  const { FakeMailServer, sampleMessages } = await import("../helpers/fake-mail-server");
  const ports = HOSTS[host];
  const fake = await FakeMailServer.start({ host, user: `anna@${host}`, password: PASSWORD, imapPort: ports["993"], smtpPort: ports["465"] });
  for (const m of sampleMessages({ to: `anna@${host}`, lang: "de", now: new Date() })) fake.deliver(m.path, m.raw, m.flags, m.date);
  return fake;
}

async function setUpMail(page: Page, host: string, caPem: string) {
  // The newsletter's remote picture, once allowed: answered here, never fetched.
  await page.route("https://tracker.newsletter.test/**", (route) => route.fulfill({ status: 204 }));
  await page.addInitScript((pem) => {
    (window as unknown as Record<string, string>).__FLOWPLAN_E2E_MAIL_ROOTS__ = pem;
  }, caPem);
  // The first visit of a new person sets up their workspace on the start page.
  await page.goto("/");
  await expect(page.getByRole("tab", { name: "Mail" })).toBeVisible({ timeout: 30_000 });
  // Once the app listens (after hydration), the address opens the mail screen.
  await expect(async () => {
    await page.evaluate(() => {
      if (location.hash !== "#mail") location.hash = "mail";
    });
    await expect(page.getByRole("heading", { name: "Mail einrichten" })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 40_000 });
  await page.getByLabel("Mail-Passphrase").fill(PASSPHRASE);
  await page.getByLabel("Passphrase wiederholen").fill(PASSPHRASE);
  await page.getByRole("button", { name: "Weiter" }).click();
  await expect(page.getByTestId("mail-recovery-key")).toHaveText(/^([A-Z2-7]{4}-){12}[A-Z2-7]{4}$/, { timeout: 20_000 });
  const finish = page.getByRole("button", { name: "Einrichtung abschließen" });
  await expect(finish).toBeDisabled();
  await page.getByLabel("Ich habe den Wiederherstellungsschlüssel sicher aufbewahrt.").check();
  await finish.click();
  await page.getByRole("button", { name: "Konto hinzufügen" }).click();
  const dialog = page.getByRole("dialog", { name: "Konto hinzufügen" });
  await dialog.getByLabel("Mailadresse").fill(`anna@${host}`);
  await dialog.getByRole("button", { name: "Manuell einrichten" }).click();
  await dialog.getByLabel("IMAP-Server (Port 993, TLS)").fill(host);
  await dialog.getByLabel("SMTP-Server").fill(host);
  await dialog.getByLabel("Passwort oder App-Passwort").fill(PASSWORD);
  await dialog.getByRole("button", { name: "Verbindung testen und speichern" }).click();
  await expect(dialog).toBeHidden({ timeout: 60_000 });
}

test("mail: set up, add an account, read safely, reply with undo, archive, search, new mail, unlock again", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "The phone has its own test below.");
  test.setTimeout(240_000);
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const host = "mail-desktop.flowplan.test";
  const fake = await startFake(host);
  try {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await signedInPerson(page);
    await setUpMail(page, host, fake.caPem);

    // The inbox, newest first, with the conversation of the offer grouped.
    const list = page.locator(".mail-list");
    await expect(list.locator(".mail-row")).toHaveCount(3, { timeout: 60_000 });
    await expect(list.locator(".mail-row").first()).toContainText("Retro am Donnerstag");
    await expect(list.locator(".mail-row", { hasText: "Angebot Website-Relaunch" })).toContainText("2");

    // HTML mail: sanitized, in a sandboxed frame with its own policy; the
    // remote picture is blocked until "Einmal laden"; open = read.
    await list.locator(".mail-row", { hasText: "Neu im Dezember" }).locator("a").click();
    const frame = page.locator("iframe.mail-frame");
    await expect(frame).toHaveAttribute("sandbox", "allow-popups allow-popups-to-escape-sandbox");
    await expect(page.frameLocator("iframe.mail-frame").getByRole("heading", { name: "Mail ist da" })).toBeVisible();
    expect(await frame.getAttribute("srcdoc")).not.toContain("<script");
    expect(await frame.getAttribute("srcdoc")).toContain("default-src 'none'; img-src data: blob:;");
    await expect(page.getByText("Externe Bilder wurden blockiert")).toBeVisible();
    await page.getByRole("button", { name: "Einmal laden" }).click();
    await expect(page.getByText("Externe Bilder wurden blockiert")).toBeHidden();
    expect(await frame.getAttribute("srcdoc")).toContain("img-src data: blob: https:");
    await expect.poll(() => fake.mailboxes.get("INBOX")!.messages.find((m) => m.raw.toString().includes("news-1"))?.flags).toContain("\\Seen");

    // Reply (R), take it back, send again; a copy lands in "Gesendet" and
    // the original is marked answered.
    await list.locator(".mail-row", { hasText: "Retro am Donnerstag" }).locator("a").click();
    await expect(page.locator("#mail-reader-subject")).toHaveText("Retro am Donnerstag");
    // Plain text with its links; R once the mail is loaded.
    await expect(page.locator(".mail-text")).toContainText("Notizen der letzten Retro");
    await page.locator("#mail-reader-subject").focus();
    await page.keyboard.press("r");
    const compose = page.getByTestId("mail-compose");
    await expect(compose).toBeVisible();
    await expect(compose.getByLabel("An", { exact: true })).toHaveValue("Jonas Weber <jonas@team.test>");
    await expect(compose.getByLabel("Betreff", { exact: true })).toHaveValue("Re: Retro am Donnerstag");
    await compose.getByLabel("Text der Mail").press("Control+Home");
    await compose.getByLabel("Text der Mail").pressSequentially("Mache ich, bis morgen. ");
    await compose.getByRole("button", { name: /Senden/ }).click();
    await expect(compose).toBeHidden();
    await page.getByRole("button", { name: "Rückgängig" }).click();
    await expect(compose).toBeVisible();
    await expect(compose.getByLabel("Text der Mail")).toHaveValue(/^Mache ich, bis morgen\. /);
    expect(fake.sent).toHaveLength(0);
    await compose.getByLabel("Text der Mail").press("Control+Enter");
    await expect(compose).toBeHidden();
    await expect.poll(() => fake.sent.length, { timeout: 20_000 }).toBe(1);
    expect(fake.sent[0].to).toEqual(["jonas@team.test"]);
    expect(fake.sent[0].data).toContain("Mache ich, bis morgen.");
    expect(fake.sent[0].data).toMatch(/In-Reply-To: <retro-1@fake\.test>/);
    await expect.poll(() => fake.mailboxes.get("Sent")!.messages.some((m) => m.raw.toString().includes("Mache ich, bis morgen."))).toBe(true);
    await expect.poll(() => fake.mailboxes.get("INBOX")!.messages.find((m) => m.raw.toString().includes("retro-1"))?.flags).toContain("\\Answered");

    // Archive with E: gone from the inbox, in "Archiv" on the server.
    await page.locator("#mail-reader-subject").focus();
    await page.keyboard.press("e");
    await expect(list.locator(".mail-row", { hasText: "Retro am Donnerstag" })).toHaveCount(0);
    await expect.poll(() => fake.mailboxes.get("Archive")!.messages.length).toBe(1);

    // Search: the cache at once, then the server.
    await page.getByRole("searchbox", { name: /suchen/ }).fill("Zeitplan");
    await page.getByRole("searchbox", { name: /suchen/ }).press("Enter");
    await expect(page.getByText("1 Treffer")).toBeVisible({ timeout: 20_000 });
    await expect(list.locator(".mail-row")).toHaveCount(1);
    await page.getByRole("button", { name: "Suche beenden" }).click();

    // New mail while the inbox is open (IDLE).
    fake.deliver("INBOX", `From: Mia Klein <mia@team.test>\nTo: anna@${host}\nSubject: Kurze Frage\nDate: ${new Date().toUTCString()}\nMessage-ID: <neu-1@fake.test>\n\nHast du kurz Zeit?\n`);
    await expect(list.locator(".mail-row", { hasText: "Kurze Frage" }))
      .toBeVisible({ timeout: 30_000 })
      .catch((error) => {
        throw new Error(`${(error as Error).message}\nIMAP: ${fake.log.slice(-25).join(" | ")}`);
      });

    // After a reload the vault is locked; the passphrase opens it again.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Mail entsperren" })).toBeVisible({ timeout: 20_000 });
    await page.getByLabel("Mail-Passphrase").fill("falsche Passphrase");
    await page.getByRole("button", { name: "Entsperren", exact: true }).click();
    await expect(page.getByText("Passphrase oder Schlüssel stimmt nicht.")).toBeVisible({ timeout: 20_000 });
    await page.getByLabel("Mail-Passphrase").fill(PASSPHRASE);
    await page.getByRole("button", { name: "Entsperren", exact: true }).click();
    await expect(list.locator(".mail-row", { hasText: "Kurze Frage" })).toBeVisible({ timeout: 30_000 });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await fake.close();
    mailClientOff();
  }
});

test("mail on a phone: the list, then the reader as its own screen, writing in full screen", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "mobile", "The desktop has its own test above.");
  test.setTimeout(180_000);
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const host = "mail-mobile.flowplan.test";
  const fake = await startFake(host);
  try {
    await signedInPerson(page);
    await setUpMail(page, host, fake.caPem);
    const list = page.locator(".mail-list");
    await expect(list.locator(".mail-row")).toHaveCount(3, { timeout: 60_000 });
    await list.locator(".mail-row", { hasText: "Retro am Donnerstag" }).locator("a").click();
    await expect(page.locator("#mail-reader-subject")).toHaveText("Retro am Donnerstag");
    await expect(list).toBeHidden();
    const back = page.getByRole("button", { name: "Zurück zur Liste" });
    expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.getByRole("button", { name: /^Antworten/ }).click();
    const compose = page.getByTestId("mail-compose");
    await expect(compose).toBeVisible();
    const box = (await compose.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(page.viewportSize()!.width - 1);
    await compose.getByRole("button", { name: "Schließen (Entwurf behalten)" }).click();
    await back.click();
    await expect(list).toBeVisible();
  } finally {
    await fake.close();
    mailClientOff();
  }
});

test("mail: a row's own context menu – right-click, the context menu key, mark read and unread, Escape", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "The floating menu at the pointer (phones get the same items as a sheet).");
  test.setTimeout(180_000);
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const host = "mail-menu.flowplan.test";
  const fake = await startFake(host);
  try {
    await signedInPerson(page);
    await setUpMail(page, host, fake.caPem);
    const list = page.locator(".mail-list");
    await expect(list.locator(".mail-row")).toHaveCount(3, { timeout: 60_000 });
    const row = list.locator(".mail-row", { hasText: "Retro am Donnerstag" });
    const retroFlags = () => fake.mailboxes.get("INBOX")!.messages.find((m) => m.raw.toString().includes("retro-1"))?.flags ?? [];

    // Right-click: Flowplan's menu, not the browser's, and no text selected.
    await row.locator("a").click({ button: "right" });
    const menu = page.getByRole("menu", { name: "Retro am Donnerstag" });
    await expect(menu).toBeVisible();
    for (const name of ["Öffnen", "Antworten (R)", "Allen antworten (A)", "Weiterleiten (F)", "Als gelesen markieren", "Markieren (S)", "Verschieben nach …", "Archivieren (E)", "Löschen (#)", "Als Aufgabe …", "Als Seite …", "Zu Datensatz …", "In Seite einfügen …", "Als .eml herunterladen"])
      await expect(menu.getByRole("menuitem", { name, exact: true })).toBeVisible();
    expect(await page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("");

    // Read, then unread again – on the server, without opening the mail.
    await menu.getByRole("menuitem", { name: "Als gelesen markieren" }).click();
    await expect(menu).toBeHidden();
    await expect.poll(retroFlags).toContain("\\Seen");
    await expect(row).not.toHaveAttribute("data-unread");
    await row.locator("a").click({ button: "right" });
    await menu.getByRole("menuitem", { name: "Als ungelesen markieren (U)" }).click();
    await expect.poll(retroFlags).not.toContain("\\Seen");
    await expect(row).toHaveAttribute("data-unread", "");
    await expect(page.locator("#mail-reader-subject")).toHaveCount(0);

    // From the keyboard: Shift+F10 on the focused row, Escape back to it.
    await row.locator("a").focus();
    await page.keyboard.press("Shift+F10");
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Öffnen" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(row.locator("a")).toBeFocused();
    // Escape closed only the menu: nothing was opened.
    await expect(page.locator("#mail-reader-subject")).toHaveCount(0);

    // "Öffnen" opens the mail in the reader.
    await row.locator("a").click({ button: "right" });
    await menu.getByRole("menuitem", { name: "Öffnen" }).click();
    await expect(page.locator("#mail-reader-subject")).toHaveText("Retro am Donnerstag");
  } finally {
    await fake.close();
    mailClientOff();
  }
});

// Organising (docs/specs/mail.md "Organising"): "Abmelden" through the send
// queue, an invitation's card, snoozing into "Zurückgestellt" and back, a
// mail sent later from Drafts, filter rules on existing and on new mail,
// and search in all folders. Times are chosen relative to now; nothing
// depends on today's date.
test("mail: unsubscribe, invitation card, snooze, send later, filter rules, search all folders", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "The dialogs are the same on phones (as sheets).");
  test.setTimeout(240_000);
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const host = "mail-organise.flowplan.test";
  const fake = await startFake(host);
  const date = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toUTCString().replace("GMT", "+0000");
  fake.deliver(
    "INBOX",
    `From: Flowplan Newsletter <news@newsletter.test>\nTo: anna@${host}\nSubject: Tipps für den Jahreswechsel\nDate: ${date(60)}\nMessage-ID: <news-2@fake.test>\nList-Id: "Flowplan News" <news.newsletter.test>\nList-Unsubscribe: <mailto:leave@newsletter.test?subject=unsubscribe%2042>, <https://newsletter.test/u/42>\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\nContent-Type: text/plain; charset=utf-8\n\nGute Vorsätze.\n`,
  );
  fake.deliver(
    "INBOX",
    `From: Lena Hoffmann <lena@partner.test>\nTo: anna@${host}\nSubject: Einladung: Planung Q1\nDate: ${date(30)}\nMessage-ID: <invite-1@fake.test>\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary="inv"\n\n--inv\nContent-Type: text/plain; charset=utf-8\n\nBis dann!\n--inv\nContent-Type: text/calendar; charset=utf-8; method=REQUEST; name="invite.ics"\nContent-Disposition: attachment; filename="invite.ics"\n\nBEGIN:VCALENDAR\nVERSION:2.0\nMETHOD:REQUEST\nBEGIN:VEVENT\nUID:plan-q1@partner.test\nSUMMARY:Planung Q1\nLOCATION:Raum 2\nORGANIZER;CN=Lena Hoffmann:mailto:lena@partner.test\nDTSTART:20270114T090000Z\nDTEND:20270114T100000Z\nEND:VEVENT\nEND:VCALENDAR\n--inv--\n`,
  );
  try {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await signedInPerson(page);
    await setUpMail(page, host, fake.caPem);
    const list = page.locator(".mail-list");
    await expect(list.locator(".mail-row", { hasText: "Einladung: Planung Q1" })).toBeVisible({ timeout: 60_000 });

    // "Abmelden": a mail to the list's address with the subject it asks for, through the undo queue.
    await list.locator(".mail-row", { hasText: "Tipps für den Jahreswechsel" }).locator("a").click();
    await expect(page.getByText("Newsletter „Flowplan News“")).toBeVisible();
    await page.getByRole("button", { name: "Abmelden" }).click();
    const unsubscribe = page.getByRole("dialog", { name: "Abmelden" });
    await expect(unsubscribe).toContainText("leave@newsletter.test");
    await unsubscribe.getByRole("button", { name: "Abmelde-Mail senden" }).click();
    await expect.poll(() => fake.sent.length, { timeout: 30_000 }).toBe(1);
    expect(fake.sent[0].to).toEqual(["leave@newsletter.test"]);
    expect(fake.sent[0].data).toMatch(/Subject: unsubscribe 42/);

    // An invitation: a card with "In Kalender übernehmen".
    await list.locator(".mail-row", { hasText: "Einladung: Planung Q1" }).locator("a").click();
    const card = page.getByRole("region", { name: "Einladung" });
    await expect(card).toContainText("Planung Q1");
    await expect(card).toContainText("Raum 2");
    await card.getByRole("button", { name: "In Kalender übernehmen" }).click();
    await expect(page.getByRole("dialog", { name: "In Kalender übernehmen" })).toBeVisible();
    await page.keyboard.press("Escape");

    // Snooze: into "Zurückgestellt" (made now), listed under "Geplant", back on a click.
    await list.locator(".mail-row", { hasText: "Retro am Donnerstag" }).locator("a").click();
    await page.getByRole("button", { name: "Weitere Aktionen" }).click();
    await page.getByRole("menuitem", { name: "Zurückstellen …" }).click();
    await page.getByRole("dialog", { name: "Zurückstellen bis …" }).getByRole("button", { name: /^Morgen früh/ }).click();
    await expect(list.locator(".mail-row", { hasText: "Retro am Donnerstag" })).toHaveCount(0);
    // "Zurückgestellt" in modified UTF-7 (the fake server has no UTF8=ACCEPT).
    const snoozedBox = () => [...fake.mailboxes.values()].find((b) => b.path.endsWith("ckgestellt"));
    await expect.poll(() => snoozedBox()?.messages.length ?? 0).toBe(1);
    await page.getByRole("button", { name: /^Geplant/ }).click();
    const planned = page.getByRole("dialog", { name: "Geplant" });
    await expect(planned).toContainText("Retro am Donnerstag");
    await planned.getByRole("button", { name: "Jetzt zurückholen" }).click();
    const retro = () => fake.mailboxes.get("INBOX")!.messages.find((m) => m.raw.toString().includes("retro-1"));
    await expect.poll(() => (retro() ? (retro()!.flags.includes("\\Seen") ? "read" : "unread") : "away"), { timeout: 30_000 }).toBe("unread");
    expect(snoozedBox()!.messages).toHaveLength(0);
    await page.keyboard.press("Escape");

    // Send later: waits in Drafts (found by its text: the subject is encoded),
    // listed under "Geplant", "Jetzt senden" sends it.
    await page.getByRole("button", { name: "Verfassen" }).click();
    const compose = page.getByTestId("mail-compose");
    await compose.getByLabel("An", { exact: true }).fill("jonas@team.test");
    await compose.getByLabel("Betreff", { exact: true }).fill("Später gesendet");
    await compose.getByLabel("Text der Mail").fill("Guten Morgen!");
    await compose.getByRole("button", { name: "Weitere Sendeoptionen" }).click();
    await page.getByRole("menuitem", { name: "Später senden …" }).click();
    await page.getByRole("dialog", { name: "Später senden" }).getByRole("button", { name: /^Morgen früh/ }).click();
    await expect(compose).toBeHidden();
    await expect.poll(() => fake.mailboxes.get("Drafts")!.messages.filter((m) => m.raw.toString().includes("Guten Morgen!")).length).toBe(1);
    expect(fake.sent).toHaveLength(1);
    await page.getByRole("button", { name: /^Geplant/ }).click();
    await expect(planned).toContainText("Später gesendet");
    await planned.getByRole("button", { name: "Jetzt senden" }).click();
    await expect.poll(() => fake.sent.length, { timeout: 30_000 }).toBe(2);
    expect(fake.sent[1].to).toEqual(["jonas@team.test"]);
    expect(fake.sent[1].data).toContain("Guten Morgen!");
    await expect.poll(() => fake.mailboxes.get("Drafts")!.messages.filter((m) => m.raw.toString().includes("Guten Morgen!")).length).toBe(0);
    await expect(planned).not.toContainText("Später gesendet");
    await page.keyboard.press("Escape");

    // A rule: newsletters read, labelled and into the archive – the ones there, then a new one.
    await page.getByRole("button", { name: "Mail-Einstellungen" }).first().click();
    await page.getByRole("button", { name: "Filterregeln …" }).click();
    const rules = page.getByRole("dialog", { name: "Filterregeln" });
    await rules.getByRole("button", { name: "Neue Regel" }).click();
    const editor = page.getByRole("dialog", { name: "Neue Regel" });
    await editor.getByLabel("Text der Bedingung 1").fill("newsletter.test");
    await editor.getByLabel("Als gelesen markieren").check();
    await editor.getByLabel("Label (optional)").fill("Werbung");
    await editor.getByLabel("Verschieben nach").selectOption({ label: "Archiv" });
    await editor.getByRole("button", { name: "Regel speichern" }).click();
    await expect(rules).toContainText("newsletter.test");
    await rules.getByRole("button", { name: "Auf vorhandene Mails anwenden" }).click();
    await expect(rules.getByText("Die Regel hat 2 Mails bearbeitet.")).toBeVisible({ timeout: 30_000 });
    const archived = () => fake.mailboxes.get("Archive")!.messages.filter((m) => m.raw.toString().includes("newsletter.test"));
    expect(archived()).toHaveLength(2);
    for (const m of archived()) expect(m.flags).toEqual(expect.arrayContaining(["\\Seen", "Werbung"]));
    await page.keyboard.press("Escape");
    await expect(list.locator(".mail-row", { hasText: "Tipps für den Jahreswechsel" })).toHaveCount(0);
    fake.deliver("INBOX", `From: Flowplan Newsletter <news@newsletter.test>\nTo: anna@${host}\nSubject: Noch ein Newsletter\nDate: ${new Date().toUTCString()}\nMessage-ID: <news-3@fake.test>\n\nMehr Tipps.\n`);
    await expect.poll(() => archived().length, { timeout: 60_000 }).toBe(3);

    // Search in all folders finds the archived newsletter from the inbox.
    await page.getByLabel("In allen Ordnern suchen").check();
    await page.getByRole("searchbox", { name: /suchen/ }).fill("Jahreswechsel");
    await page.getByRole("searchbox", { name: /suchen/ }).press("Enter");
    await expect(page.getByText("1 Treffer")).toBeVisible({ timeout: 30_000 });
    await expect(list.locator(".mail-row", { hasText: "Tipps für den Jahreswechsel" })).toBeVisible();
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await fake.close();
    mailClientOff();
  }
});
