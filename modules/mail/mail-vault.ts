// The mail vault's cryptography (docs/specs/mail.md "Vault"), shared by the
// browser and the tests – WebCrypto only, nothing of Node.js. The server
// stores what this produces (modules/mail/mail-vault-server.ts) and never sees a key
// or a plaintext.
//
// One random 256-bit vault key encrypts the vault's contents (the person's
// mail accounts with their passwords and OAuth refresh tokens, as JSON) and
// is the root of the device cache's key. The vault key is stored only
// wrapped:
//   passphrase  the person's own mail passphrase (not the sign-in password):
//               PBKDF2-SHA256, 600 000 iterations, 16-byte salt → AES-256-GCM,
//               as the keys of encrypted spaces (modules/auth/e2ee.ts);
//   recovery    a 256-bit recovery key shown once (52 base32 characters, the
//               format of modules/auth/e2ee.ts): HKDF-SHA256 → AES-256-GCM;
//   prf         optional, per passkey: the output of the WebAuthn PRF
//               extension for that credential and a stored salt: HKDF-SHA256
//               → AES-256-GCM, so a passkey can unlock instead of typing.
//   devices     optional, per iPhone/iPad/Android app (whose web view has no
//               WebAuthn): a random 256-bit secret the app keeps behind Face
//               ID, Touch ID or the fingerprint (modules/ui/app-biometric.ts, slot
//               "mail"): HKDF-SHA256 → AES-256-GCM like the PRF wraps.
//               Removing the entry from the vault revokes that app.
// The wraps and the blobs carry their own associated data, apart from the
// encrypted spaces' ("flowplan:mail:…"), so nothing can be moved between the
// two. The vault is not bound to the account id: merging two accounts moves
// it along (modules/auth/account-merge.ts), and a vault moved to someone else is
// useless without its passphrase anyway.
import {
  DecryptError,
  formatRecoveryKey,
  fromBase64,
  parseRecoveryKey,
  PBKDF2_ITERATIONS,
  generateKeyPair,
  importPrivateKey,
  openKey,
  randomBytes,
  RECOVERY_BYTES,
  sealKey,
  toBase64,
  type PassphraseWrap,
  type RecoveryWrap,
  type SealedKey,
} from "@/modules/auth/e2ee";
import { parsedJson, type JsonValue } from "@/modules/shared/json-value";
import { ownBuffer } from "./bytes";

export { DecryptError };
export const MAIL_VAULT_FORMAT = 1;
// What the server stores at most per person (all fields together, as
// text): far more than a list of accounts needs.
export const MAIL_VAULT_MAX_BYTES = 256 * 1024;
// Passkeys that may unlock the vault.
export const MAIL_VAULT_MAX_PRF = 10;
export const MAIL_PASSPHRASE_MIN = 10;
// Apps that may unlock the vault with their biometrics.
export const MAIL_VAULT_MAX_DEVICES = 10;

export type VaultPrfWrap = {
  // The WebAuthn credential id (base64url) whose PRF output unwraps.
  credentialId: string;
  // The PRF input ("salt" of the extension's eval.first), base64.
  input: string;
  wrap: RecoveryWrap;
};
// An app that unlocks with its biometrics: a random id, a label to tell it
// apart ("Flowplan app · iPhone"), when it was added, and the vault key
// wrapped with the secret the app keeps.
export type VaultDeviceWrap = { id: string; label: string; createdAt: number; wrap: RecoveryWrap };
export type VaultData = { alg: "AES-256-GCM"; v: number; iv: string; ct: string };
// What the browser sends with PUT /api/mail/vault (and GET returns, with
// `version` and `updatedAt`).
// The vault's key pair for shared mailboxes (docs/specs/mail.md "Shared
// mailboxes"): the X25519 public key in the clear (others seal mailbox keys
// for it), the private key (PKCS#8) encrypted with the vault key. Vaults
// made before shared mailboxes have none; the browser adds one at the next
// unlock (ensureIdentity).
export type VaultIdentity = { publicKey: string; privateKey: VaultData };
// devices: left out by builds from before (the server keeps the stored ones).
export type VaultBody = { format: number; passphrase: PassphraseWrap; recovery: RecoveryWrap; prf: VaultPrfWrap[]; devices?: VaultDeviceWrap[]; data: VaultData; identity?: VaultIdentity };
export type StoredVault = VaultBody & { version: number; updatedAt: number };
// The unlocked key, only ever in the browser's memory.
export type VaultKey = { raw: Uint8Array; key: CryptoKey };

const KEY_AAD = "flowplan:mail:vault-key:v1";
const DATA_AAD = "flowplan:mail:vault-data:v1";
const RECOVERY_INFO = "flowplan mail recovery v1";
const PRF_INFO = "flowplan mail prf v1";
const DEVICE_INFO = "flowplan mail app device v1";
const CACHE_INFO = "flowplan mail device-cache v1";
const PRIVATE_AAD = "flowplan:mail:private-key:v1";
const IV_BYTES = 12;

const subtle = () => {
  const value = globalThis.crypto?.subtle;
  if (!value) throw new Error("WebCrypto is not available.");
  return value;
};
const encoder = new TextEncoder(),
  decoder = new TextDecoder();
const utf8 = (text: string) => encoder.encode(text);
const buffer = ownBuffer;

async function aesKey(raw: Uint8Array) {
  return subtle().importKey("raw", buffer(raw), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}
async function seal(key: CryptoKey, plain: Uint8Array, aad: string) {
  const iv = randomBytes(IV_BYTES);
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv, additionalData: utf8(aad) }, key, buffer(plain)));
  return { iv: toBase64(iv), ct: toBase64(ct) };
}
async function open(key: CryptoKey, iv: string, ct: string, aad: string) {
  try {
    return new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv: fromBase64(iv), additionalData: utf8(aad) }, key, fromBase64(ct)));
  } catch {
    throw new DecryptError();
  }
}
async function passphraseKey(passphrase: string, salt: Uint8Array, iterations: number) {
  const base = await subtle().importKey("raw", utf8(passphrase.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return subtle().deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: buffer(salt), iterations }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function hkdfKey(secret: Uint8Array, salt: Uint8Array, info: string, usages: KeyUsage[] = ["encrypt", "decrypt"]) {
  const base = await subtle().importKey("raw", buffer(secret), "HKDF", false, ["deriveKey"]);
  return subtle().deriveKey({ name: "HKDF", hash: "SHA-256", salt: buffer(salt), info: utf8(info) }, base, { name: "AES-GCM", length: 256 }, false, usages);
}

async function vaultKey(raw: Uint8Array): Promise<VaultKey> {
  return { raw: new Uint8Array(raw), key: await aesKey(raw) };
}

// ---- Wraps of the vault key ----

export async function wrapWithPassphrase(key: VaultKey, passphrase: string, iterations = PBKDF2_ITERATIONS): Promise<PassphraseWrap> {
  const salt = randomBytes(16);
  const { iv, ct } = await seal(await passphraseKey(passphrase, salt, iterations), key.raw, KEY_AAD);
  return { alg: "PBKDF2-SHA256/AES-256-GCM", v: MAIL_VAULT_FORMAT, salt: toBase64(salt), iterations, iv, ct };
}
async function wrapWithSecret(key: VaultKey, secret: Uint8Array, info: string): Promise<RecoveryWrap> {
  const salt = randomBytes(16);
  const { iv, ct } = await seal(await hkdfKey(secret, salt, info), key.raw, KEY_AAD);
  return { alg: "HKDF-SHA256/AES-256-GCM", v: MAIL_VAULT_FORMAT, salt: toBase64(salt), iv, ct };
}
async function unwrapWithSecret(wrap: RecoveryWrap, secret: Uint8Array, info: string) {
  return vaultKey(await open(await hkdfKey(secret, fromBase64(wrap.salt), info), wrap.iv, wrap.ct, KEY_AAD));
}

// ---- Contents ----

export async function encryptVault(key: VaultKey, contents: JsonValue): Promise<VaultData> {
  const { iv, ct } = await seal(key.key, utf8(JSON.stringify(contents)), DATA_AAD);
  return { alg: "AES-256-GCM", v: MAIL_VAULT_FORMAT, iv, ct };
}
export async function decryptVault(key: VaultKey, data: VaultData): Promise<JsonValue> {
  return parsedJson.parse(JSON.parse(decoder.decode(await open(key.key, data.iv, data.ct, DATA_AAD))));
}

// ---- Setting up and unlocking ----

// A new vault: the key, the body to PUT (baseVersion null) and the recovery
// key to show once (download / print / copy, like encrypted spaces).
export async function createVault(passphrase: string, contents: JsonValue, iterations = PBKDF2_ITERATIONS) {
  if (passphrase.normalize("NFC").length < MAIL_PASSPHRASE_MIN) throw new Error(`The passphrase needs at least ${MAIL_PASSPHRASE_MIN} characters.`);
  const key = await vaultKey(randomBytes(32));
  const recovery = randomBytes(RECOVERY_BYTES);
  const body: VaultBody = {
    format: MAIL_VAULT_FORMAT,
    passphrase: await wrapWithPassphrase(key, passphrase, iterations),
    recovery: await wrapWithSecret(key, recovery, RECOVERY_INFO),
    prf: [],
    devices: [],
    data: await encryptVault(key, contents),
  };
  return { key, body, recoveryKey: formatRecoveryKey(recovery) };
}
export async function unlockWithPassphrase(body: Pick<VaultBody, "passphrase">, passphrase: string) {
  const wrap = body.passphrase;
  if (wrap.iterations < 100_000) throw new DecryptError();
  return vaultKey(await open(await passphraseKey(passphrase, fromBase64(wrap.salt), wrap.iterations), wrap.iv, wrap.ct, KEY_AAD));
}
// The recovery key as the person types it (spaces, dashes and case do not
// matter); a malformed one fails like a wrong one.
export async function unlockWithRecovery(body: Pick<VaultBody, "recovery">, recoveryKey: string) {
  const bytes = parseRecoveryKey(recoveryKey);
  if (!bytes) throw new DecryptError();
  return unwrapWithSecret(body.recovery, bytes, RECOVERY_INFO);
}
// A passkey's PRF output for the input stored with its wrap (`prfInput`).
export async function unlockWithPrf(body: Pick<VaultBody, "prf">, credentialId: string, prfOutput: Uint8Array) {
  const entry = body.prf.find((p) => p.credentialId === credentialId);
  if (!entry) throw new DecryptError();
  return unwrapWithSecret(entry.wrap, prfOutput, PRF_INFO);
}
// The PRF input to ask the authenticator with (navigator.credentials.get,
// extensions.prf.eval.first) for a credential that already unlocks; for a
// new one, newPrfInput().
export const prfInput = (body: Pick<VaultBody, "prf">, credentialId: string) => {
  const entry = body.prf.find((p) => p.credentialId === credentialId);
  return entry ? fromBase64(entry.input) : null;
};
export const newPrfInput = () => randomBytes(32);

// ---- Changes (each returns the body to PUT) ----

export async function sealContents(body: VaultBody, key: VaultKey, contents: JsonValue): Promise<VaultBody> {
  return { ...body, data: await encryptVault(key, contents) };
}
export async function changePassphrase(body: VaultBody, key: VaultKey, passphrase: string, iterations = PBKDF2_ITERATIONS): Promise<VaultBody> {
  if (passphrase.normalize("NFC").length < MAIL_PASSPHRASE_MIN) throw new Error(`The passphrase needs at least ${MAIL_PASSPHRASE_MIN} characters.`);
  return { ...body, passphrase: await wrapWithPassphrase(key, passphrase, iterations) };
}
// A new recovery key; the old one no longer unlocks.
export async function renewRecovery(body: VaultBody, key: VaultKey) {
  const recovery = randomBytes(RECOVERY_BYTES);
  return { body: { ...body, recovery: await wrapWithSecret(key, recovery, RECOVERY_INFO) }, recoveryKey: formatRecoveryKey(recovery) };
}
// Lets a passkey unlock: its credential id, the PRF input used and the PRF
// output the authenticator gave for it. Replaces an earlier wrap of the same
// credential.
export async function addPrf(body: VaultBody, key: VaultKey, credentialId: string, input: Uint8Array, prfOutput: Uint8Array): Promise<VaultBody> {
  const rest = body.prf.filter((p) => p.credentialId !== credentialId);
  if (rest.length >= MAIL_VAULT_MAX_PRF) throw new Error(`At most ${MAIL_VAULT_MAX_PRF} passkeys can unlock the mail vault.`);
  return { ...body, prf: [...rest, { credentialId, input: toBase64(input), wrap: await wrapWithSecret(key, prfOutput, PRF_INFO) }] };
}
export const removePrf = (body: VaultBody, credentialId: string): VaultBody => ({ ...body, prf: body.prf.filter((p) => p.credentialId !== credentialId) });

// ---- Apps with biometrics (iPhone, iPad, Android) ----

// Lets an app unlock: `secret` is the 32 random bytes it keeps behind its
// biometrics. Returns the body to PUT and the new entry's id.
export async function addDevice(body: VaultBody, key: VaultKey, secret: Uint8Array, label: string, now = Date.now()): Promise<{ body: VaultBody; id: string }> {
  if (secret.length !== 32) throw new Error("The device secret has 32 bytes.");
  const devices = body.devices ?? [];
  if (devices.length >= MAIL_VAULT_MAX_DEVICES) throw new Error(`At most ${MAIL_VAULT_MAX_DEVICES} apps can unlock the mail vault.`);
  const id = toBase64(randomBytes(16)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const entry: VaultDeviceWrap = { id, label: label.slice(0, 100), createdAt: now, wrap: await wrapWithSecret(key, secret, DEVICE_INFO) };
  return { body: { ...body, devices: [...devices, entry] }, id };
}
// The app's secret opens the entry made for it (the app does not need to
// know which one); none: removed from the vault, revoked.
export async function unlockWithDevice(body: Pick<VaultBody, "devices">, secret: Uint8Array): Promise<{ key: VaultKey; id: string }> {
  for (const entry of body.devices ?? []) {
    try {
      return { key: await unwrapWithSecret(entry.wrap, secret, DEVICE_INFO), id: entry.id };
    } catch {
      // another app's entry
    }
  }
  throw new DecryptError();
}
export const removeDevice = (body: VaultBody, id: string): VaultBody => ({ ...body, devices: (body.devices ?? []).filter((d) => d.id !== id) });

// ---- The vault's key pair (shared mailboxes) ----

// A new key pair for this vault: the identity to store with the body, the
// private key for this session.
export async function createIdentity(key: VaultKey): Promise<{ identity: VaultIdentity; privateKey: CryptoKey }> {
  const pair = await generateKeyPair();
  const { iv, ct } = await seal(key.key, pair.pkcs8, PRIVATE_AAD);
  const privateKey = await importPrivateKey(pair.pkcs8);
  pair.pkcs8.fill(0);
  return { identity: { publicKey: pair.publicKey, privateKey: { alg: "AES-256-GCM", v: MAIL_VAULT_FORMAT, iv, ct } }, privateKey };
}
export async function openIdentity(key: VaultKey, identity: VaultIdentity): Promise<CryptoKey> {
  const pkcs8 = await open(key.key, identity.privateKey.iv, identity.privateKey.ct, PRIVATE_AAD);
  try {
    return await importPrivateKey(pkcs8);
  } finally {
    pkcs8.fill(0);
  }
}
// The body with a key pair: unchanged when it has one, else with a new one
// (the migration of vaults made before shared mailboxes).
export async function ensureIdentity(body: VaultBody, key: VaultKey): Promise<{ body: VaultBody; privateKey: CryptoKey; added: boolean }> {
  if (body.identity) return { body, privateKey: await openIdentity(key, body.identity), added: false };
  const created = await createIdentity(key);
  return { body: { ...body, identity: created.identity }, privateKey: created.privateKey, added: true };
}

// ---- Shared mailboxes ----
//
// A shared mailbox has its own random 256-bit mailbox key. It encrypts the
// account (host, user name, password or refresh token, signature) and is
// sealed for each person with access, to the public key of their vault
// (X25519 + HKDF + AES-GCM, modules/auth/e2ee.ts sealKey). The context names the
// mailbox and the key version, not the person, so an account merge keeps
// a sealed key usable (the recipient is fixed by the public key anyway).
export type MailboxKey = { version: number; raw: Uint8Array; key: CryptoKey };
export const shareKeyContext = (shareId: string, version: number) => `flowplan:mail:share-key:v1:${shareId}:${version}`;
const shareDataAad = (shareId: string, version: number) => `flowplan:mail:share-data:v1:${shareId}:${version}`;

export async function newMailboxKey(version: number): Promise<MailboxKey> {
  const raw = randomBytes(32);
  return { version, raw, key: await aesKey(raw) };
}
export async function sealMailboxKey(mailboxKey: MailboxKey, publicKey: string, shareId: string): Promise<SealedKey> {
  return sealKey(mailboxKey.raw, publicKey, shareKeyContext(shareId, mailboxKey.version));
}
export async function openMailboxKey(sealed: SealedKey, privateKey: CryptoKey, shareId: string, version: number): Promise<MailboxKey> {
  const raw = await openKey(sealed, privateKey, shareKeyContext(shareId, version));
  return { version, raw, key: await aesKey(raw) };
}
// The account, bound to the mailbox and the key version.
export async function encryptShare(mailboxKey: MailboxKey, shareId: string, contents: JsonValue): Promise<VaultData> {
  const { iv, ct } = await seal(mailboxKey.key, utf8(JSON.stringify(contents)), shareDataAad(shareId, mailboxKey.version));
  return { alg: "AES-256-GCM", v: MAIL_VAULT_FORMAT, iv, ct };
}
export async function decryptShare(mailboxKey: MailboxKey, shareId: string, data: VaultData): Promise<JsonValue> {
  return parsedJson.parse(JSON.parse(decoder.decode(await open(mailboxKey.key, data.iv, data.ct, shareDataAad(shareId, mailboxKey.version)))));
}
// The team inbox of a shared mailbox (modules/mail/mail-app/team-inbox.ts): its own
// associated data, so it can never be taken for the account or the other
// way round.
const shareInboxAad = (shareId: string, version: number) => `flowplan:mail:share-inbox:v1:${shareId}:${version}`;
export async function encryptShareInbox(mailboxKey: MailboxKey, shareId: string, contents: JsonValue): Promise<VaultData> {
  const { iv, ct } = await seal(mailboxKey.key, utf8(JSON.stringify(contents)), shareInboxAad(shareId, mailboxKey.version));
  return { alg: "AES-256-GCM", v: MAIL_VAULT_FORMAT, iv, ct };
}
export async function decryptShareInbox(mailboxKey: MailboxKey, shareId: string, data: VaultData): Promise<JsonValue> {
  return parsedJson.parse(JSON.parse(decoder.decode(await open(mailboxKey.key, data.iv, data.ct, shareInboxAad(shareId, mailboxKey.version)))));
}

// ---- The device cache ----

// The key of the encrypted mail cache on this device (IndexedDB): derived
// from the vault key, so unlocking the vault unlocks the cache and nothing
// else needs storing. `scope` separates caches (e.g. per mail account id).
// The associated data of each cached record should name what it is
// (mailCacheContext).
export async function deriveCacheKey(key: VaultKey, scope = ""): Promise<CryptoKey> {
  return hkdfKey(key.raw, utf8(`flowplan:mail:cache-salt:v1:${scope}`), CACHE_INFO);
}
export const mailCacheContext = (accountId: string, kind: string, id: string) => `flowplan:mail:cache:v1:${accountId}:${kind}:${id}`;
export async function encryptCached(cacheKey: CryptoKey, plain: Uint8Array, context: string) {
  const iv = randomBytes(IV_BYTES);
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv, additionalData: utf8(context) }, cacheKey, buffer(plain)));
  const out = new Uint8Array(1 + IV_BYTES + ct.length);
  out[0] = MAIL_VAULT_FORMAT;
  out.set(iv, 1);
  out.set(ct, 1 + IV_BYTES);
  return out;
}
export async function decryptCached(cacheKey: CryptoKey, data: Uint8Array, context: string) {
  if (data.length < 1 + IV_BYTES + 16 || data[0] !== MAIL_VAULT_FORMAT) throw new DecryptError();
  try {
    return new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv: buffer(data.subarray(1, 1 + IV_BYTES)), additionalData: utf8(context) }, cacheKey, buffer(data.subarray(1 + IV_BYTES))));
  } catch {
    throw new DecryptError();
  }
}

// The size the server counts for a body (modules/mail/mail-vault-server.ts): the
// JSON text of its fields.
export const vaultBodyBytes = (body: VaultBody) => utf8(JSON.stringify(body)).length;
