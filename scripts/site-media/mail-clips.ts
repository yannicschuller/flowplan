// The website's mail clip (the start page's scroll story, public/demos/ in
// flowplan-website): the inbox of one's own mailbox, a mail opened, turned
// into a task and answered. Raw 25 fps masters in MEDIA_DIR/raw like
// team-clips.mjs, then encode.sh and publish.mjs:
//
//   MEDIA_URL=http://127.0.0.1:3641 MEDIA_DATA=/dev/shm/media node --import tsx scripts/site-media/mail-clips.ts [name …]
//   (or Actions → Site media → Run workflow with "mail_clip": the artifact
//   site-media-mail has the encoded clips)
//   MEDIA_DIR=… bash scripts/site-media/encode.sh mail-de mail-de-dark mail-en mail-en-dark
//   WEBSITE=../flowplan-website node scripts/site-media/publish.mjs mail-de mail-de-dark mail-en mail-en-dark
//
// Names: mail- × de|en × "" | -dark, 1280×800 like the other clips. Needs
// seed.mjs (Lena, German, and Alex, English) and the browser specs' build
// (`npm run build:e2e`, .next-e2e) started with the relay's e2e route for
// the fake mail server – the only way the relay reaches a server on this
// machine (lib/mail-relay.ts e2eMailRoutes, lib/mail/tls.ts):
//
//   FLOWPLAN_E2E_DEMO=1 FLOWPLAN_E2E_MAIL_RELAY='{"mail.northwind-studio.test":{"993":24981,"465":24982}}'
//
// The mail server is tests/helpers/fake-mail-server.ts on those ports, with
// a throwaway certificate (openssl) the clip's browser trusts; the mails are
// made up here, no real mailbox and no network. The mail client is switched
// on for the instance (Mia administers it); every run starts the same: the
// vault is made anew and the server starts empty.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Browser, BrowserContext, Page } from "@playwright/test";
// @ts-ignore – plain JavaScript module
import { chromium, context as contextOf, open, sleep, glide, clickOn, typeText, record, pointerAt, cmd, CURSOR, DIR, APP } from "./lib.mjs";
import { FakeMailServer } from "../../tests/helpers/fake-mail-server";
import { hasOpenssl } from "../../tests/helpers/mail-net";
import { createVault } from "../../lib/mail-vault";

if (!hasOpenssl) throw new Error("openssl is needed for the fake mail server's certificate");
const HOST = "mail.northwind-studio.test";
const PORTS = { imap: 24981, smtp: 24982 };
const PASSPHRASE = "northwind mail passphrase";
const only = process.argv.slice(2);
const tr = (lang: string) => (de: string, en: string) => (lang === "de" ? de : en);
const exact = (de: string, en: string) => new RegExp(`^(${de}|${en})$`);

const OWNER = { de: { who: "lena", name: "Lena Hoffmann", address: "lena@northwind-studio.test" }, en: { who: "alex", name: "Alex Morgan", address: "alex@northwind-studio.test" } } as const;
type Lang = keyof typeof OWNER;

// The mailbox: a few mails of the team and from outside, newest last.
function mails(lang: Lang, now: Date) {
  const t = tr(lang);
  const me = OWNER[lang];
  const at = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  let n = 0;
  const mail = (o: { from: string; subject: string; minutes: number; text: string; seen?: boolean; attachment?: string }) => {
    const date = at(o.minutes);
    const head = `From: ${o.from}\nTo: ${me.name} <${me.address}>\nSubject: ${o.subject}\nDate: ${date.toUTCString().replace("GMT", "+0000")}\nMessage-ID: <clip-${lang}-${++n}@northwind-studio.test>\nMIME-Version: 1.0\n`;
    const raw = o.attachment
      ? `${head}Content-Type: multipart/mixed; boundary="mix"\n\n--mix\nContent-Type: text/plain; charset=utf-8\n\n${o.text}\n--mix\nContent-Type: application/pdf; name="${o.attachment}"\nContent-Disposition: attachment; filename="${o.attachment}"\nContent-Transfer-Encoding: base64\n\nJVBERi0xLjQKJcTl8uXrCg==\n--mix--\n`
      : `${head}Content-Type: text/plain; charset=utf-8\n\n${o.text}\n`;
    return { raw, date, flags: o.seen ? ["\\Seen"] : [] };
  };
  return [
    mail({ from: "Hosting Nord <billing@hosting-nord.test>", subject: t("Deine Rechnung für Dezember", "Your invoice for December"), minutes: 2900, seen: true, attachment: t("rechnung-dezember.pdf", "invoice-december.pdf"), text: t("Hallo,\n\nim Anhang findest du die Rechnung für Dezember.\n\nViele Grüße\nHosting Nord", "Hello,\n\nplease find the invoice for December attached.\n\nKind regards\nHosting Nord") }),
    mail({ from: "Noah Becker <noah@northwind-studio.test>", subject: t("Screenshots für die Startseite", "Screenshots for the landing page"), minutes: 1500, seen: true, text: t("Die neuen Screenshots liegen im Ordner „Launch“. Sag Bescheid, wenn noch einer fehlt.\n\nNoah", "The new screenshots are in the “Launch” folder. Tell me if one is missing.\n\nNoah") }),
    mail({ from: "Studio Kranich <hallo@studio-kranich.test>", subject: t("Angebot Fotoshooting", "Photo shoot quote"), minutes: 320, seen: true, attachment: t("angebot.pdf", "quote.pdf"), text: t("Hallo,\n\nanbei unser Angebot für das Fotoshooting am 14. Januar.\n\nViele Grüße\nStudio Kranich", "Hi,\n\nhere is our quote for the photo shoot on 14 January.\n\nBest\nStudio Kranich") }),
    mail({ from: "Jonas Weber <jonas@northwind-studio.test>", subject: t("Pressemappe – letzte Version", "Press kit – final version"), minutes: 95, attachment: t("pressemappe.pdf", "press-kit.pdf"), text: t("Hier die letzte Version der Pressemappe. Ich schicke sie morgen raus, wenn nichts mehr kommt.\n\nJonas", "Here is the final version of the press kit. I'll send it out tomorrow unless something comes up.\n\nJonas") }),
    mail({ from: "Mia Hartmann <mia@northwind-studio.test>", subject: t("Checkliste vor dem Go/No-Go", "Checklist before the go/no-go"), minutes: 12, text: t("Hallo Lena,\n\nkannst du bis morgen um 10 die Launch-Checkliste durchgehen und mir kurz Bescheid geben?\n\nDanke!\nMia", "Hi Alex,\n\ncould you go through the launch checklist by 10 tomorrow and let me know?\n\nThanks!\nMia") }),
  ];
}

// The account in the vault, made in Node with the browser's own code
// (lib/mail-vault.ts) and stored like the browser would.
async function freshVault(page: Page, lang: Lang, password: string) {
  const me = OWNER[lang];
  await page.request.delete(`${APP}/api/mail/vault`, { headers: { Origin: APP } }).catch(() => {});
  const { body } = await createVault(PASSPHRASE, {
    v: 1,
    accounts: [
      {
        // The account id: lowercase letters and digits only (lib/mail-app/accounts.ts).
        id: `clip${lang}`,
        email: me.address,
        name: me.name,
        label: "",
        imap: { host: HOST, port: 993, user: me.address },
        smtp: { host: HOST, port: 465, user: me.address },
        auth: { kind: "password", password },
        signature: me.name.split(" ")[0],
        sentSavedByServer: false,
      },
    ],
    settings: { remoteSenders: [], aiNoticeSkip: false, markReadOnOpen: true, undoSeconds: 0, notify: false },
    recents: [],
  });
  const response = await page.request.put(`${APP}/api/mail/vault`, { headers: { Origin: APP }, data: { baseVersion: null, ...body } });
  if (!response.ok()) throw new Error(`mail vault: ${response.status()} ${(await response.text()).slice(0, 200)}`);
}

async function mailScene(page: Page, lang: Lang, server: FakeMailServer) {
  const t = tr(lang);
  await freshVault(page, lang, server.password);
  await page.addInitScript((pem) => {
    (window as unknown as Record<string, string>).__FLOWPLAN_E2E_MAIL_ROOTS__ = pem;
  }, server.caPem);
  await open(page, "mail", 2500);
  await page.getByLabel(exact("Mail-Passphrase", "Mail passphrase")).fill(PASSPHRASE);
  await page.getByRole("button", { name: exact("Entsperren", "Unlock"), exact: true }).click();
  await page.locator(".mail-list .mail-row").nth(4).waitFor({ timeout: 60_000 });
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await sleep(1500);
  const subject = t("Checkliste vor dem Go/No-Go", "Checklist before the go/no-go");
  return async () => {
    await sleep(1000);
    // Open Mia's mail.
    await clickOn(page, page.locator(".mail-row", { hasText: subject }).locator("a").first(), 700);
    await page.locator(".mail-reader").getByText(subject).first().waitFor();
    await sleep(1600);
    // Turn it into a task: "Weitere Aktionen" → "In Flowplan übernehmen" → "Als Aufgabe …" → create.
    const bar = page.getByRole("toolbar", { name: exact("Aktionen für diese Mail", "Actions for this mail") });
    await clickOn(page, bar.getByRole("button", { name: exact("Weitere Aktionen", "More actions") }), 650);
    await sleep(500);
    await clickOn(page, page.getByRole("menuitem", { name: exact("In Flowplan übernehmen", "Add to Flowplan") }), 500);
    await sleep(300);
    await clickOn(page, page.getByRole("menuitem", { name: exact("Als Aufgabe …", "As a task …") }), 500);
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await sleep(1100);
    await clickOn(page, dialog.getByRole("button", { name: exact("Aufgabe erstellen", "Create task") }), 600);
    await sleep(1500);
    // And answer it.
    await clickOn(page, bar.getByRole("button", { name: exact("Antworten \\(R\\)", "Reply \\(R\\)") }), 650);
    const compose = page.getByTestId("mail-compose");
    await compose.waitFor();
    await sleep(500);
    await typeText(page, t("Mache ich – du hast sie morgen um 9. ", "Will do – you'll have it by 9 tomorrow. "), 1500);
    await sleep(400);
    // The button carries its shortcut in its name ("Senden Ctrl + Enter").
    await clickOn(page, compose.getByRole("button", { name: /^(Senden|Send)\b/ }).first(), 600);
    await sleep(1600);
    await glide(page, 1150, 740, 600);
    await sleep(1200);
  };
}

// lib.mjs's context() with the options it takes (its JSDoc-less defaults
// leave `who` out of the inferred type).
const context = contextOf as unknown as (browser: Browser, options: { who?: string; lang?: string; dark?: boolean }) => Promise<BrowserContext>;
// One browser per language: Chromium draws native fields (the date picker's
// placeholder) in the language it was started with, not the context's locale.
const launchFor = (lang: "de" | "en"): Promise<Browser> =>
  chromium.launch({
    ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}),
    args: ["--no-sandbox", `--lang=${lang === "de" ? "de-DE" : "en-GB"}`],
    env: { ...process.env, LANG: lang === "de" ? "de_DE.UTF-8" : "en_GB.UTF-8", LANGUAGE: lang === "de" ? "de_DE" : "en_GB" },
  });
const browsers = { de: await launchFor("de"), en: await launchFor("en") };
const browser: Browser = browsers.en;
const NAMES = (["de", "en"] as const).flatMap((lang) => [false, true].map((dark) => ({ name: `mail-${lang}${dark ? "-dark" : ""}`, lang, dark })));

// The mail client on for the instance (Mia administers it).
{
  const ctx = await context(browser, { who: "mia" });
  const page = await ctx.newPage();
  await cmd(page, { action: "admin.settings", settings: { mailClient: true } });
  await ctx.close();
}

mkdirSync(join(DIR, "raw"), { recursive: true });
let failed = 0;
for (const c of NAMES) {
  if (only.length && !only.includes(c.name)) continue;
  const me = OWNER[c.lang];
  // A fresh server per clip: the same mails, nothing read or sent yet.
  const server = await FakeMailServer.start({ host: HOST, user: me.address, password: "northwind-imap-1", imapPort: PORTS.imap, smtpPort: PORTS.smtp });
  for (const m of mails(c.lang, new Date())) server.deliver("INBOX", m.raw, m.flags, m.date);
  const ctx = await context(browsers[c.lang], { who: me.who, lang: c.lang, dark: c.dark });
  await ctx.addInitScript(CURSOR);
  const page = await ctx.newPage();
  page.setDefaultTimeout(120_000);
  // What went wrong shows in the log (the workflow's artifact has the PNG).
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text().slice(0, 300)}`));
  page.on("pageerror", (e) => problems.push(`page: ${String(e.message).slice(0, 300)}`));
  try {
    const act = await mailScene(page, c.lang, server);
    pointerAt(page, 1100, 700);
    await page.mouse.move(1100, 700);
    await record(page, c.name, act);
  } catch (e) {
    failed++;
    console.error(c.name, String((e as Error).message).split("\n")[0]);
    console.error(`${c.name} screen:`, (await page.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 1200));
    for (const p of problems.slice(-15)) console.error(`${c.name} ${p}`);
    console.error(`${c.name} mail server:`, server.log.slice(-25).join(" · "));
    await page.screenshot({ path: join(DIR, "raw", `${c.name}-failed.png`) }).catch(() => {});
  }
  await ctx.close();
  await server.close();
}
await Promise.all([browsers.de.close(), browsers.en.close()]);
if (failed) process.exit(1);
