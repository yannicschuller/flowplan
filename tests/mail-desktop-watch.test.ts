// The hand-over to the desktop app's mail watch (docs/specs/mail.md
// "Desktop watch", modules/mail/mail-desktop-watch.ts): what the page sends for one
// account, the bridge's feature check, the status read back, forgetting on
// sign-out – and that the mail tokens never take another way.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { desktopKind, desktopMailWatch, forgetDesktopMailWatch, MICROSOFT_TOKEN_URL, normalizeWatchStatus, watchHandover, type MailWatchBridge } from "../modules/mail/mail-desktop-watch";
import { normalizeAccount, type MailAccount } from "../modules/mail/mail-app/accounts";
import { providerEndpoints } from "../modules/mail/oauth";

const USER = "0b6f3c1e-8d2a-4c55-9a77-2f1e0c3d4b5a";
const account = (auth: MailAccount["auth"]): MailAccount =>
  normalizeAccount({
    id: "abc123",
    email: "ada@example.org",
    name: "Ada",
    label: "",
    imap: { host: "imap.example.org", port: 993, user: "ada" },
    smtp: { host: "smtp.example.org", port: 465, user: "ada" },
    auth,
    signature: "Cheers",
    sentSavedByServer: false,
  })!;

test("the hand-over carries IMAP and the secret of one account, nothing else of it", () => {
  const payload = watchHandover(account({ kind: "password", password: "app-pass" }), { userId: USER });
  assert.deepEqual(payload, {
    version: 1,
    userId: USER,
    accountId: "abc123",
    label: "ada@example.org",
    email: "ada@example.org",
    imap: { host: "imap.example.org", port: 993, user: "ada" },
    auth: { kind: "password", password: "app-pass" },
  });
  // Not the SMTP server, the signature or the name: the app only watches the inbox.
  assert.doesNotMatch(JSON.stringify(payload), /smtp|Cheers/);
  const labelled = watchHandover({ ...account({ kind: "password", password: "p" }), label: "Arbeit" }, { userId: USER });
  assert.equal(labelled?.label, "Arbeit");
});

test("Microsoft: the refresh token with the instance's client id and the token endpoint the browser uses", () => {
  const microsoft = account({ kind: "oauth", provider: "microsoft", refreshToken: "rt-1" });
  assert.equal(watchHandover(microsoft, { userId: USER }), null, "without the instance's client id: not possible");
  assert.equal(watchHandover(microsoft, { userId: USER, microsoftClientId: "" }), null);
  const payload = watchHandover(microsoft, { userId: USER, microsoftClientId: "11111111-2222-4333-8444-555555555555" });
  assert.deepEqual(payload?.auth, { kind: "oauth", provider: "microsoft", refreshToken: "rt-1", clientId: "11111111-2222-4333-8444-555555555555", tokenUrl: MICROSOFT_TOKEN_URL });
  assert.equal(MICROSOFT_TOKEN_URL, providerEndpoints("microsoft").tokenUrl);
});

test("the bridge counts only with the whole contract", () => {
  const fn = async () => undefined;
  const full = { version: 1, status: fn, enable: fn, disable: fn, reset: fn, active: () => undefined };
  assert.ok(desktopMailWatch({ FlowplanDesktop: { mailWatch: full } }));
  assert.equal(desktopMailWatch({ FlowplanDesktop: { mailWatch: { ...full, version: 2 } } }), null);
  assert.equal(desktopMailWatch({ FlowplanDesktop: { mailWatch: { ...full, reset: undefined } } }), null);
  assert.equal(desktopMailWatch({ FlowplanDesktop: {} }), null, "an older desktop app");
  assert.equal(desktopMailWatch({}), null, "a browser");
  assert.equal(desktopMailWatch(undefined), null);
  assert.equal(desktopKind({ FlowplanDesktop: { os: "darwin" } }), "mac");
  assert.equal(desktopKind({ FlowplanDesktop: { os: "win32" } }), "pc");
});

test("the status read back: accounts and states only", () => {
  assert.deepEqual(normalizeWatchStatus({ version: 1, available: true, accounts: [{ accountId: "abc123", state: "watching", unread: 2, password: "x" }, { state: "x" }, null] }), {
    version: 1,
    available: true,
    accounts: [{ accountId: "abc123", state: "watching", unread: 2 }],
  });
  assert.deepEqual(normalizeWatchStatus(null), { version: 0, available: false, accounts: [] });
  assert.equal(normalizeWatchStatus({ accounts: [{ accountId: "a", unread: 1.5 }] }).accounts[0].unread, null);
});

test("signing out and deleting the vault forget the watch, never throwing", async () => {
  let resets = 0;
  const bridge: MailWatchBridge = {
    version: 1,
    status: async () => ({ version: 1, available: true, accounts: [] }),
    enable: async () => ({ ok: true }),
    disable: async () => true,
    reset: async () => {
      resets++;
      return true;
    },
    active: () => undefined,
  };
  await forgetDesktopMailWatch(bridge);
  assert.equal(resets, 1);
  await forgetDesktopMailWatch({ ...bridge, reset: async () => Promise.reject(new Error("gone")) });
  await forgetDesktopMailWatch(null);
  // Wired where it belongs.
  assert.match(readFileSync("modules/auth/ui/sign-out.ts", "utf8"), /await forgetDesktopMailWatch\(\);/);
  assert.match(readFileSync("modules/mail/ui/runtime.ts", "utf8"), /DELETE"\);\s*if \(!response\.ok\) throw await vaultError\(response\);\s*\/\/[^\n]*\n\s*await forgetDesktopMailWatch\(\);/);
});

test("the sign-in goes only to the app's bridge, never to the server", () => {
  const source = readFileSync("modules/mail/ui/desktop-watch.ts", "utf8") + readFileSync("modules/mail/mail-desktop-watch.ts", "utf8");
  assert.doesNotMatch(source, /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|indexedDB/, "no request, nothing stored in the browser");
});

test("the chat status names the person, for the app's check who is signed in", () => {
  assert.match(readFileSync("app/api/chat/[...path]/handler.ts", "utf8"), /case "status":[\s\S]{0,300}userId: user\.id/);
});
