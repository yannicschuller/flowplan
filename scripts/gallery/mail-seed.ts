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
          // An HTML signature (its text in `signature`), below the quote.
          signature: "Ada Lovelace\nAnalytical Engines Ltd.",
          signatureHtml: '<p><b>Ada Lovelace</b><br><span style="color:#6b7280">Analytical Engines Ltd.</span></p>',
          signaturePlacement: "below",
          sentSavedByServer: false,
        },
      ],
      settings: { remoteSenders: [], aiNoticeSkip: false, markReadOnOpen: false, undoSeconds: 5, notify: false, contactsDatabase: null },
      recents: [],
      snippets: [
        { id: "snipthanks1", name: "thanks", text: "Thanks a lot, I'll get back to you by Friday." },
        { id: "snipcall001", name: "call", text: "Does Tuesday at 10:00 work for a short call?" },
        { id: "snipaddress", name: "address", text: "Analytical Engines Ltd., 12 St James's Square, London" },
        // A template (a subject) with placeholders from a record (#1441).
        { id: "snipnews001", name: "newsletter", subject: "News for {Company|you}", text: "Hello {First name|there},\n\nour new engines ship in January. May I send you the details?\n\nBest regards" },
      ],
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

// A mailbox someone else shared with the gallery account (docs/specs/mail.md
// "Shared mailboxes"), answered in the browser only: once the vault has its
// key pair (stored by the browser at unlock), the fake account is encrypted
// with a mailbox key sealed for it, as the owner's browser would, and
// GET /api/mail/shares returns it. Nothing of it is stored on the server.
export async function routeGallerySharedMailbox(page: Page, ctx: SceneContext) {
  const { encryptShare, newMailboxKey, sealMailboxKey } = await import("../../lib/mail-vault");
  const shareId = "6a1f2c3d-4b5e-4f60-8a7b-9c0d1e2f3a4b";
  await page.route("**/api/mail/shares", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const stored = (await (await ctx.api.get("/api/mail/vault")).json()) as { vault: { identity?: { publicKey: string } } | null };
    const publicKey = stored.vault?.identity?.publicKey;
    if (!publicKey) return route.fulfill({ json: { shares: [] } });
    const key = await newMailboxKey(1);
    const account = {
      id: "gallery2",
      email: GALLERY_MAIL.user,
      name: "Support team",
      label: "Support team",
      imap: { host: GALLERY_MAIL_HOST, port: 993, user: GALLERY_MAIL.user },
      smtp: { host: GALLERY_MAIL_HOST, port: 465, user: GALLERY_MAIL.user },
      auth: { kind: "password", password: GALLERY_MAIL.password },
      signature: "",
      signatureHtml: "",
      signaturePlacement: "above",
      sentSavedByServer: false,
    };
    const grace = { userId: "00000000-0000-4000-8000-00000000a001", name: "Grace Hopper" };
    await route.fulfill({
      json: {
        shares: [
          {
            id: shareId,
            role: "member",
            owner: grace,
            workspace: null,
            keyVersion: 1,
            rotatePending: false,
            version: 1,
            updatedAt: Date.now(),
            data: await encryptShare(key, shareId, account),
            myKey: await sealMailboxKey(key, publicKey, shareId),
            people: [{ userId: "00000000-0000-4000-8000-00000000a002", name: "Ada Lovelace" }],
            holders: [],
            pending: [],
            waiting: [],
          },
        ],
      },
    });
  });
}

// A device with Touch ID / Windows Hello as far as the page can tell
// (components/mail/passkey-offer.tsx): the headless browser has no built-in
// authenticator, so the scenes of the passkey offer answer the question.
export async function stubPlatformAuthenticator(page: Page) {
  await page.addInitScript(() => {
    const credential = window.PublicKeyCredential as unknown as Record<string, unknown> | undefined;
    if (credential) credential.isUserVerifyingPlatformAuthenticatorAvailable = () => Promise.resolve(true);
  });
}
