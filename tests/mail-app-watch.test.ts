// "Neue Mails im Hintergrund prüfen (nur auf diesem Gerät)" in the app
// (docs/specs/mail.md "Background check in the app", lib/mail-app/app-watch.ts):
// the bridge is found only where the app offers it, the handover carries
// what the app needs and a revision that changes with the sign-in, and the
// page tells the app which inboxes to drop or hand over again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { appMailWatch, quietReport, watchChanges, watchErrorKey, watchFields, watchPayload, watchRevision } from "../lib/mail-app/app-watch";
import type { MailAccount } from "../lib/mail-app/accounts";
import { installAppWatchSync } from "../components/mail/app-watch-sync";
import type { MailRuntime } from "../components/mail/runtime";

const root = join(import.meta.dirname, "..");

const account = (patch: Partial<MailAccount> = {}): MailAccount => ({
  id: "abc123def456",
  email: "me@example.org",
  name: "Me",
  label: "",
  imap: { host: "imap.example.org", port: 993, user: "me@example.org" },
  smtp: { host: "smtp.example.org", port: 465, user: "me@example.org" },
  auth: { kind: "password", password: "secret" },
  aliases: [],
  signature: "",
  signatureHtml: "",
  signaturePlacement: "above",
  sentSavedByServer: false,
  ...patch,
});

test("the bridge is used only when the app offers version 1 with every call", () => {
  const fn = async () => ({ ok: true });
  const full = { version: 1, status: fn, watch: fn, unwatch: fn, unwatchAll: fn, quiet: fn };
  assert.ok(appMailWatch({ FlowplanApp: { mailWatch: full } }));
  assert.equal(appMailWatch({ FlowplanApp: { mailWatch: { ...full, version: 2 } } }), null);
  assert.equal(appMailWatch({ FlowplanApp: { mailWatch: { ...full, quiet: undefined } } }), null);
  assert.equal(appMailWatch({ FlowplanApp: {} }), null);
  assert.equal(appMailWatch({ FlowplanDesktop: { mailWatch: full } }), null);
  assert.equal(appMailWatch(undefined), null);
});

test("the handover: IMAP over TLS on 993, the account's label, the sign-in", async () => {
  const payload = await watchPayload(account({ label: "Arbeit" }), null);
  assert.deepEqual(
    { ...payload, revision: undefined },
    { accountId: "abc123def456", label: "Arbeit", host: "imap.example.org", port: 993, tls: true, user: "me@example.org", auth: { kind: "password", password: "secret" }, revision: undefined },
  );
  assert.match(payload!.revision, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(watchFields(account(), null)?.label, "me@example.org");
});

test("OAuth: the refresh token with Microsoft's token endpoint and the instance's client id", async () => {
  const oauth = account({ auth: { kind: "oauth", provider: "microsoft", refreshToken: "RT" } });
  assert.equal(watchFields(oauth, null), null, "without a client id the app cannot refresh");
  const fields = watchFields(oauth, "11111111-2222-3333-4444-555555555555");
  assert.deepEqual(fields?.auth, {
    kind: "oauth",
    refreshToken: "RT",
    tokenEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    clientId: "11111111-2222-3333-4444-555555555555",
    scope: "https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send offline_access",
  });
});

test("the revision follows the sign-in and nothing else of the vault", async () => {
  const base = await watchRevision(watchFields(account(), null)!);
  assert.equal(await watchRevision(watchFields(account({ signature: "Grüße" }), null)!), base);
  assert.notEqual(await watchRevision(watchFields(account({ auth: { kind: "password", password: "new" } }), null)!), base);
  assert.notEqual(await watchRevision(watchFields(account({ imap: { host: "imap.other.org", port: 993, user: "me@example.org" } }), null)!), base);
  const a = watchFields(account({ auth: { kind: "oauth", provider: "microsoft", refreshToken: "RT1" } }), "c")!;
  const b = watchFields(account({ auth: { kind: "oauth", provider: "microsoft", refreshToken: "RT2" } }), "c")!;
  assert.notEqual(await watchRevision(a), await watchRevision(b));
});

test("what to tell the app after a change in the vault", () => {
  const watched = [
    { accountId: "a1", revision: "r1", checkedAt: null, error: null },
    { accountId: "a2", revision: "r2", checkedAt: null, error: null },
    { accountId: "a3", revision: "r3", checkedAt: null, error: null },
    { accountId: "a4", revision: "r4", checkedAt: null, error: null },
  ];
  assert.deepEqual(
    watchChanges(watched, [
      { accountId: "a1", revision: "r1" },
      { accountId: "a2", revision: "r2-new" },
      { accountId: "a4", revision: null },
      { accountId: "a5", revision: "r5" },
    ]),
    { unwatch: ["a3", "a4"], renew: ["a2"] },
  );
});

test("Nicht stören for the app, from the person's status", () => {
  assert.deepEqual(quietReport({ dndUntil: 5, quiet: { from: 1320, to: 420, timeZone: "Europe/Berlin" }, silenced: true, emoji: "x" }), {
    dndUntil: 5,
    quiet: { from: 1320, to: 420, timeZone: "Europe/Berlin" },
  });
  assert.deepEqual(quietReport(null), { dndUntil: null, quiet: null });
  assert.deepEqual(quietReport({ dndUntil: "soon", quiet: { from: "x" } }), { dndUntil: null, quiet: null });
  assert.equal(watchErrorKey("auth"), "auth");
  assert.equal(watchErrorKey("certificate"), "certificate");
  assert.equal(watchErrorKey("protocol"), "other");
  assert.equal(watchErrorKey(null), null);
});

test("the settings show it only in the app, and the vault's changes reach the app", () => {
  const settings = readFileSync(join(root, "components/mail/mail-settings.tsx"), "utf8");
  assert.match(settings, /<AppWatchSettings \/>/);
  const section = readFileSync(join(root, "components/mail/app-watch.tsx"), "utf8");
  assert.match(section, /if \(!bridge \|\| !status \|\| !status\.available \|\| !snapshot\.accounts\.length\) return null;/);
  const background = readFileSync(join(root, "components/mail/background.ts"), "utf8");
  assert.match(background, /installAppWatchSync\(runtime\);/);
  const sync = readFileSync(join(root, "components/mail/app-watch-sync.ts"), "utf8");
  assert.match(sync, /snapshot\.phase === "none"\) \{\s*await bridge\.unwatchAll\(\);/);
});

test("a shared mailbox that comes a little after unlocking keeps its check; an account that is gone loses it", async (t) => {
  // Hashing runs outside the event loop: a real moment, not the mocked clock.
  const later = globalThis.setTimeout;
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_000_000 });
  const calls: string[] = [];
  let watched = ["own", "shared", "gone"].map((accountId) => ({ accountId, revision: "r", checkedAt: null, error: null }));
  const mailWatch = {
    version: 1,
    status: async () => ({ ok: true, accounts: watched }),
    watch: async (payload: { accountId: string }) => (calls.push(`watch ${payload.accountId}`), { ok: true }),
    unwatch: async (id: string) => ((watched = watched.filter((w) => w.accountId !== id)), calls.push(`unwatch ${id}`), { ok: true }),
    unwatchAll: async () => (calls.push("unwatchAll"), { ok: true }),
    quiet: async () => ({ ok: true }),
  };
  (globalThis as { window?: unknown }).window = { FlowplanApp: { mailWatch } };
  t.mock.method(globalThis, "fetch", async () => new Response("{}"));
  try {
    let snapshot: { phase: string; accounts: MailAccount[] } = { phase: "locked", accounts: [] };
    const listeners: (() => void)[] = [];
    const change = (next: typeof snapshot) => {
      snapshot = next;
      for (const listener of listeners) listener();
    };
    const settled = () => new Promise((resolve) => later(resolve, 80));
    installAppWatchSync({ boot: { oauth: { microsoft: null } }, getSnapshot: () => snapshot, subscribe: (listener: () => void) => void listeners.push(listener) } as unknown as MailRuntime);
    await settled();
    assert.equal(calls.length, 0, "locked: nothing is told to the app");
    change({ phase: "unlocked", accounts: [account({ id: "own" })] });
    await settled();
    assert.deepEqual(calls, ["watch own"], "only the changed sign-in, nothing dropped yet");
    change({ phase: "unlocked", accounts: [account({ id: "own" }), account({ id: "shared" })] });
    await settled();
    calls.length = 0;
    t.mock.timers.tick(16_000);
    await settled();
    assert.deepEqual(calls.filter((c) => c.startsWith("unwatch")), ["unwatch gone"]);
    calls.length = 0;
    change({ phase: "none", accounts: [] });
    await settled();
    assert.deepEqual(calls, ["unwatchAll"], "a deleted vault takes everything along");
  } finally {
    delete (globalThis as { window?: unknown }).window;
  }
});
