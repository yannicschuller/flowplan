// The mail client's encrypted device cache (lib/mail/cache.ts) on the
// in-memory backend: nothing readable is stored (not even folder names),
// records cannot be swapped or read with another key, a new UIDVALIDITY
// drops the folder, and the local search.
import { test } from "node:test";
import assert from "node:assert/strict";
import { type CachedEnvelope, deriveCacheKeys, MailCache, MemoryBackend } from "../lib/mail/cache";

async function keys(secret = "passphrase-derived") {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), "HKDF", false, ["deriveKey"]);
  return deriveCacheKeys(material, new TextEncoder().encode("salt-for-tests"));
}

const envelope = (uid: number, subject: string, extra: Partial<CachedEnvelope> = {}): CachedEnvelope => ({
  uid,
  subject,
  from: [{ name: "Jürgen Müller", address: "juergen@example.org" }],
  to: [{ address: "me@example.com" }],
  date: 1_700_000_000_000 + uid * 1000,
  flags: [],
  ...extra,
});

test("round trip, and nothing readable in the store", async () => {
  const backend = new MemoryBackend();
  const cache = await MailCache.open({ keys: await keys(), accountId: "account-1", backend });
  await cache.putSyncState("Geheime Bewerbung", { uidValidity: 7, uidNext: 10, highestModseq: "123" });
  await cache.putEnvelopes("Geheime Bewerbung", [envelope(1, "Vertrag Firma X", { snippet: "Gehaltsvorstellung" }), envelope(2, "Zweite")]);
  const raw = new TextEncoder().encode("Subject: Vertrag\r\n\r\nGeheim");
  await cache.putBody("Geheime Bewerbung", 1, raw);

  assert.deepEqual(await cache.getSyncState("Geheime Bewerbung"), { uidValidity: 7, uidNext: 10, highestModseq: "123" });
  assert.deepEqual((await cache.getEnvelopes("Geheime Bewerbung")).map((e) => e.uid), [2, 1], "newest first");
  assert.deepEqual(await cache.getBody("Geheime Bewerbung", 1), raw);
  assert.deepEqual(await cache.folders(), ["Geheime Bewerbung"]);

  const dump = [...backend.records].map(([key, value]) => key + new TextDecoder("latin1").decode(value)).join("\n");
  for (const secret of ["Bewerbung", "Vertrag", "Gehalt", "juergen", "Geheim", "account-1"]) assert.ok(!dump.includes(secret), `${secret} is visible`);
});

test("another key reads nothing; swapped records do not decrypt", async () => {
  const backend = new MemoryBackend();
  const cache = await MailCache.open({ keys: await keys(), accountId: "a", backend });
  await cache.putEnvelopes("INBOX", [envelope(1, "one")]);
  await cache.putEnvelopes("Sent", [envelope(2, "two")]);
  const other = await MailCache.open({ keys: await keys("wrong"), accountId: "a", backend });
  assert.deepEqual(await other.getEnvelopes("INBOX"), []);

  // Swap the two folders' records: the slot is bound in as additional data.
  const entries = [...backend.records.entries()];
  const slots = entries.map(([key]) => key);
  const values = entries.map(([, value]) => value);
  values.reverse();
  backend.records.clear();
  slots.forEach((slot, i) => backend.records.set(slot, values[i]));
  const swapped = [...(await cache.getEnvelopes("INBOX")), ...(await cache.getEnvelopes("Sent"))];
  assert.ok(swapped.every((e) => (e.uid === 1 ? e.subject === "one" : e.subject === "two")), "a record never shows up in another slot");
});

test("a new UIDVALIDITY drops the folder's envelopes and bodies", async () => {
  const backend = new MemoryBackend();
  const cache = await MailCache.open({ keys: await keys(), accountId: "a", backend });
  await cache.putSyncState("INBOX", { uidValidity: 1 });
  await cache.putEnvelopes("INBOX", [envelope(5, "old")]);
  await cache.putBody("INBOX", 5, new Uint8Array([1, 2, 3]));
  assert.deepEqual(await cache.putSyncState("INBOX", { uidValidity: 1, uidNext: 6 }), { invalidated: false });
  assert.equal((await cache.getEnvelopes("INBOX")).length, 1);
  assert.deepEqual(await cache.putSyncState("INBOX", { uidValidity: 2 }), { invalidated: true });
  assert.deepEqual(await cache.getEnvelopes("INBOX"), []);
  assert.equal(await cache.getBody("INBOX", 5), undefined);
});

test("flags, removal, clear", async () => {
  const backend = new MemoryBackend();
  const cache = await MailCache.open({ keys: await keys(), accountId: "a", backend });
  const second = await MailCache.open({ keys: await keys(), accountId: "b", backend });
  await second.putEnvelopes("INBOX", [envelope(9, "other account")]);
  await cache.putSyncState("INBOX", { uidValidity: 1 });
  await cache.putEnvelopes("INBOX", [envelope(1, "a"), envelope(2, "b")]);
  await cache.putBody("INBOX", 2, new Uint8Array([9]));
  await cache.updateFlags("INBOX", [{ uid: 1, flags: ["\\Seen"] }]);
  assert.deepEqual((await cache.getEnvelopes("INBOX")).find((e) => e.uid === 1)?.flags, ["\\Seen"]);
  await cache.removeMessages("INBOX", [2]);
  assert.deepEqual((await cache.getEnvelopes("INBOX")).map((e) => e.uid), [1]);
  assert.equal(await cache.getBody("INBOX", 2), undefined);
  await cache.clear();
  assert.deepEqual(await cache.getEnvelopes("INBOX"), []);
  assert.equal((await second.getEnvelopes("INBOX")).length, 1, "only this account's records go");
});

test("local search: every word, case and accents ignored, across folders", async () => {
  const cache = await MailCache.open({ keys: await keys(), accountId: "a", backend: new MemoryBackend() });
  await cache.putEnvelopes("INBOX", [envelope(1, "Angebot Küche", { snippet: "Termin am Montag" }), envelope(2, "Rechnung")]);
  await cache.putEnvelopes("Archiv", [envelope(3, "Kueche alt", { from: [{ address: "kuechen@example.de" }] })]);
  assert.deepEqual((await cache.search("küche montag")).map((h) => h.envelope.uid), [1]);
  assert.deepEqual((await cache.search("KUCHE")).map((h) => h.envelope.uid), [1]);
  assert.deepEqual((await cache.search("muller")).map((h) => h.envelope.uid), [2, 1]);
  assert.deepEqual((await cache.search("kuechen", { folder: "Archiv" })).map((h) => [h.folder, h.envelope.uid]), [["Archiv", 3]]);
  assert.deepEqual(await cache.search("   "), []);
});

test("changes of one list that come at once all stay", async () => {
  const cache = await MailCache.open({ keys: await keys(), accountId: "turns", backend: new MemoryBackend() });
  await cache.putEnvelopes("INBOX", [envelope(1, "one"), envelope(2, "two")]);
  await Promise.all([
    cache.updateFlags("INBOX", [{ uid: 1, flags: ["\\Seen"] }]),
    cache.updateSnippets("INBOX", new Map([[1, "Hallo"], [9, "gone"]])),
    cache.removeMessages("INBOX", [2]),
    cache.putEnvelopes("INBOX", [envelope(3, "three")]),
  ]);
  assert.deepEqual((await cache.getEnvelopes("INBOX")).map((e) => [e.uid, e.flags, e.snippet]), [[3, [], undefined], [1, ["\\Seen"], "Hallo"]]);
});
