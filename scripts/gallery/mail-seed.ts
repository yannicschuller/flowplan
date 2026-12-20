import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FakeMailServer, sampleMessages } from "../../tests/helpers/fake-mail-server";
import { hasOpenssl } from "../../tests/helpers/mail-net";
import { createVault } from "../../lib/mail-vault";
import type { SceneContext } from "./types";

// The mail client's scenes (docs/specs/mail.md, components/mail): a local
// fake IMAP/SMTP server (tests/helpers/fake-mail-server.ts) with example
// mail in English, reached through the relay's e2e route – which only the
// e2e build honours (lib/mail-relay.ts e2eMailRoutes, lib/mail/tls.ts), so
// these scenes run only with `--dist .next-e2e` (Scene.e2eBuild), as the
// pull requests' screenshots do; the nightly site of the normal build
// leaves them out.

export const GALLERY_MAIL_HOST = "mail-gallery.flowplan.test";
const HOSTS = JSON.parse(readFileSync(join(process.cwd(), "tests/fixtures/mail/e2e-hosts.json"), "utf8")) as Record<string, Record<string, number>>;
export const GALLERY_MAIL = { user: `ada@${GALLERY_MAIL_HOST}`, password: "gallery-imap-1", passphrase: "gallery mail passphrase" };

let server: FakeMailServer | null = null;

// The relay's e2e route for the gallery's server (its environment).
export const galleryMailEnv = () => ({ FLOWPLAN_E2E_DEMO: "1", FLOWPLAN_E2E_MAIL_RELAY: JSON.stringify({ [GALLERY_MAIL_HOST]: HOSTS[GALLERY_MAIL_HOST] }) });

export async function startGalleryMail(): Promise<FakeMailServer | null> {
  if (!hasOpenssl) return null;
  const ports = HOSTS[GALLERY_MAIL_HOST];
  server = await FakeMailServer.start({ host: GALLERY_MAIL_HOST, user: GALLERY_MAIL.user, password: GALLERY_MAIL.password, imapPort: ports["993"], smtpPort: ports["465"] });
  for (const m of sampleMessages({ to: GALLERY_MAIL.user, lang: "en", now: new Date() })) server.deliver(m.path, m.raw, m.flags, m.date);
  return server;
}
export const galleryMailServer = () => server;

// The gallery account's vault with the fake account, made once per run in
// Node (lib/mail-vault.ts is the browser's own code) and stored like the
// browser would; the scenes unlock it with the passphrase.
let vault: Promise<void> | null = null;
export function galleryMailVault(ctx: SceneContext) {
  vault ??= (async () => {
    const { body } = await createVault(GALLERY_MAIL.passphrase, {
      v: 1,
      accounts: [
        {
          id: "gallery1",
          email: GALLERY_MAIL.user,
          name: "Ada Lovelace",
          label: "",
          imap: { host: GALLERY_MAIL_HOST, port: 993, user: GALLERY_MAIL.user },
          smtp: { host: GALLERY_MAIL_HOST, port: 465, user: GALLERY_MAIL.user },
          auth: { kind: "password", password: GALLERY_MAIL.password },
          signature: "Ada",
          sentSavedByServer: false,
        },
      ],
      settings: { remoteSenders: [], aiNoticeSkip: false, markReadOnOpen: false, undoSeconds: 5, notify: false },
      recents: [],
    });
    const response = await ctx.api.put("/api/mail/vault", { headers: { origin: ctx.origin }, data: { baseVersion: null, ...body } });
    if (!response.ok() && response.status() !== 409) throw new Error(`mail vault: ${response.status()} ${(await response.text()).slice(0, 200)}`);
  })();
  return vault;
}

// Opens the mail client unlocked, with the fake account's inbox listed.
export async function openGalleryMail(page: Page, ctx: SceneContext, hash = "#mail") {
  const fake = galleryMailServer();
  if (!fake) throw new Error("No fake mail server: run the gallery with --dist .next-e2e (and openssl).");
  await galleryMailVault(ctx);
  await page.addInitScript((pem) => {
    (window as unknown as Record<string, string>).__FLOWPLAN_E2E_MAIL_ROOTS__ = pem;
  }, fake.caPem);
  await ctx.open(hash);
  await page.getByRole("heading", { name: "Unlock mail" }).waitFor({ timeout: 20_000 });
  await page.getByLabel("Mail passphrase").fill(GALLERY_MAIL.passphrase);
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
  await page.locator(".mail-list .mail-row").nth(2).waitFor({ timeout: 30_000 });
}
