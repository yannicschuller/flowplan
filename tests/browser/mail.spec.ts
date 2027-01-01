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

// Website icons allowed on the instance (the default) or not (#1995).
function instanceIcons(on: boolean) {
  const db = database();
  try {
    if (on) db.prepare("DELETE FROM instance_settings WHERE key='mailClientIcons'").run();
    else db.prepare("INSERT INTO instance_settings(key,value) VALUES('mailClientIcons','false') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run();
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
  // A different one: the field is marked and has the focus (#2081).
  const repeat = page.getByLabel("Passphrase wiederholen");
  await repeat.fill(`${PASSPHRASE}?`);
  await page.getByRole("button", { name: "Weiter" }).click();
  await expect(repeat).toBeFocused();
  await expect(repeat).toHaveAccessibleDescription("Die Passphrasen stimmen nicht überein.");
  await repeat.fill(PASSPHRASE);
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
    // The newsletter's line comes a moment later and moves the buttons down.
    await expect(page.getByText("Newsletter „Flowplan News“")).toBeVisible();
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
    // The actions are one Tab stop, the arrow keys move between them.
    const actions = page.getByRole("toolbar", { name: "Aktionen für diese Mail" });
    await expect(actions.locator("button[tabindex='0']")).toHaveCount(1);
    await actions.getByRole("button", { name: /^Antworten/ }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(actions.getByRole("button", { name: /^Allen antworten/ })).toBeFocused();
    await page.keyboard.press("End");
    await expect(actions.getByRole("button", { name: "Weitere Aktionen" })).toBeFocused();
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
    // Discarded unchanged, it is offered back as well: it is in no folder.
    await compose.getByRole("button", { name: "Entwurf verwerfen" }).click();
    await page.locator(".toast", { hasText: "Entwurf verworfen." }).getByRole("button", { name: "Rückgängig" }).click();
    await expect(compose.getByLabel("Text der Mail")).toHaveValue(/^Mache ich, bis morgen\. /);
    await compose.getByLabel("Text der Mail").press("Control+Enter");
    await expect(compose).toBeHidden();
    await expect.poll(() => fake.sent.length, { timeout: 20_000 }).toBe(1);
    expect(fake.sent[0].to).toEqual(["jonas@team.test"]);
    expect(fake.sent[0].data).toContain("Mache ich, bis morgen.");
    expect(fake.sent[0].data).toMatch(/In-Reply-To: <retro-1@fake\.test>/);
    await expect.poll(() => fake.mailboxes.get("Sent")!.messages.some((m) => m.raw.toString().includes("Mache ich, bis morgen."))).toBe(true);
    await expect.poll(() => fake.mailboxes.get("INBOX")!.messages.find((m) => m.raw.toString().includes("retro-1"))?.flags).toContain("\\Answered");

    // Single-key shortcuts switched off (#2033): E does nothing; on again
    // for the rest. The overview lists choosing and editing a draft too.
    const shortcuts = page.getByRole("dialog", { name: "Tastenkürzel" });
    for (const on of [false, true]) {
      await page.keyboard.press("ControlOrMeta+/");
      const single = shortcuts.getByRole("switch", { name: "Kürzel aus einer Taste" });
      await single.click();
      await expect(single).toHaveAttribute("aria-checked", String(on));
      const keys = shortcuts.getByRole("region", { name: "Mail", exact: true });
      // X chooses only while single keys are on.
      await expect(keys).toContainText("Offenen Entwurf bearbeiten");
      await expect(keys.getByText("Mails auswählen / einen Bereich auswählen")).toHaveCount(on ? 1 : 0);
      await page.keyboard.press("Escape");
      await expect(shortcuts).toBeHidden();
      if (on) break;
      await page.locator("#mail-reader-subject").focus();
      await page.keyboard.press("e");
      await page.keyboard.press("r");
      await expect(compose).toBeHidden();
      await expect(page.locator("#mail-reader-subject")).toHaveText("Retro am Donnerstag");
    }

    // Escape closes the mail: its row has the focus, Enter opens it again.
    await page.locator("#mail-reader-subject").focus();
    await page.keyboard.press("Escape");
    const retro = list.locator(".mail-row", { hasText: "Retro am Donnerstag" }).locator("a");
    await expect(retro).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#mail-reader-subject")).toHaveText("Retro am Donnerstag");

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
    // Marked, described by the message, and the caret is back in it.
    await expect(page.getByLabel("Mail-Passphrase")).toBeFocused();
    await expect(page.getByLabel("Mail-Passphrase")).toHaveAccessibleDescription("Passphrase oder Schlüssel stimmt nicht.");
    await page.getByLabel("Mail-Passphrase").fill(PASSPHRASE);
    await page.getByRole("button", { name: "Entsperren", exact: true }).click();
    await expect(list.locator(".mail-row", { hasText: "Kurze Frage" })).toBeVisible({ timeout: 30_000 });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await fake.close();
    mailClientOff();
  }
});

// Passkeys made easy to find (components/mail/passkey-offer.tsx): the lock
// screen's hint, the offer after unlocking with the passphrase, a passkey
// without the PRF extension refused with a clear message, and "Nicht mehr
// fragen" kept on this device. The headless browser has no built-in
// authenticator (and WebAuthn refuses the test server's IP address as the
// relying party), so the page is told it has one and the new passkey comes
// back without a PRF result – the unlock with a working passkey is covered
// by tests/mail-vault.test.ts.
test("mail: the passkey hint on the lock screen, the offer after unlocking, \"Nicht mehr fragen\"", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "The same screens on phones.");
  test.setTimeout(180_000);
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const host = "mail-passkey.flowplan.test";
  const fake = await startFake(host);
  try {
    await page.addInitScript(() => {
      const credential = window.PublicKeyCredential as unknown as Record<string, unknown> | undefined;
      if (credential) credential.isUserVerifyingPlatformAuthenticatorAvailable = () => Promise.resolve(true);
      // A passkey whose authenticator gives no PRF output.
      navigator.credentials.create = () =>
        Promise.resolve({ rawId: new Uint8Array([1, 2, 3, 4]).buffer, getClientExtensionResults: () => ({}) } as unknown as Credential);
      navigator.credentials.get = () =>
        Promise.resolve({ rawId: new Uint8Array([1, 2, 3, 4]).buffer, getClientExtensionResults: () => ({}) } as unknown as Credential);
    });
    await signedInPerson(page);
    await setUpMail(page, host, fake.caPem);
    const list = page.locator(".mail-list");
    await expect(list.locator(".mail-row")).toHaveCount(3, { timeout: 60_000 });
    // Not right after setting up.
    await expect(page.getByTestId("mail-passkey-offer")).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole("heading", { name: "Mail entsperren" })).toBeVisible({ timeout: 20_000 });
    const hint = page.getByTestId("mail-passkey-hint");
    await expect(hint).toContainText("Schneller entsperren mit");
    await expect(page.getByRole("button", { name: "Mit Passkey entsperren" })).toHaveCount(0);
    await page.getByLabel("Mail-Passphrase").fill(PASSPHRASE);
    await page.getByRole("button", { name: "Entsperren", exact: true }).click();
    const offer = page.getByTestId("mail-passkey-offer");
    await expect(offer).toContainText(/Nächstes Mal mit .+ entsperren\?/, { timeout: 30_000 });
    await expect(list.locator(".mail-row")).toHaveCount(3, { timeout: 60_000 });

    // No PRF: a clear message, nothing stored, the offer stays.
    await offer.getByRole("button", { name: "Einrichten" }).click();
    await expect(offer.getByRole("alert")).toHaveText("Dieser Passkey kann den Tresor nicht öffnen (keine PRF-Unterstützung).");
    await offer.getByRole("button", { name: "Nicht mehr fragen" }).click();
    await expect(offer).toHaveCount(0);

    // Declined on this device: no offer and no hint any more.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Mail entsperren" })).toBeVisible({ timeout: 20_000 });
    await page.getByLabel("Mail-Passphrase").fill(PASSPHRASE);
    await expect(hint).toHaveCount(0);
    await page.getByRole("button", { name: "Entsperren", exact: true }).click();
    await expect(list.locator(".mail-row")).toHaveCount(3, { timeout: 60_000 });
    await expect(offer).toHaveCount(0);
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
    // Back from the last mail of a list that scrolls: the list stands where it
    // was, with the focus on that mail.
    await page.addStyleTag({ content: ".mail-list { flex: none !important; max-height: 120px }" });
    const last = list.locator(".mail-row").last().locator("a");
    await list.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    const top = await list.evaluate((el) => el.scrollTop);
    expect(top).toBeGreaterThan(0);
    await last.click();
    await expect(list).toBeHidden();
    await page.getByRole("button", { name: "Zurück zur Liste" }).click();
    await expect(last).toBeFocused();
    expect(await list.evaluate((el) => el.scrollTop)).toBe(top);
    await list.locator(".mail-row", { hasText: "Retro am Donnerstag" }).locator("a").click();
    await expect(page.locator("#mail-reader-subject")).toHaveText("Retro am Donnerstag");
    await expect(list).toBeHidden();
    // One way back: the top bar's arrow, to the folder's list.
    const back = page.getByRole("button", { name: "Zurück zur Liste" });
    await expect(back).toHaveCount(1);
    await expect(page.locator(".topbar").getByRole("button", { name: "Zurück zur Liste" })).toBeVisible();
    expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.getByRole("button", { name: /^Antworten/ }).click();
    const compose = page.getByTestId("mail-compose");
    await expect(compose).toBeVisible();
    const box = (await compose.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(page.viewportSize()!.width - 1);
    // Nothing behind it can be reached: Tab goes round inside.
    await expect(compose).toHaveAttribute("aria-modal", "true");
    await compose.locator("button:enabled").last().focus();
    await page.keyboard.press("Tab");
    expect(await compose.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    // With a hardware keyboard's hints on, too: no shortcut in "Senden", and
    // nothing of the row beyond the screen.
    await page.evaluate(() => document.documentElement.setAttribute("data-keyboard-hints", "on"));
    await expect(compose.locator(".mail-compose-foot kbd")).toBeHidden();
    const ends = await compose.locator(".mail-compose-foot button").evaluateAll((all) => all.map((el) => el.getBoundingClientRect().right));
    expect(Math.max(...ends)).toBeLessThanOrEqual(page.viewportSize()!.width);
    // With the keyboard of iOS open and the page moved up for the caret,
    // "Schließen" and "Senden" stay in the visible part.
    const docked = await page.evaluate(() => {
      const root = document.documentElement;
      root.style.setProperty("--keyboard-visible-top", "120px");
      root.style.setProperty("--keyboard-visible-end", "480px");
      root.classList.add("keyboard-docked");
      const at = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const result = { head: at(".mail-compose-head").top, foot: at(".mail-compose-foot").bottom };
      root.classList.remove("keyboard-docked");
      root.style.removeProperty("--keyboard-visible-top");
      root.style.removeProperty("--keyboard-visible-end");
      return result;
    });
    expect(docked.head).toBeGreaterThanOrEqual(120);
    expect(docked.foot).toBeLessThanOrEqual(481);
    expect(docked.foot).toBeGreaterThan(400);
    await compose.getByRole("button", { name: "Schließen (Entwurf behalten)" }).click();
    await expect(compose).toBeHidden();
    await expect(page.getByRole("button", { name: /^Antworten/ })).toBeFocused();
    await back.click();
    await expect(list).toBeVisible();

    // A hit in another folder opens there; the arrow leads back to the hits.
    fake.deliver("Archive", `From: Lena Hoffmann <lena@partner.test>\nTo: anna@${host}\nSubject: Werkstattbericht\nDate: ${new Date().toUTCString()}\nMessage-ID: <report-1@fake.test>\n\nMit Bildern.\n`);
    await page.getByLabel("In allen Ordnern suchen").check();
    const search = page.locator(".mail-search").getByRole("searchbox");
    await search.fill("Werkstattbericht");
    await search.press("Enter");
    await list.locator(".mail-row", { hasText: "Werkstattbericht" }).locator("a").click({ timeout: 30_000 });
    await expect(page.locator("#mail-reader-subject")).toHaveText("Werkstattbericht");
    await back.click();
    await expect(search).toHaveValue("Werkstattbericht");
    await expect(list.locator(".mail-row", { hasText: "Werkstattbericht" })).toBeVisible();
    await expect(list.locator(".mail-row")).toHaveCount(1);

    // The account's heading in the menu collapses it with a tap (#1911).
    await page.locator(".mobile-tab-bar").getByRole("button", { name: /Navigation öffnen|Menü/ }).click();
    await page.getByRole("tab", { name: "Mail" }).click();
    const sidebar = page.locator(".mail-sidebar");
    const heading = sidebar.locator(".ui-section-header-label");
    await expect(sidebar.getByRole("button", { name: "Gesendet", exact: true })).toBeVisible();
    expect((await heading.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await heading.tap();
    await expect(heading).toHaveAttribute("aria-expanded", "false");
    await expect(sidebar.getByRole("button", { name: "Gesendet", exact: true })).toHaveCount(0);
    await expect(sidebar.getByRole("button", { name: /^Posteingang/ })).toBeVisible();
  } finally {
    await fake.close();
    mailClientOff();
  }
});

// #1985: a click or tap on an attachment. Pictures and PDFs open in the
// viewers from their bytes in the browser, everything else is saved.
test("mail: an attachment's name opens pictures and PDFs in the viewer, saves everything else, uploads nothing", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(180_000);
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const phone = info.project.name === "mobile";
  const host = phone ? "mail-files-phone.flowplan.test" : "mail-files.flowplan.test";
  const { samplePdf } = await import("../helpers/pdf");
  const pdf = samplePdf(["Plan"]).toString("base64");
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>window.__ran = true</script></svg>').toString("base64");
  const part = (type: string, name: string, data: string) =>
    `--files\nContent-Type: ${type}; name="${name}"\nContent-Disposition: attachment; filename="${name}"\nContent-Transfer-Encoding: base64\n\n${data}\n`;
  const fake = await startFake(host);
  fake.deliver(
    "INBOX",
    `From: Lena Hoffmann <lena@partner.test>\nTo: anna@${host}\nSubject: Unterlagen\nDate: ${new Date().toUTCString()}\nMessage-ID: <files-1@fake.test>\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary="files"\n\n--files\nContent-Type: text/plain; charset=utf-8\n\nAnbei.\n${part("image/png", "foto.png", png)}${part("application/octet-stream", "raum.pdf", pdf)}${part("image/svg+xml", "logo.svg", svg)}--files--\n`,
  );
  try {
    await signedInPerson(page);
    await setUpMail(page, host, fake.caPem);
    await page.locator(".mail-list .mail-row", { hasText: "Unterlagen" }).locator("a").click({ timeout: 60_000 });
    const files = page.getByRole("region", { name: "Anhänge" });
    const picture = files.getByRole("button", { name: "foto.png öffnen" });
    await expect(picture).toBeVisible({ timeout: 30_000 });
    if (phone) expect((await picture.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const uploads: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.startsWith("/api/files")) uploads.push(request.url());
    });

    // The picture, by click and by keyboard; Escape closes only the viewer.
    await picture.click();
    const image = page.getByRole("dialog", { name: "foto.png" });
    await expect(image.locator("img")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(image).toHaveCount(0);
    await expect(page.locator("#mail-reader-subject")).toHaveText("Unterlagen");
    await expect(picture).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(image).toBeVisible();
    await image.getByRole("button", { name: "Schließen" }).click();
    await expect(image).toHaveCount(0);

    // The PDF, sent without a type of its own; Back closes it as well.
    await files.getByRole("button", { name: "raum.pdf öffnen" }).click();
    const viewer = page.getByRole("dialog", { name: "raum.pdf" });
    // Its page (the bar has no room for the counter on a phone).
    await expect(viewer.locator(".pdf-page-wrap")).toHaveCount(1, { timeout: 30_000 });
    await expect.poll(() => viewer.locator("canvas.pdf-page").evaluate((c: HTMLCanvasElement) => c.width), { timeout: 15_000 }).toBeGreaterThan(300);
    await expect(viewer.getByRole("button", { name: "Anmerken" })).toHaveCount(0);
    await page.goBack();
    await expect(viewer).toHaveCount(0);
    await expect(page.locator("#mail-reader-subject")).toHaveText("Unterlagen");

    // SVG can carry scripts: saved, never opened. The button beside stays.
    const saved = page.waitForEvent("download");
    await files.getByRole("button", { name: "logo.svg", exact: true }).click();
    expect((await saved).suggestedFilename()).toBe("logo.svg");
    await expect(page.locator(".pdf-viewer, .expand-viewer")).toHaveCount(0);
    expect(await page.evaluate(() => "__ran" in window)).toBe(false);
    const again = page.waitForEvent("download");
    await files.getByRole("button", { name: "raum.pdf herunterladen" }).click();
    expect((await again).suggestedFilename()).toBe("raum.pdf");
    expect(uploads).toEqual([]);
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
    for (const name of ["Öffnen", "Antworten", "Als gelesen markieren", "Verschieben nach …", "Archivieren", "In Flowplan übernehmen", "Mehr"])
      await expect(menu.getByRole("menuitem", { name, exact: true })).toBeVisible();
    // The key stands on its own at the right, not in the name.
    await expect(menu.getByRole("menuitem").last()).toHaveAccessibleName("In den Papierkorb");
    await expect(menu.getByRole("menuitem").last().locator("kbd")).toHaveText("#");
    const second = (name: string) => page.getByRole("menu", { name, exact: true }).getByRole("menuitem");
    await menu.getByRole("menuitem", { name: "In Flowplan übernehmen" }).click();
    await expect(second("In Flowplan übernehmen")).toHaveText(["Als Aufgabe …", "Als Seite …", "Als Eintrag …", "In Seite einfügen …"]);
    // Pointing at the other one is enough.
    await menu.getByRole("menuitem", { name: "Mehr", exact: true }).hover();
    await expect(second("Mehr")).toHaveText([/^Allen antworten/, /^Weiterleiten/, /^Markieren/, "Als .eml herunterladen"]);
    await expect(second("In Flowplan übernehmen")).toHaveCount(0);
    expect(await page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("");

    // Read, then unread again – on the server, without opening the mail.
    await menu.getByRole("menuitem", { name: "Als gelesen markieren" }).click();
    await expect(menu).toBeHidden();
    await expect.poll(retroFlags).toContain("\\Seen");
    await expect(row).not.toHaveAttribute("data-unread");
    await row.locator("a").click({ button: "right" });
    await menu.getByRole("menuitem", { name: "Als ungelesen markieren" }).click();
    await expect.poll(retroFlags).not.toContain("\\Seen");
    await expect(row).toHaveAttribute("data-unread", "");
    await expect(page.locator("#mail-reader-subject")).toHaveCount(0);

    // From the keyboard: Shift+F10 on the focused row, Escape back to it.
    await row.locator("a").focus();
    await page.keyboard.press("Shift+F10");
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Öffnen" })).toBeFocused();
    // Into the second level and out again; Escape there closes it alone.
    const more = menu.getByRole("menuitem", { name: "Mehr", exact: true });
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowUp");
    await expect(more).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(second("Mehr").first()).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(second("Mehr").last()).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(more).toBeFocused();
    await expect(second("Mehr")).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(second("Mehr").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(more).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(row.locator("a")).toBeFocused();
    // Escape closed only the menu: nothing was opened.
    await expect(page.locator("#mail-reader-subject")).toHaveCount(0);

    // "Öffnen" opens the mail in the reader.
    await row.locator("a").click({ button: "right" });
    await menu.getByRole("menuitem", { name: "Öffnen" }).click();
    await expect(page.locator("#mail-reader-subject")).toHaveText("Retro am Donnerstag");
    await expect.poll(retroFlags).toContain("\\Seen");

    // The reader's "⋯" is the same menu without the bar's buttons. Unread
    // leaves the mail open, as the key does.
    const bar = page.getByRole("toolbar", { name: "Aktionen für diese Mail" });
    await expect(bar.getByRole("button", { name: "In den Papierkorb", exact: true })).toHaveAttribute("title", "In den Papierkorb (#)");
    const dots = bar.getByRole("button", { name: "Weitere Aktionen" });
    await dots.click();
    await expect(menu.getByRole("menuitem", { name: "Verschieben nach …" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: /Antworten|Papierkorb/ })).toHaveCount(0);
    await dots.click();
    await expect(menu).toHaveCount(0);
    await dots.click();
    await menu.getByRole("menuitem", { name: "Als ungelesen markieren" }).click();
    await expect.poll(retroFlags).not.toContain("\\Seen");
    await expect(row).toHaveAttribute("data-unread", "");
    await expect(page.locator("#mail-reader-subject")).toHaveText("Retro am Donnerstag");
    await expect(dots).toBeFocused();
    await dots.click();
    await menu.getByRole("menuitem", { name: "Als gelesen markieren" }).click();
    await expect.poll(retroFlags).toContain("\\Seen");
    await page.keyboard.press("u");
    await expect.poll(retroFlags).not.toContain("\\Seen");
    await expect(page.locator("#mail-reader-subject")).toHaveText("Retro am Donnerstag");
  } finally {
    await fake.close();
    mailClientOff();
  }
});

test("mail: a conversation in one row – older mails folded, quotes behind …, one mail archived alone; signature and text snippet in a reply", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "The conversation view is the same on phones, below the list's screen.");
  test.setTimeout(240_000);
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const host = "mail-thread.flowplan.test";
  const fake = await startFake(host);
  // A third mail of the offer: an answer quoting Anna's reply.
  fake.deliver(
    "INBOX",
    `From: Lena Hoffmann <lena@partner.test>\nTo: anna@${host}\nSubject: Re: Angebot Website-Relaunch\nDate: ${new Date(Date.now() - 60 * 60_000).toUTCString()}\nMessage-ID: <offer-3@fake.test>\nIn-Reply-To: <sent-1@fake.test>\nReferences: <offer-1@fake.test> <sent-1@fake.test>\nMIME-Version: 1.0\nContent-Type: text/plain; charset=utf-8\n\nDienstag um 10 Uhr passt.\n\nAm Montag schrieb Anna:\n> Danke, ich schaue es mir an.\n`,
  );
  try {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await signedInPerson(page);
    await setUpMail(page, host, fake.caPem);
    const list = page.locator(".mail-list");
    await expect(list.locator(".mail-row")).toHaveCount(3, { timeout: 60_000 });
    const offer = list.locator(".mail-row", { hasText: "Angebot Website-Relaunch" });
    await expect(offer.locator(".mail-row-count")).toHaveText("3");

    // The conversation: the first mail (read) folded to one line, the
    // unread ones open, the quote of the newest behind "…".
    await offer.locator("a").click();
    const thread = page.locator(".mail-thread");
    await expect(thread.locator("#mail-reader-subject")).toHaveText("Angebot Website-Relaunch");
    await expect(thread.getByText("3 Mails")).toBeVisible();
    const folded = thread.locator(".mail-thread-line");
    await expect(folded).toHaveCount(1);
    await expect(folded).toContainText("Lena Hoffmann");
    const newest = thread.locator(".mail-thread-item-open").last();
    // Folded or open, the senders stand below each other.
    const senders = await thread.locator(".mail-thread-from, .mail-thread-sender").evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().x)));
    expect(new Set(senders).size).toBe(1);
    await expect(newest.locator(".mail-text")).toContainText("Dienstag um 10 Uhr passt.", { timeout: 30_000 });
    await expect(newest.locator(".mail-text")).not.toContainText("ich schaue es mir an");
    await newest.getByRole("button", { name: "Zitierten Text zeigen" }).click();
    await expect(newest.locator(".mail-text")).toContainText("> Danke, ich schaue es mir an.");
    // An iPad upright with the sidebar: every action stays inside the reader.
    await page.setViewportSize({ width: 834, height: 1194 });
    const pastTheEdge = () =>
      newest.getByRole("toolbar", { name: "Aktionen für diese Mail" }).evaluate((bar) => {
        const edge = bar.closest(".mail-thread-item")!.getBoundingClientRect().right;
        return [...bar.querySelectorAll("button")].filter((b) => b.getBoundingClientRect().right > edge).map((b) => b.getAttribute("aria-label"));
      });
    await expect.poll(pastTheEdge).toEqual([]);
    // The list makes room there (#1986): the conversation has the whole width beside the sidebar.
    const pane = page.getByRole("region", { name: "Posteingang" });
    const back = thread.getByRole("button", { name: "Zurück zur Liste" });
    await expect(pane).toBeHidden();
    await expect(back).toBeVisible();
    expect((await thread.boundingBox())!.width).toBeGreaterThan(450);
    // The invitation's button stays inside its card.
    const card = await page.locator(".mail-invite").first().boundingBox();
    const add = await page.locator(".mail-invite > button").first().boundingBox();
    expect(add!.x + add!.width).toBeLessThanOrEqual(card!.x + card!.width);
    await page.setViewportSize({ width: 1440, height: 1000 });
    // With room for both, both are there and nothing leads back.
    await expect(pane).toBeVisible();
    await expect(back).toBeHidden();

    // Opening the folded one; archiving it leaves the other two.
    await folded.click();
    const first = thread.locator(".mail-thread-item-open", { hasText: "anbei unser Angebot" });
    await expect(first).toBeVisible({ timeout: 30_000 });
    await first.getByRole("button", { name: "Archivieren", exact: true }).click();
    await expect.poll(() => fake.mailboxes.get("Archive")!.messages.length).toBe(1);
    await expect(offer.locator(".mail-row-count")).toHaveText("2");
    await expect(thread.getByText("2 Mails")).toBeVisible();

    // A signature below the quote, a text snippet with "/".
    await page.getByRole("tab", { name: "Mail" }).click();
    const sidebar = page.getByRole("navigation", { name: "Mail" });
    await sidebar.getByRole("button", { name: `Aktionen für anna@${host}` }).click();
    await page.getByRole("menuitem", { name: "Konto bearbeiten" }).click();
    const edit = page.getByRole("dialog", { name: "Konto bearbeiten" });
    await edit.getByLabel("Signatur", { exact: true }).fill("Anna Mail\nBeispiel GmbH");
    await edit.getByLabel("Bei Antworten").selectOption("below");
    await edit.getByRole("button", { name: "Verbindung testen und speichern" }).click();
    await expect(edit).toBeHidden({ timeout: 60_000 });
    await page.getByRole("region", { name: "Posteingang" }).getByRole("button", { name: "Mail-Einstellungen" }).click();
    const settings = page.getByRole("dialog", { name: "Mail-Einstellungen" });
    await settings.getByRole("button", { name: "Textbaustein hinzufügen" }).click();
    await settings.getByLabel("Name (nach „/“ im Text)").fill("gruss");
    await settings.getByLabel("Text", { exact: true }).fill("Viele Grüße aus dem Büro");
    await settings.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(settings.getByText("/gruss")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(settings).toBeHidden();

    await newest.getByRole("button", { name: "Antworten", exact: true }).click();
    const compose = page.getByTestId("mail-compose");
    const body = compose.getByLabel("Text der Mail");
    await expect(body).toHaveValue(/> Dienstag um 10 Uhr passt\.\n[\s\S]*\n-- \nAnna Mail\nBeispiel GmbH\n$/);
    await body.press("Control+Home");
    await body.pressSequentially("Bis Dienstag. /gr");
    await expect(compose.getByRole("option", { name: /gruss/ })).toBeVisible();
    await body.press("Enter");
    await expect(body).toHaveValue(/^Bis Dienstag\. Viele Grüße aus dem Büro/);
    await body.press("Control+Enter");
    await expect.poll(() => fake.sent.length, { timeout: 30_000 }).toBe(1);
    const sent = fake.sent[0].data;
    expect(sent.indexOf("Viele Gr")).toBeGreaterThan(-1);
    expect(sent.indexOf("Beispiel GmbH")).toBeGreaterThan(sent.indexOf("Dienstag um 10 Uhr passt"));

    // Taking turns on an iPad upright (#1986): back to the list, and a row opens again.
    await page.setViewportSize({ width: 834, height: 1194 });
    await back.click();
    await expect(pane).toBeVisible();
    await expect(page.locator(".mail-reader-pane")).toBeHidden();
    await offer.locator("a").click();
    await expect(thread).toBeVisible();
    await expect(pane).toBeHidden();
    expect(errors, errors.join("\n")).toEqual([]);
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
    const until = page.getByRole("dialog", { name: "Zurückstellen bis …" });
    await expect(until).toBeVisible();
    // The button is as tall as the field beside it.
    const row = await until.locator(".mail-time-custom :is(input, button)").evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().height)));
    expect(Math.abs(row[0] - row[1])).toBeLessThanOrEqual(1);
    await until.getByRole("button", { name: /^Morgen früh/ }).click();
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
    // Escape asks about the rule put together here; untouched, it leads back to the rules.
    await page.keyboard.press("Escape");
    await page.getByRole("alertdialog", { name: /^Verwerfen\?/ }).getByRole("button", { name: "Weiter bearbeiten" }).click();
    await expect(editor.getByLabel("Label (optional)")).toHaveValue("Werbung");
    await editor.getByRole("button", { name: "Regel speichern" }).click();
    await expect(rules).toContainText("newsletter.test");
    await rules.getByRole("button", { name: "Bearbeiten" }).click();
    await expect(page.getByLabel("Verschieben nach").locator("option:checked")).toHaveText("Archiv");
    await page.keyboard.press("Escape");
    await expect(rules).toContainText("newsletter.test");
    // Deleted at once and offered back.
    await rules.getByRole("button", { name: "Regel löschen" }).click();
    await expect(rules).not.toContainText("newsletter.test");
    await page.locator(".toast", { hasText: "Regel „Regel 1“ gelöscht." }).locator("button", { hasText: "Rückgängig" }).click();
    await expect(rules).toContainText("newsletter.test");
    // On the mails already there it cannot be taken back: asked, with what it does.
    await rules.getByRole("button", { name: "Auf vorhandene Mails anwenden" }).click();
    const apply = page.getByRole("alertdialog", { name: /auf alle passenden Mails im Posteingang anwenden\?/ });
    await expect(apply).toContainText("newsletter.test");
    await apply.getByRole("button", { name: "Anwenden" }).click();
    await expect(rules.getByText("Die Regel hat 2 Mails bearbeitet.")).toBeVisible({ timeout: 30_000 });
    const archived = () => fake.mailboxes.get("Archive")!.messages.filter((m) => m.raw.toString().includes("newsletter.test"));
    expect(archived()).toHaveLength(2);
    for (const m of archived()) expect(m.flags).toEqual(expect.arrayContaining(["\\Seen", "Werbung"]));
    await page.keyboard.press("Escape");
    await expect(list.locator(".mail-row", { hasText: "Tipps für den Jahreswechsel" })).toHaveCount(0);
    fake.deliver("INBOX", `From: Flowplan Newsletter <news@newsletter.test>\nTo: anna@${host}\nSubject: Noch ein Newsletter\nDate: ${new Date().toUTCString()}\nMessage-ID: <news-3@fake.test>\n\nMehr Tipps.\n`);
    await expect.poll(() => archived().length, { timeout: 60_000 }).toBe(3);

    // Search in all folders finds the archived newsletter from the inbox: ticking
    // the box searches again for what is shown.
    await page.getByRole("searchbox", { name: /suchen/ }).fill("Jahreswechsel");
    await page.getByRole("searchbox", { name: /suchen/ }).press("Enter");
    await expect(page.getByText("0 Treffer")).toBeVisible({ timeout: 30_000 });
    await page.getByLabel("In allen Ordnern suchen").check();
    await expect(page.getByText("1 Treffer")).toBeVisible({ timeout: 30_000 });
    await expect(list.locator(".mail-row", { hasText: "Tipps für den Jahreswechsel" })).toBeVisible();
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await fake.close();
    mailClientOff();
  }
});

test("mail: what could not be stored or sent is offered again; an open mail is never replaced unsaved", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "The same editor on phones.");
  test.setTimeout(240_000);
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const host = "mail-unsaved.flowplan.test";
  const fake = await startFake(host);
  try {
    await signedInPerson(page);
    await setUpMail(page, host, fake.caPem);
    await expect(page.locator(".mail-list .mail-row")).toHaveCount(3, { timeout: 60_000 });
    const compose = page.getByTestId("mail-compose");
    const text = compose.getByLabel("Text der Mail");
    const write = async (body: string) => {
      await page.locator(".mail-list-head").getByRole("button", { name: "Verfassen" }).click();
      await compose.getByLabel("An", { exact: true }).fill("jonas@team.test");
      await text.fill(body);
    };
    const stored = (body: string) => fake.mailboxes.get("Drafts")!.messages.some((m) => !m.flags.includes("\\Deleted") && m.raw.toString().includes(body));
    const again = page.getByRole("button", { name: "Entwurf öffnen" });

    // The server takes no draft: the closed mail is offered again, also on another page.
    fake.refuseAppend = true;
    await write("Erster Text");
    await text.press("Escape");
    await expect(compose).toBeHidden();
    await expect(page.getByText("Entwurf konnte nicht gespeichert werden.")).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => (location.hash = "home"));
    await expect(page.locator(".mail-list")).toHaveCount(0);
    await again.click();
    await expect(text).toHaveValue("Erster Text", { timeout: 20_000 });
    fake.refuseAppend = false;
    // Closed without another change: it is stored now.
    await text.press("Escape");
    await expect.poll(() => stored("Erster Text"), { timeout: 20_000 }).toBe(true);

    // Closed while an autosave is on its way that then fails: it is stored after all.
    const appends = () => fake.log.filter((line) => / APPEND /.test(line)).length;
    const before = appends();
    let refuse = () => {};
    fake.refuseAppend = new Promise<void>((done) => (refuse = done));
    await write("Noch ein Text");
    await expect.poll(appends, { timeout: 20_000 }).toBeGreaterThan(before);
    await text.press("Escape");
    await expect(compose).toBeHidden();
    fake.refuseAppend = false;
    refuse();
    await expect.poll(() => stored("Noch ein Text"), { timeout: 20_000 }).toBe(true);

    // Sending taken back while a copy of it still goes up: the next one replaces that.
    let arrive = () => {};
    const sending = appends();
    fake.hold = (command) => (/^APPEND /.test(command) ? new Promise<void>((done) => (arrive = done)) : undefined);
    await write("Halber Text");
    await expect.poll(appends, { timeout: 20_000 }).toBeGreaterThan(sending);
    await text.press("Control+Enter");
    await page.getByRole("button", { name: "Rückgängig" }).click();
    await expect(text).toHaveValue("Halber Text");
    await text.fill("Halber Text und der Rest");
    fake.hold = null;
    arrive();
    await text.press("Escape");
    await expect.poll(() => stored("Halber Text und der Rest"), { timeout: 20_000 }).toBe(true);
    const halves = () => fake.mailboxes.get("Drafts")!.messages.filter((m) => !m.flags.includes("\\Deleted") && m.raw.toString().includes("Halber Text"));
    await expect.poll(() => halves().length, { timeout: 20_000 }).toBe(1);

    // Sending taken back while the next mail is open: that one is stored first.
    await write("Zweiter Text");
    await text.press("Control+Enter");
    await write("Dritter Text");
    await page.getByRole("button", { name: "Rückgängig" }).click();
    await expect(text).toHaveValue("Zweiter Text");
    await expect.poll(() => stored("Dritter Text"), { timeout: 20_000 }).toBe(true);

    // A mail that fails to send does not take the place of the open one.
    (fake as { password: string }).password = "geändert";
    await text.press("Control+Enter");
    await write("Vierter Text");
    await expect(again).toBeVisible({ timeout: 30_000 });
    await expect(text).toHaveValue("Vierter Text");
    await again.click();
    await expect(text).toHaveValue("Zweiter Text");
    await expect.poll(() => stored("Vierter Text"), { timeout: 20_000 }).toBe(true);
    expect(fake.sent).toHaveLength(0);
  } finally {
    await fake.close();
    mailClientOff();
  }
});

test("mail: a saved draft opens in the editor again, is saved over and sent (#1409)", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "The editor on phones has its own test above.");
  test.setTimeout(240_000);
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const host = "mail-draft.flowplan.test";
  const fake = await startFake(host);
  try {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await signedInPerson(page);
    await setUpMail(page, host, fake.caPem);
    const list = page.locator(".mail-list");
    await expect(list.locator(".mail-row")).toHaveCount(3, { timeout: 60_000 });
    const drafts = () => fake.mailboxes.get("Drafts")!.messages.filter((m) => !m.flags.includes("\\Deleted"));

    // Written with To, Bcc, subject, text and an attachment, then kept as a draft.
    await page.locator(".mail-list-head").getByRole("button", { name: "Verfassen" }).click();
    const compose = page.getByTestId("mail-compose");
    await compose.getByLabel("An", { exact: true }).fill("Jonas Weber <jonas@team.test>");
    await compose.getByRole("button", { name: "Cc und Bcc" }).click();
    await compose.getByLabel("Bcc", { exact: true }).fill("chef@team.test");
    await compose.getByLabel("Betreff", { exact: true }).fill("Budget 2027");
    await compose.getByLabel("Text der Mail").fill("Hallo Jonas,\n\nhier der erste Teil.");
    await compose.getByTestId("mail-compose-files").setInputFiles({ name: "budget.csv", mimeType: "text/csv", buffer: Buffer.from("Posten;Betrag\nMiete;1200\n") });
    await expect(compose.getByRole("list", { name: "Anhänge" })).toContainText("budget.csv");
    await compose.getByRole("button", { name: "Schließen (Entwurf behalten)" }).click();
    await expect(compose).toBeHidden();
    await expect.poll(() => drafts().length, { timeout: 20_000 }).toBe(1);
    expect(drafts()[0].flags).toContain("\\Draft");

    // In "Entwürfe": opened from its address, the reader offers "Bearbeiten",
    // and Enter opens the editor with everything as it was written.
    const href = (await list.locator(".mail-row a").first().getAttribute("href")) ?? "";
    const account = /^#mail\/all\/INBOX\/(.+)-\d+$/.exec(href)?.[1] ?? /^#mail\/([^/]+)\//.exec(href)?.[1];
    expect(account, href).toBeTruthy();
    const folderHash = `mail/${account}/Drafts`;
    await page.evaluate((hash) => (location.hash = hash), folderHash);
    await expect(list.locator(".mail-row", { hasText: "Budget 2027" })).toBeVisible({ timeout: 30_000 });
    const firstUid = drafts()[0].uid;
    await page.evaluate((hash) => (location.hash = hash), `${folderHash}/${firstUid}`);
    await expect(page.locator("#mail-reader-subject")).toHaveText("Budget 2027");
    const edit = page.getByRole("button", { name: /^Bearbeiten/ });
    await expect(edit).toBeEnabled();
    // On a phone it starts where the subject does, and "Weitere Aktionen"
    // stays at the end of the bar, whatever does not fit before it.
    const wide = page.viewportSize()!;
    await page.setViewportSize({ width: 375, height: 812 });
    await expect.poll(async () => Math.round((await edit.boundingBox())!.x - (await page.locator("#mail-reader-subject").boundingBox())!.x)).toBe(0);
    const dots = (await page.getByRole("toolbar", { name: "Aktionen für diese Mail" }).getByRole("button", { name: "Weitere Aktionen" }).boundingBox())!;
    expect(dots.x + dots.width).toBeLessThanOrEqual(375);
    await page.setViewportSize(wide);
    await expect(edit).toBeEnabled();
    await page.locator("#mail-reader-subject").focus();
    await page.keyboard.press("Enter");
    await expect(compose).toBeVisible();
    await expect(compose.getByLabel("An", { exact: true })).toHaveValue("Jonas Weber <jonas@team.test>");
    await expect(compose.getByLabel("Bcc", { exact: true })).toHaveValue("chef@team.test");
    await expect(compose.getByLabel("Betreff", { exact: true })).toHaveValue("Budget 2027");
    await expect(compose.getByLabel("Text der Mail")).toHaveValue("Hallo Jonas,\n\nhier der erste Teil.");
    await expect(compose.getByRole("list", { name: "Anhänge" })).toContainText("budget.csv");
    // The reader made way for it.
    await expect(page.locator("#mail-reader-subject")).toHaveCount(0);

    // Closed unchanged: the same draft stays. A click on its row opens the editor directly.
    await compose.getByLabel("Text der Mail").press("Escape");
    await expect(compose).toBeHidden();
    expect(drafts().map((m) => m.uid)).toEqual([firstUid]);
    await list.locator(".mail-row", { hasText: "Budget 2027" }).locator("a").click();
    await expect(compose).toBeVisible();
    await expect(page.locator("#mail-reader-subject")).toHaveCount(0);

    // Discarded: gone from the folder, and "Rückgängig" opens it again with everything in it.
    await compose.getByRole("button", { name: "Entwurf verwerfen" }).click();
    await expect(compose).toBeHidden();
    await expect.poll(() => drafts().length, { timeout: 20_000 }).toBe(0);
    await page.locator(".toast", { hasText: "Entwurf verworfen." }).getByRole("button", { name: "Rückgängig" }).click();
    await expect(compose.getByLabel("Text der Mail")).toHaveValue("Hallo Jonas,\n\nhier der erste Teil.");
    await expect(compose.getByLabel("Bcc", { exact: true })).toHaveValue("chef@team.test");
    await expect(compose.getByRole("list", { name: "Anhänge" })).toContainText("budget.csv");

    // Continued: the saved copy replaces the old one (only one draft left).
    await compose.getByLabel("Text der Mail").press("Control+End");
    await compose.getByLabel("Text der Mail").pressSequentially(" Und der zweite.");
    await expect(compose.getByText("Entwurf gespeichert")).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => drafts().map((m) => m.uid), { timeout: 20_000 }).not.toContain(firstUid);
    expect(drafts()).toHaveLength(1);
    expect(drafts()[0].raw.toString()).toContain("Und der zweite.");

    // Sent: to everyone (Bcc in the envelope, not in the headers), with the
    // attachment; the draft is gone from the server and the list.
    await compose.getByLabel("Text der Mail").press("Control+Enter");
    await expect(compose).toBeHidden();
    await expect.poll(() => fake.sent.length, { timeout: 30_000 }).toBe(1);
    expect(fake.sent[0].to.sort()).toEqual(["chef@team.test", "jonas@team.test"]);
    expect(fake.sent[0].data).toContain("Und der zweite.");
    expect(fake.sent[0].data).toContain("budget.csv");
    expect(fake.sent[0].data).not.toMatch(/^Bcc:/m);
    await expect.poll(() => drafts().length, { timeout: 20_000 }).toBe(0);
    await expect(list.locator(".mail-row", { hasText: "Budget 2027" })).toHaveCount(0);

    // Two reply drafts to the same mail are one conversation: each still
    // offers "Bearbeiten", and it opens that draft in the editor.
    const saved = [1, 2].map((n) =>
      fake.deliver(
        "Drafts",
        `From: anna@${host}\nTo: Jonas Weber <jonas@team.test>\nSubject: Re: Plan\nDate: ${new Date(Date.now() - (3 - n) * 60_000).toUTCString()}\nMessage-ID: <draft-${n}@fake.test>\nIn-Reply-To: <plan@team.test>\nMIME-Version: 1.0\nContent-Type: text/plain; charset=utf-8\n\nEntwurf Nummer ${n}\n`,
        ["\\Draft", "\\Seen"],
      ),
    );
    await page.locator(".mail-list-head").getByRole("button", { name: "Aktualisieren" }).click();
    await expect(list.locator(".mail-row", { hasText: "Re: Plan" })).toHaveCount(1, { timeout: 30_000 });
    await page.evaluate((hash) => (location.hash = hash), `${folderHash}/${saved[0].uid}`);
    const thread = page.locator(".mail-thread");
    await expect(thread.getByRole("list", { name: "Mails der Unterhaltung" }).getByRole("listitem")).toHaveCount(2);
    const first = thread.locator(".mail-thread-item-open", { hasText: "Entwurf Nummer 1" });
    await expect(first.getByRole("button", { name: /^Bearbeiten/ })).toBeEnabled();
    await first.getByRole("button", { name: /^Bearbeiten/ }).click();
    await expect(compose).toBeVisible();
    await expect(compose.getByLabel("Text der Mail")).toHaveValue("Entwurf Nummer 1");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await fake.close();
    mailClientOff();
  }
});

test("mail: an alias as the sender – always visible, chosen when writing, answered from", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "The account menu is in the desktop's sidebar here.");
  test.setTimeout(240_000);
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const host = "mail-alias.flowplan.test";
  const fake = await startFake(host);
  try {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await signedInPerson(page);
    await setUpMail(page, host, fake.caPem);
    const list = page.locator(".mail-list");
    await expect(list.locator(".mail-row")).toHaveCount(3, { timeout: 60_000 });
    // One address: "Von" shows it as text.
    await page.locator(".mail-list-head").getByRole("button", { name: "Verfassen" }).click();
    const compose = page.getByTestId("mail-compose");
    await expect(compose.locator(".mail-compose-from")).toContainText(`anna@${host}`);
    await compose.getByRole("button", { name: "Schließen (Entwurf behalten)" }).click();
    await expect(compose).toBeHidden();

    // The alias, added to the account (tested and saved in the vault).
    await page.getByRole("tab", { name: "Mail" }).click();
    await page.getByRole("navigation", { name: "Mail" }).getByRole("button", { name: `Aktionen für anna@${host}` }).click();
    await page.getByRole("menuitem", { name: "Konto bearbeiten" }).click();
    const dialog = page.getByRole("dialog", { name: "Konto bearbeiten" });
    const aliases = dialog.getByLabel("Weitere Absenderadressen (Aliase)");
    await aliases.fill("kein Alias");
    await dialog.getByRole("button", { name: "Verbindung testen und speichern" }).click();
    await expect(dialog.getByText("Das ist keine Mailadresse: kein, alias")).toBeVisible();
    await aliases.fill(`info@${host}`);
    await dialog.getByRole("button", { name: "Verbindung testen und speichern" }).click();
    await expect(dialog).toBeHidden({ timeout: 60_000 });

    // Chosen under "Von": it goes out from the alias, header and envelope.
    await page.locator(".mail-list-head").getByRole("button", { name: "Verfassen" }).click();
    const from = compose.getByLabel("Von", { exact: true });
    await expect(from.locator("option:checked")).toHaveText(`anna@${host}`);
    await from.selectOption({ label: `info@${host}` });
    await compose.getByLabel("An", { exact: true }).fill("jonas@team.test");
    await compose.getByLabel("Betreff", { exact: true }).fill("Vom Alias");
    await compose.getByLabel("Text der Mail").press("Control+Enter");
    await expect(compose).toBeHidden();
    await expect.poll(() => fake.sent.length, { timeout: 30_000 }).toBe(1);
    expect(fake.sent[0].from).toBe(`info@${host}`);
    expect(fake.sent[0].data).toMatch(new RegExp(`^From: .*<info@${host.replaceAll(".", "\\.")}>`, "m"));

    // A mail to the alias is answered from it, without writing to oneself.
    fake.deliver("INBOX", `From: Mia Klein <mia@team.test>\nTo: info@${host}, jonas@team.test\nSubject: Anfrage\nDate: ${new Date().toUTCString()}\nMessage-ID: <alias-1@fake.test>\n\nHabt ihr Zeit?\n`);
    await list.locator(".mail-row", { hasText: "Anfrage" }).locator("a").click({ timeout: 60_000 });
    await expect(page.locator("#mail-reader-subject")).toHaveText("Anfrage");
    await page.getByRole("button", { name: "Allen antworten" }).first().click();
    await expect(from.locator("option:checked")).toHaveText(`info@${host}`);
    await expect(compose.getByLabel("An", { exact: true })).toHaveValue("Mia Klein <mia@team.test>, jonas@team.test");
    expect(errors).toEqual([]);
  } finally {
    await fake.close();
    mailClientOff();
  }
});

test("mail: several rows chosen with Ctrl and Shift, by keyboard, moved to the trash and deleted there after a question (#1902)", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "Mouse with modifier keys.");
  test.setTimeout(180_000);
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const host = "mail-select.flowplan.test";
  const fake = await startFake(host);
  try {
    await signedInPerson(page);
    await setUpMail(page, host, fake.caPem);
    const list = page.locator(".mail-list");
    const rows = list.locator(".mail-row");
    await expect(rows).toHaveCount(3, { timeout: 60_000 });
    const links = rows.locator("> a");
    const bar = page.getByRole("toolbar", { name: "Ausgewählte Mails" });
    const count = (path: string) => fake.mailboxes.get(path)!.messages.length;
    await expect(bar).toHaveCount(0);

    // Ctrl/Cmd+click: chosen, not opened, and no new tab.
    const tabs = await page.locator(".frame-tab").count();
    await links.nth(0).click({ modifiers: ["ControlOrMeta"] });
    await expect(bar).toContainText("1 ausgewählt");
    await expect(rows.nth(0)).toHaveAttribute("data-chosen", "");
    await expect(links.nth(0)).toContainText(", ausgewählt");
    await expect(page.locator("#mail-reader-subject")).toHaveCount(0);
    await expect(page.locator(".frame-tab")).toHaveCount(tabs);
    // Shift+click: the range; Ctrl+click takes one out again.
    await links.nth(2).click({ modifiers: ["Shift"] });
    await expect(bar).toContainText("3 ausgewählt");
    await links.nth(1).click({ modifiers: ["ControlOrMeta"] });
    await expect(bar).toContainText("2 ausgewählt");
    expect(page.context().pages()).toHaveLength(1);
    // The bar is one Tab stop, the arrow keys move between its buttons.
    await expect(bar.locator("button[tabindex='0']")).toHaveCount(1);
    await bar.getByRole("button", { name: "Auswahl aufheben" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(bar.getByRole("button", { name: "In den Papierkorb" })).toBeFocused();
    // Typing in the search does not delete, Escape clears the choice.
    await page.getByRole("searchbox").focus();
    await page.keyboard.press("Delete");
    await expect(rows).toHaveCount(3);
    await links.nth(0).focus();
    await page.keyboard.press("Escape");
    await expect(bar).toHaveCount(0);

    // By keyboard: X and Shift+X. The conversation goes with both its mails.
    await links.nth(1).focus();
    await page.keyboard.press("x");
    await links.nth(2).focus();
    await page.keyboard.press("Shift+X");
    await expect(bar).toContainText("2 ausgewählt");
    await page.keyboard.press("Delete");
    await expect(rows).toHaveCount(1);
    await expect(bar).toHaveCount(0);
    await expect.poll(() => count("Trash")).toBe(3);
    await expect.poll(() => count("INBOX")).toBe(1);
    // "Rückgängig" brings all of them back, a second time they stay away.
    const undo = page.locator(".toast", { hasText: "In „Papierkorb“ verschoben." }).getByRole("button", { name: "Rückgängig" });
    await undo.click();
    await expect(rows).toHaveCount(3, { timeout: 30_000 });
    await expect.poll(() => count("Trash")).toBe(0);
    await expect.poll(() => count("INBOX")).toBe(4);
    await links.nth(1).click({ modifiers: ["ControlOrMeta"] });
    await links.nth(2).click({ modifiers: ["ControlOrMeta"] });
    await links.nth(2).focus();
    await page.keyboard.press("Delete");
    await expect(rows).toHaveCount(1);
    await expect.poll(() => count("Trash")).toBe(3);

    await page.locator(".toast", { hasText: "In „Papierkorb“ verschoben." }).getByRole("button", { name: "Rückgängig" }).last().click();
    await expect(rows).toHaveCount(3, { timeout: 30_000 });
    await expect.poll(() => count("INBOX")).toBe(4);

    // A focused row goes before the open mail: S marks it, Delete takes it.
    const subject = page.locator("#mail-reader-subject");
    await links.nth(0).click();
    await expect(subject).toHaveText("Retro am Donnerstag");
    await expect(subject).toBeFocused();
    const flags = rows.locator(".mail-row-flag");
    await expect(flags).toHaveCount(0);
    await links.nth(2).focus();
    await page.keyboard.press("s");
    await expect(rows.nth(2).locator(".mail-row-flag")).toHaveCount(1);
    await expect(flags).toHaveCount(1);
    await page.keyboard.press("s");
    await expect(flags).toHaveCount(0);
    await page.keyboard.press("Delete");
    await expect(rows).toHaveCount(2);
    await expect(subject).toHaveText("Retro am Donnerstag");
    await page.locator(".toast", { hasText: "In „Papierkorb“ verschoben." }).getByRole("button", { name: "Rückgängig" }).last().click();
    await expect(rows).toHaveCount(3, { timeout: 30_000 });
    await expect.poll(() => count("INBOX")).toBe(4);
    await page.keyboard.press("Escape");
    await expect(subject).toHaveCount(0);

    // The menu of a chosen row is the choice's: moving takes them all, and
    // so does E. The message above stays off the bar.
    await links.nth(1).click({ modifiers: ["ControlOrMeta"] });
    await links.nth(2).click({ modifiers: ["ControlOrMeta"] });
    const toast = page.locator(".toast").first();
    if (await toast.isVisible()) {
      const [a, b] = [await toast.boundingBox(), await bar.boundingBox()];
      if (a && b) expect(a.y + a.height <= b.y || a.x >= b.x + b.width || b.x >= a.x + a.width).toBe(true);
    }
    await links.nth(1).click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Antworten", exact: true })).toHaveCount(0);
    await page.getByRole("menuitem", { name: "Verschieben nach …" }).click();
    await page.getByRole("menuitem", { name: "Papierkorb", exact: true }).click();
    await expect(rows).toHaveCount(1);
    await expect(bar).toHaveCount(0);
    await expect.poll(() => count("Trash")).toBe(3);
    await page.locator(".toast", { hasText: "In „Papierkorb“ verschoben." }).getByRole("button", { name: "Rückgängig" }).last().click();
    await expect(rows).toHaveCount(3, { timeout: 30_000 });
    await expect.poll(() => count("INBOX")).toBe(4);
    const archived = count("Archive");
    await links.nth(1).click({ modifiers: ["ControlOrMeta"] });
    await links.nth(2).click({ modifiers: ["ControlOrMeta"] });
    await links.nth(2).focus();
    await page.keyboard.press("e");
    await expect(rows).toHaveCount(1);
    await expect.poll(() => count("Archive")).toBe(archived + 3);
    await page.locator(".toast", { hasText: "Archiv" }).getByRole("button", { name: "Rückgängig" }).last().click();
    await expect(rows).toHaveCount(3, { timeout: 30_000 });
    await expect.poll(() => count("INBOX")).toBe(4);
    await links.nth(1).click({ modifiers: ["ControlOrMeta"] });
    await links.nth(2).click({ modifiers: ["ControlOrMeta"] });
    await links.nth(2).focus();
    await page.keyboard.press("Delete");
    await expect(rows).toHaveCount(1);
    await expect.poll(() => count("Trash")).toBe(3);

    // Without a choice Delete takes the open mail.
    await links.nth(0).click();
    await expect(page.locator("#mail-reader-subject")).toHaveText("Retro am Donnerstag");
    await page.keyboard.press("Delete");
    await expect(rows).toHaveCount(0);
    await expect.poll(() => count("Trash")).toBe(4);

    // In the trash for good, and only after the question.
    await page.getByRole("tab", { name: "Mail" }).click();
    await page.locator(".mail-sidebar .ui-list-row").filter({ hasText: "Papierkorb" }).getByRole("button").click();
    await expect(rows).toHaveCount(3, { timeout: 30_000 });
    await links.nth(0).click({ modifiers: ["ControlOrMeta"] });
    await links.nth(1).click({ modifiers: ["ControlOrMeta"] });
    await bar.getByRole("button", { name: "Endgültig löschen" }).click();
    const question = page.getByRole("alertdialog").filter({ hasText: "endgültig löschen?" });
    await expect(question).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(question).toBeHidden();
    expect(count("Trash")).toBe(4);
    await bar.getByRole("button", { name: "Endgültig löschen" }).click();
    await question.getByRole("button", { name: "Endgültig löschen" }).click();
    await expect(rows).toHaveCount(1);
    await expect.poll(() => count("Trash")).toBeLessThan(4);

    // The row's own menu asks as well.
    const left = count("Trash");
    await links.nth(0).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Endgültig löschen" }).click();
    await expect(question).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(question).toBeHidden();
    await expect(rows).toHaveCount(1);
    expect(count("Trash")).toBe(left);
    await links.nth(0).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Endgültig löschen" }).click();
    await question.getByRole("button", { name: "Endgültig löschen" }).click();
    await expect(rows).toHaveCount(0);
    await expect.poll(() => count("Trash")).toBe(0);
  } finally {
    await fake.close();
    mailClientOff();
  }
});

test("mail on a phone: a long press selects, taps add, the bar moves and deletes, back ends the selection first (#1902)", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "mobile", "By touch; the desktop has its own test above.");
  test.setTimeout(180_000);
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const host = "mail-select-phone.flowplan.test";
  const fake = await startFake(host);
  try {
    await signedInPerson(page);
    await setUpMail(page, host, fake.caPem);
    await page.setViewportSize({ width: 320, height: 700 });
    const rows = page.locator(".mail-list .mail-row");
    const links = rows.locator("> a");
    await expect(rows).toHaveCount(3, { timeout: 60_000 });
    // The folder's name in full, the tools beside or below it (#2081).
    const folder = page.getByRole("heading", { name: "Posteingang" });
    expect(await folder.evaluate((h) => h.scrollWidth - h.clientWidth)).toBeLessThanOrEqual(0);
    await expect(page.locator(".mail-list-head").getByRole("button", { name: "Verfassen" })).toBeInViewport({ ratio: 1 });
    const bar = page.getByRole("toolbar", { name: "Ausgewählte Mails" });
    const count = (path: string) => fake.mailboxes.get(path)!.messages.length;
    const cdp = await page.context().newCDPSession(page);
    // A finger on a row, moved down by `dy`, lifted after more than a long press.
    const hold = async (index: number, dy = 0) => {
      const box = (await links.nth(index).boundingBox())!;
      const at = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
      for (let i = 1; dy && i <= 5; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...at, y: at.y + (dy * i) / 5 }] });
      await page.waitForTimeout(800);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await page.waitForTimeout(200);
    };

    // Scrolling is no long press.
    await hold(1, 60);
    await expect(bar).toHaveCount(0);

    // Held: selected, no menu, not opened. A tap adds a row, one more lets it go.
    await hold(0);
    await expect(bar).toContainText("1 ausgewählt");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(page.locator("#mail-reader-subject")).toHaveCount(0);
    await expect(links.nth(0)).toHaveAttribute("aria-checked", "true");
    await expect(rows.nth(0).locator(".mail-row-check svg")).toBeVisible();
    await links.nth(1).tap();
    await expect(bar).toContainText("2 ausgewählt");
    await links.nth(1).tap();
    await expect(bar).toContainText("1 ausgewählt");
    await expect(links.nth(1)).toHaveAttribute("aria-checked", "false");

    // The bar: large targets, nothing beyond the narrow screen, above the tab bar.
    const boxes = await bar.getByRole("button").evaluateAll((all) => all.map((el) => el.getBoundingClientRect()).map((b) => ({ width: b.width, height: b.height, right: b.right, bottom: b.bottom })));
    expect(boxes).toHaveLength(4);
    const tabs = (await page.locator(".mobile-tab-bar").boundingBox())!;
    for (const b of boxes) {
      expect(b.width).toBeGreaterThanOrEqual(44);
      expect(b.height).toBeGreaterThanOrEqual(44);
      expect(b.right).toBeLessThanOrEqual(320);
      expect(b.bottom).toBeLessThanOrEqual(tabs.y + 1);
    }
    // With a hardware keyboard: the arrow keys move between the buttons.
    await bar.getByRole("button", { name: "Auswahl aufheben" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(bar.getByRole("button", { name: "Verschieben" })).toBeFocused();

    // One row: "Mehr" has its whole menu. Back closes the sheet, then the
    // selection, and the list is still there.
    await bar.getByRole("button", { name: "Mehr" }).tap();
    const answer = page.getByRole("menuitem", { name: "Antworten", exact: true });
    await expect(answer).toBeVisible();
    // The second level takes the sheet's place; back leaves it first.
    await page.getByRole("menuitem", { name: "In Flowplan übernehmen …" }).tap();
    await expect(page.getByRole("menuitem", { name: "Als Aufgabe …" })).toBeVisible();
    await expect(answer).toHaveCount(0);
    await page.goBack();
    await expect(answer).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(bar).toContainText("1 ausgewählt");
    await page.goBack();
    await expect(bar).toHaveCount(0);
    await expect(rows).toHaveCount(3);

    // Several: read and unread for all, which ends the selection.
    await hold(0);
    await links.nth(1).tap();
    await links.nth(2).tap();
    await bar.getByRole("button", { name: "Mehr" }).tap();
    await page.getByRole("menuitem", { name: "Als gelesen markieren" }).tap();
    await expect(bar).toHaveCount(0);
    await expect(page.locator(".mail-row[data-unread]")).toHaveCount(0);

    // Moved into a folder chosen in the sheet.
    const archived = count("Archive");
    await hold(2);
    await bar.getByRole("button", { name: "Verschieben" }).tap();
    const folders = page.getByRole("menu", { name: "Verschieben nach …" });
    await expect(folders.getByRole("menuitem", { name: "Posteingang" })).toHaveCount(0);
    await folders.getByRole("menuitem", { name: "Archiv" }).tap();
    await expect(rows).toHaveCount(2);
    await expect(bar).toHaveCount(0);
    await expect.poll(() => count("Archive")).toBeGreaterThan(archived);

    // Into the trash without a question; there for good only after one.
    await hold(0);
    await links.nth(1).tap();
    await bar.getByRole("button", { name: "In den Papierkorb", exact: true }).tap();
    await expect(rows).toHaveCount(0);
    await expect.poll(() => count("INBOX")).toBe(0);
    const trashed = count("Trash");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".mobile-tab-bar").getByRole("button", { name: /Navigation öffnen|Menü/ }).tap();
    await page.getByRole("tab", { name: "Mail" }).tap();
    await page.locator(".mail-sidebar .ui-list-row").filter({ hasText: "Papierkorb" }).getByRole("button").tap();
    await expect(rows).toHaveCount(2, { timeout: 30_000 });
    await hold(0);
    // The undo offer from above may still be there: it stands above the bar.
    const undo = page.locator(".toast-undo");
    await expect
      .poll(async () => {
        const [toast, below] = [await undo.boundingBox({ timeout: 500 }).catch(() => null), await bar.boundingBox()];
        return !toast || toast.y + toast.height <= below!.y;
      })
      .toBe(true);
    await bar.getByRole("button", { name: "Endgültig löschen" }).tap();
    const question = page.getByRole("alertdialog").filter({ hasText: "endgültig löschen?" });
    await expect(question).toBeVisible();
    await question.getByRole("button", { name: "Abbrechen" }).tap();
    await expect(question).toBeHidden();
    expect(count("Trash")).toBe(trashed);
    await expect(bar).toContainText("1 ausgewählt");
    await bar.getByRole("button", { name: "Endgültig löschen" }).tap();
    await question.getByRole("button", { name: "Endgültig löschen" }).tap();
    await expect(rows).toHaveCount(1);
    await expect.poll(() => count("Trash")).toBeLessThan(trashed);
  } finally {
    await fake.close();
    mailClientOff();
  }
});

test("mail: website icons – off by default, the initials at once, the icon from the own server, nothing asked for spam (#1903)", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "The same list on phones.");
  test.setTimeout(180_000);
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const { diagramPng } = await import("../helpers/png");
  const host = "mail-icons.flowplan.test";
  const fake = await startFake(host);
  fake.deliver("Junk", `From: Winner <you@spam-domain.test>\nTo: anna@${host}\nSubject: Gewonnen\nDate: ${new Date().toUTCString().replace("GMT", "+0000")}\nMessage-ID: <spam-1@fake.test>\n\nHallo\n`, [], new Date());
  try {
    // Answered here: the specs' domains have no websites.
    const asked: string[] = [];
    await page.route("**/api/mail/icons", async (route) => {
      const { domains } = route.request().postDataJSON() as { domains: string[] };
      asked.push(...domains);
      const png = `data:image/png;base64,${diagramPng(64, 64).toString("base64")}`;
      await route.fulfill({ json: { icons: Object.fromEntries(domains.map((d) => [d, d === "partner.test" ? png : null])), pending: [] } });
    });
    await signedInPerson(page);
    await setUpMail(page, host, fake.caPem);
    const rows = page.locator(".mail-list .mail-row");
    await expect(rows).toHaveCount(3, { timeout: 60_000 });
    await expect(page.locator(".mail-row-avatar")).toHaveCount(0);
    expect(asked).toEqual([]);

    await page.getByRole("button", { name: "Mail-Einstellungen" }).first().click();
    const settings = page.getByRole("dialog", { name: "Mail-Einstellungen" });
    const stored = page.waitForResponse((r) => r.url().endsWith("/api/mail/vault") && r.request().method() === "PUT");
    // The tick shows at once, also while the vault is still being saved.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/mail/vault", async (route) => {
      if (route.request().method() === "PUT") await held;
      await route.fallback();
    });
    await settings.getByLabel("Website-Symbole neben den Mails zeigen").check();
    release();
    expect((await stored).status()).toBe(200);
    expect(((await stored).request().postDataJSON() as { icons?: boolean }).icons).toBe(true);
    await expect(settings.getByLabel("Website-Symbole neben den Mails zeigen")).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(settings).toBeHidden();

    await expect(rows.filter({ hasText: "Angebot Website-Relaunch" }).locator(".mail-row-avatar img")).toBeVisible();
    await expect(rows.filter({ hasText: "Retro am Donnerstag" }).locator(".mail-row-avatar")).toHaveText("JW");
    expect([...asked].sort()).toEqual(["newsletter.test", "partner.test", "team.test"]);

    await page.getByRole("tab", { name: "Mail" }).click();
    await page.locator(".mail-sidebar .ui-list-row").filter({ hasText: "Spam" }).getByRole("button").click();
    await expect(rows.filter({ hasText: "Gewonnen" }).locator(".mail-row-avatar")).toHaveText("W");
    expect(asked).not.toContain("spam-domain.test");

    // Switched off for the instance (#1995): no signs, nothing asked, and
    // the person's switch says why.
    instanceIcons(false);
    const before = asked.length;
    await page.reload();
    await page.getByLabel("Mail-Passphrase").fill(PASSPHRASE);
    await page.locator("form").getByRole("button", { name: "Entsperren", exact: true }).click();
    await expect(rows.first()).toBeVisible({ timeout: 60_000 });
    await expect(page.locator(".mail-row-avatar")).toHaveCount(0);
    await page.getByRole("button", { name: "Mail-Einstellungen" }).first().click();
    const own = settings.getByLabel("Website-Symbole neben den Mails zeigen");
    await expect(own).toBeDisabled();
    await expect(own).not.toBeChecked();
    await expect(own).toHaveAccessibleDescription(/^Nicht verfügbar: Die Administration hat Website-Symbole/);
    expect(asked).toHaveLength(before);
  } finally {
    instanceIcons(true);
    await fake.close();
    mailClientOff();
  }
});

test("mail: an account collapsed to its chosen folders, the open one always there, both kept after a reload (#1911)", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "The phone's test above taps the heading.");
  test.setTimeout(180_000);
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const host = "mail-collapse.flowplan.test";
  const fake = await startFake(host);
  // A folder of one's own with an unread mail.
  fake.mailboxes.set("Projekte", { path: "Projekte", specialUse: null, uidValidity: 3000, uidNext: 1, messages: [] });
  fake.deliver("Projekte", `From: Ben <ben@partner.test>\r\nTo: anna@${host}\r\nSubject: Projektplan\r\nMessage-ID: <projekt-1@fake.test>\r\nDate: Mon, 02 Nov 2026 10:00:00 +0000\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nHallo\r\n`);
  try {
    await signedInPerson(page);
    await setUpMail(page, host, fake.caPem);
    const rows = page.locator(".mail-list .mail-row");
    await expect(rows).toHaveCount(3, { timeout: 60_000 });
    await page.getByRole("tab", { name: "Mail" }).click();
    const sidebar = page.getByRole("navigation", { name: "Mail" });
    const heading = sidebar.locator(".ui-section-header-label");
    const folder = (name: string) => sidebar.locator(".ui-list-row").filter({ hasText: name });
    await expect(folder("Projekte")).toContainText("1 ungelesen", { timeout: 30_000 });
    await expect(heading).toHaveAttribute("aria-expanded", "true");
    await expect(heading).not.toContainText("ungelesen");

    // By keyboard, at once and without saving the vault.
    let saves = 0;
    page.on("request", (r) => {
      if (r.url().endsWith("/api/mail/vault") && r.method() === "PUT") saves++;
    });
    await heading.focus();
    await page.keyboard.press("Enter");
    await expect(heading).toHaveAttribute("aria-expanded", "false");
    await expect(heading).toBeFocused();
    await expect(folder("Posteingang")).toBeVisible();
    for (const name of ["Gesendet", "Papierkorb", "Projekte"]) await expect(folder(name)).toHaveCount(0);
    await expect(heading).toContainText("1 ungelesen in ausgeblendeten Ordnern");
    expect(saves).toBe(0);

    // The open folder stays until another one is opened.
    await page.keyboard.press("Enter");
    await folder("Papierkorb").getByRole("button").click();
    await heading.click();
    await expect(folder("Papierkorb")).toBeVisible();
    await folder("Posteingang").getByRole("button").click();
    await expect(folder("Papierkorb")).toHaveCount(0);

    // Which folders stay: chosen once, saved once, encrypted.
    await sidebar.getByRole("button", { name: `Aktionen für anna@${host}` }).click();
    await page.getByRole("menuitem", { name: "Ordner beim Einklappen …" }).click();
    const dialog = page.getByRole("dialog", { name: "Ordner beim Einklappen" });
    await expect(dialog.getByLabel("Posteingang")).toBeChecked();
    await expect(dialog.getByLabel("Gesendet")).not.toBeChecked();
    await dialog.getByLabel("Projekte").check();
    const stored = page.waitForResponse((r) => r.url().endsWith("/api/mail/vault") && r.request().method() === "PUT");
    await dialog.getByRole("button", { name: "Speichern" }).click();
    expect((await stored).status()).toBe(200);
    expect((await stored).request().postData()).not.toContain("Projekte");
    await expect(dialog).toBeHidden();
    await expect(folder("Projekte")).toBeVisible();
    await expect(folder("Gesendet")).toHaveCount(0);
    await expect(heading).not.toContainText("ungelesen");

    // Renamed on the server, it only leaves the list; both choices are kept.
    const box = fake.mailboxes.get("Projekte")!;
    fake.mailboxes.delete("Projekte");
    fake.mailboxes.set("Vorhaben", { ...box, path: "Vorhaben" });
    await page.reload();
    await expect(page.getByRole("heading", { name: "Mail entsperren" })).toBeVisible({ timeout: 20_000 });
    await page.getByLabel("Mail-Passphrase").fill(PASSPHRASE);
    await page.locator("form").getByRole("button", { name: "Entsperren", exact: true }).click();
    await expect(rows).toHaveCount(3, { timeout: 60_000 });
    await page.getByRole("tab", { name: "Mail" }).click();
    await expect(folder("Posteingang")).toBeVisible({ timeout: 30_000 });
    await expect(heading).toHaveAttribute("aria-expanded", "false");
    await expect(folder("Vorhaben")).toHaveCount(0);
    await heading.click();
    await expect(folder("Vorhaben")).toBeVisible();
  } finally {
    await fake.close();
    mailClientOff();
  }
});

// The server's side runs in tests/mail-fetch.test.ts: here its answers are
// given, since this server does not know the fake mail server's certificate.
test("mail: checked by the server – off by default, the sign-in of one account handed over, its count at the locked tab (#1981)", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "The settings are the same dialog on the phone.");
  test.setTimeout(180_000);
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const host = "mail-fetch.flowplan.test";
  const fake = await startFake(host);
  try {
    type Body = { action: string; accountId: string; host?: string; user?: string; password?: string; on?: boolean; workspaceId?: string };
    const sent: Body[] = [];
    let account: { accountId: string; state: string; unread: number; checkedAt: number; attachments: boolean; note: string | null; folder: object | null } | null = null;
    await page.route("**/api/mail/fetch", async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() as Body;
        sent.push(body);
        if (body.action === "on") account = { accountId: body.accountId, state: "ok", unread: 7, checkedAt: Date.now(), attachments: false, note: null, folder: null };
        if (body.action === "attachments" && account) account = { ...account, attachments: !!body.on, folder: body.on ? { id: "f", title: "Mail-Anhänge" } : null };
        if (body.action === "off") account = null;
      }
      await route.fulfill({ json: { accounts: account ? [account] : [] } });
    });
    // The workspace's own answer names the same accounts.
    await page.route("**/api/bootstrap*", async (route) => {
      const response = await route.fetch();
      if (response.status() !== 200) return route.fulfill({ response });
      const boot = await response.json();
      if (boot.instance?.mailClient?.fetch) boot.instance.mailClient.fetch = account ? [{ accountId: account.accountId, unread: account.unread, checkedAt: account.checkedAt }] : [];
      await route.fulfill({ response, json: boot });
    });
    await signedInPerson(page);
    await setUpMail(page, host, fake.caPem);
    await expect(page.locator(".mail-list .mail-row")).toHaveCount(3, { timeout: 60_000 });
    await page.getByRole("button", { name: "Mail-Einstellungen" }).first().click();
    const settings = page.getByRole("dialog", { name: "Mail-Einstellungen" });
    const check = settings.getByLabel("Auf dem Server nach neuen Mails sehen");
    const attachments = settings.getByLabel("Anhänge auf dem Server speichern");
    await expect(check).toBeEnabled();
    await expect(check).not.toBeChecked();
    await expect(attachments).toHaveCount(0);
    await expect(settings.getByText("Er und wer ihn betreibt können das Postfach dann lesen.")).toBeVisible();
    expect(sent).toEqual([]);
    await check.click();
    await expect(check).toBeChecked();
    expect(sent.map(({ action, host: h, user, password }) => ({ action, host: h, user, password }))).toEqual([{ action: "on", host, user: `anna@${host}`, password: PASSWORD }]);
    await attachments.click();
    await expect(attachments).toBeChecked();
    await expect(settings.getByText("Ordner „Mail-Anhänge“")).toBeVisible();
    expect(sent.at(-1)).toMatchObject({ action: "attachments", on: true });

    // Locked, the browser's own last count stays; a newer check replaces it.
    await page.keyboard.press("Escape");
    await expect(settings).toBeHidden();
    const tab = page.getByRole("tab", { name: "Mail" });
    await expect(tab).toContainText(/, \d ungelesen/);
    const before = await tab.textContent();
    // The lock sits in the mail tab's sidebar.
    await tab.click();
    await page.getByRole("button", { name: "Mail sperren" }).click();
    await expect(page.getByRole("heading", { name: "Mail entsperren" })).toBeVisible();
    // The open tab shows no count of its own.
    await page.getByRole("tab", { name: "Seiten" }).click();
    await expect(tab).toHaveText(before!);
  } finally {
    await fake.close();
    mailClientOff();
  }
});

test("mail: hits follow what is done to them, and the open mail outlives a search that hides it", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "List and reader side by side.");
  test.setTimeout(240_000);
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const host = "mail-hits.flowplan.test";
  const fake = await startFake(host);
  // More than the list's first page: the example mails before them are only
  // found on the server.
  const start = Date.now();
  for (let n = 1; n <= 55; n++) {
    const date = new Date(start - (60 - n) * 10_000);
    fake.deliver("INBOX", `From: Mia Klein <mia@team.test>\nTo: anna@${host}\nSubject: Rundbrief ${n}\nDate: ${date.toUTCString()}\nMessage-ID: <rund-${n}@fake.test>\n\nAusgabe ${n}.\n`, ["\\Seen"], date);
  }
  try {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await signedInPerson(page);
    await setUpMail(page, host, fake.caPem);
    const rows = page.locator(".mail-list .mail-row");
    await expect(rows).toHaveCount(50, { timeout: 60_000 });
    const subject = page.locator("#mail-reader-subject");
    const field = page.getByRole("searchbox", { name: /suchen/ });
    const endSearch = page.getByRole("button", { name: "Suche beenden" });
    const search = async (text: string) => {
      await field.fill(text);
      await field.press("Enter");
    };
    const inbox = () => fake.mailboxes.get("INBOX")!.messages;
    const offer = () => inbox().find((m) => m.raw.toString().includes("offer-2"));

    // An unread hit: read once it is open, flagged and unflagged again, unread with U.
    await search("Zeitplan");
    await expect(page.getByText("1 Treffer")).toBeVisible({ timeout: 20_000 });
    const hit = rows.filter({ hasText: "Re: Angebot Website-Relaunch" });
    await expect(hit).toHaveAttribute("data-unread", "");
    await hit.locator("a").click();
    await expect(subject).toHaveText("Re: Angebot Website-Relaunch");
    await expect(page.locator(".mail-text")).toContainText("Zeitplan");
    await expect(hit).not.toHaveAttribute("data-unread");
    const flag = page.getByRole("button", { name: "Markieren", exact: true });
    const unflag = page.getByRole("button", { name: "Markierung entfernen" });
    await flag.click();
    await expect(unflag).toBeVisible();
    await expect(hit.getByLabel("Markiert")).toBeVisible();
    await expect.poll(() => offer()!.flags).toContain("\\Flagged");
    await unflag.click();
    await expect(flag).toBeVisible();
    await expect(hit.getByLabel("Markiert")).toHaveCount(0);
    await expect.poll(() => offer()!.flags).not.toContain("\\Flagged");
    await subject.focus();
    await page.keyboard.press("u");
    await expect(hit).toHaveAttribute("data-unread", "");
    await expect.poll(() => offer()!.flags).not.toContain("\\Seen");

    // The search ends: no row has the mail, it stays open and can be flagged.
    await endSearch.click();
    await expect(rows).toHaveCount(50);
    await expect(hit).toHaveCount(0);
    await expect(subject).toHaveText("Re: Angebot Website-Relaunch");
    await flag.click();
    await expect(unflag).toBeVisible();
    await expect.poll(() => offer()!.flags).toContain("\\Flagged");

    // A search that does not find the open mail leaves it open, too;
    // archived from there it closes.
    await rows.filter({ hasText: "Rundbrief 50" }).locator("a").click();
    await expect(subject).toHaveText("Rundbrief 50");
    await search("Zeitplan");
    await expect(page.getByText("1 Treffer")).toBeVisible({ timeout: 20_000 });
    await expect(hit.getByLabel("Markiert")).toBeVisible();
    await expect(subject).toHaveText("Rundbrief 50");
    await page.getByRole("button", { name: "Archivieren", exact: true }).click();
    await expect(page.getByText("Keine Mail ausgewählt")).toBeVisible();
    await expect.poll(() => fake.mailboxes.get("Archive")!.messages.length).toBe(1);

    // A hit deleted from its menu leaves the hits, "Rückgängig" brings it back.
    await hit.locator("a").click({ button: "right" });
    await page.getByRole("menuitem", { name: "In den Papierkorb" }).click();
    await expect(rows).toHaveCount(0);
    await expect(page.getByText("Nichts gefunden")).toBeVisible();
    await expect.poll(() => offer()).toBeUndefined();
    await page.locator(".toast", { hasText: "In „Papierkorb“ verschoben." }).getByRole("button", { name: "Rückgängig" }).click();
    await expect(hit).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => !!offer()).toBe(true);
    await endSearch.click();

    // Another device deletes the open mail: said, not "Wird geladen …" for good.
    await rows.filter({ hasText: "Rundbrief 40" }).locator("a").click();
    await expect(subject).toHaveText("Rundbrief 40");
    inbox().splice(inbox().findIndex((m) => m.raw.toString().includes("rund-40@")), 1);
    for (const n of [56, 57]) fake.deliver("INBOX", `From: Mia Klein <mia@team.test>\nTo: anna@${host}\nSubject: Rundbrief ${n}\nDate: ${new Date().toUTCString()}\nMessage-ID: <rund-${n}@fake.test>\n\nAusgabe ${n}.\n`);
    await expect(rows.filter({ hasText: "Rundbrief 40" })).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByRole("alert").filter({ hasText: "Diese E-Mail ist nicht mehr in der Liste." })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "Zurück zur Liste" }).click();
    await expect(page.getByText("Keine Mail ausgewählt")).toBeVisible();
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await fake.close();
    mailClientOff();
  }
});

test("mail: what is being written is kept when the panel goes away, and a rule keeps its folder before the folders are known", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "On phones the editor covers the list and the menu.");
  test.setTimeout(240_000);
  const { hasOpenssl } = await import("../helpers/mail-net");
  test.skip(!hasOpenssl, "openssl makes the fake server's certificate.");
  const host = "mail-leave.flowplan.test";
  const fake = await startFake(host);
  try {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await signedInPerson(page);
    await setUpMail(page, host, fake.caPem);
    const list = page.locator(".mail-list");
    await expect(list.locator(".mail-row")).toHaveCount(3, { timeout: 60_000 });
    const drafts = () => fake.mailboxes.get("Drafts")!.messages.filter((m) => !m.flags.includes("\\Deleted")).map((m) => m.raw.toString());
    const compose = page.getByTestId("mail-compose");
    const text = compose.getByLabel("Text der Mail");
    const write = page.locator(".mail-list-head").getByRole("button", { name: "Verfassen" });

    // Another new mail takes the panel's place at once.
    await write.click();
    await text.fill("Erster Gedanke");
    await write.click();
    await expect(text).toHaveValue("");
    await expect.poll(() => drafts().filter((d) => d.includes("Erster Gedanke")).length, { timeout: 20_000 }).toBe(1);
    // Another screen is opened.
    await text.fill("Zweiter Gedanke");
    await page.evaluate(() => (location.hash = "home"));
    await expect(compose).toHaveCount(0);
    await expect.poll(() => drafts().filter((d) => d.includes("Zweiter Gedanke")).length, { timeout: 20_000 }).toBe(1);

    // A mail taken back from sending, before it was ever saved.
    await page.evaluate(() => (location.hash = "mail"));
    await write.click();
    await compose.getByLabel("An", { exact: true }).fill("jonas@team.test");
    await text.fill("Doch noch nicht");
    await text.press("Control+Enter");
    await page.getByRole("button", { name: "Rückgängig" }).click();
    await expect(text).toHaveValue("Doch noch nicht");
    await write.click();
    await expect(text).toHaveValue("");
    await expect.poll(() => drafts().filter((d) => d.includes("Doch noch nicht")).length, { timeout: 20_000 }).toBe(1);

    // Discarded and sent mails do not come back as drafts (the copy in
    // "Gesendet" goes to the server after whatever was still to be saved).
    await text.fill("Verworfen");
    await compose.getByRole("button", { name: "Entwurf verwerfen" }).click();
    await expect(compose).toHaveCount(0);
    await write.click();
    await compose.getByLabel("An", { exact: true }).fill("jonas@team.test");
    await text.fill("Abgeschickt");
    await text.press("Control+Enter");
    await expect.poll(() => fake.mailboxes.get("Sent")!.messages.some((m) => m.raw.toString().includes("Abgeschickt")), { timeout: 30_000 }).toBe(true);
    expect(drafts()).toHaveLength(3);

    // A rule that only moves mail.
    const openRules = async () => {
      await page.getByRole("button", { name: "Mail-Einstellungen" }).first().click();
      await page.getByRole("button", { name: "Filterregeln …" }).click();
    };
    const rules = page.getByRole("dialog", { name: "Filterregeln" });
    await openRules();
    await rules.getByRole("button", { name: "Neue Regel" }).click();
    const created = page.getByRole("dialog", { name: "Neue Regel" });
    await created.getByLabel("Name (optional)").fill("Werbung");
    await created.getByLabel("Text der Bedingung 1").fill("newsletter.test");
    await created.getByLabel("Verschieben nach").selectOption({ label: "Archiv" });
    await created.getByRole("button", { name: "Regel speichern" }).click();
    await expect(rules).toContainText("verschieben nach „Archive“");

    // Unlocked again while the server does not list its folders: the editor
    // still has the rule's, and saving something else keeps it.
    fake.refusesList = true;
    await page.reload();
    await expect(page.getByRole("heading", { name: "Mail entsperren" })).toBeVisible({ timeout: 20_000 });
    await page.getByLabel("Mail-Passphrase").fill(PASSPHRASE);
    await page.getByRole("button", { name: "Entsperren", exact: true }).click();
    await expect(list.locator(".mail-row")).toHaveCount(3, { timeout: 60_000 });
    await openRules();
    await rules.getByRole("button", { name: "Bearbeiten" }).click();
    const editor = page.getByRole("dialog", { name: "Regel „Werbung“" });
    await expect(editor.getByLabel("Verschieben nach")).toHaveValue("Archive");
    await editor.getByLabel("Text der Bedingung 1").fill("werbung.test");
    await editor.getByRole("button", { name: "Regel speichern" }).click();
    await expect(rules).toContainText("werbung.test");
    await expect(rules).toContainText("verschieben nach „Archive“");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await fake.close();
    mailClientOff();
  }
});
