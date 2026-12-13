// The instance's identity towards the push relay (PROTOCOL.md §1 and §3 of
// flowplan-push): an Ed25519 key pair, created on first use. The public key
// is published at /.well-known/flowplan-push; the private key is stored only
// sealed (modules/platform/secrets.ts, bound to its key id) and never leaves this file.
//
// Rotation (rotatePushIdentity): the new key is listed at once but signs
// only after PUBLISH_DELAY, so a relay (or a cache in between) that still
// holds the document of the last hour knows it by then; the old key stays
// listed for the grace period (default 7 days) and is then deleted. In an
// emergency (`immediate`) the new key signs at once and the old one is
// removed at once.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { and, asc, desc, eq, gt, isNotNull, isNull, lte, ne, notInArray, or } from "drizzle-orm";
import { transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { pushIdentityKeysTable } from "./db-schema/push-identity-keys";
import { openSecret, sealSecret } from "@/modules/platform/secret-box";

export const PUSH_SIGNATURE_CONTEXT = "flowplan-push-v1";
// A little more than the hour a relay may cache the key document.
export const PUBLISH_DELAY = 65 * 60_000;
export const DEFAULT_GRACE = 7 * 24 * 3_600_000;

type KeyRow = { kid: string; public_key: string; private_key: string; created_at: number; active_from: number; retire_at: number | null };

const k = pushIdentityKeysTable;
const KEY_ROW = { kid: k.kid, public_key: k.public_key, private_key: k.private_key, created_at: k.created_at, active_from: k.active_from, retire_at: k.retire_at };
// Not retired at `now`.
const live = (now: number) => or(isNull(k.retire_at), gt(k.retire_at, now));
// The key that signs at `now`: the newest active one.
const signingAt = async (now: number): Promise<KeyRow | undefined> =>
  (await orm
    .select(KEY_ROW)
    .from(k)
    .where(and(lte(k.active_from, now), live(now)))
    .orderBy(desc(k.active_from), desc(k.created_at))
    .limit(1))[0];

const aad = (kid: string) => `push-identity:${kid}`;
// The raw 32-byte public key from a KeyObject.
const rawPublic = (key: KeyObject) => {
  const { x } = key.export({ format: "jwk" });
  if (!x) throw new Error("Missing Ed25519 public key");
  return Buffer.from(x, "base64url");
};
// Key id: the first 96 bits of the public key's SHA-256, base64url.
export const keyId = (publicKey: Buffer) => createHash("sha256").update(publicKey).digest().subarray(0, 12).toString("base64url");

async function insertKey(now: number, activeFrom: number) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pub = rawPublic(publicKey);
  const kid = keyId(pub);
  const pkcs8 = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
  await orm
    .insert(k)
    .values({ kid, public_key: pub.toString("base64url"), private_key: sealSecret(pkcs8, aad(kid)), created_at: now, active_from: activeFrom, retire_at: null });
  return kid;
}

async function purge(now: number) {
  await orm.delete(k).where(and(isNotNull(k.retire_at), lte(k.retire_at, now)));
}

// The key that signs now (newest active one), created on first use.
async function signingRow(now: number): Promise<KeyRow> {
  const pick = async () => await signingAt(now);
  const found = await pick();
  if (found) return found;
  return await transaction(async () => {
    await purge(now);
    const again = await pick();
    if (again) return again;
    await insertKey(now, now);
    return (await pick())!;
  });
}

function privateKeyOf(row: KeyRow): KeyObject {
  return createPrivateKey({ key: Buffer.from(openSecret(row.private_key, aad(row.kid)), "base64"), format: "der", type: "pkcs8" });
}

// The document of /.well-known/flowplan-push: the public keys only.
export async function pushIdentityDocument(now = Date.now()) {
  await signingRow(now);
  await purge(now);
  const keys = await orm.select({ kid: k.kid, public_key: k.public_key }).from(k).where(live(now)).orderBy(asc(k.created_at));
  return { version: 1 as const, keys: keys.map((k) => ({ id: k.kid, alg: "Ed25519" as const, publicKey: k.public_key })) };
}

// The text that is signed (§3): context, instance origin, time, body hash.
export function signatureBase(instance: string, ts: number, body: Uint8Array) {
  return Buffer.from(`${PUSH_SIGNATURE_CONTEXT}\n${instance}\n${ts}\n${createHash("sha256").update(body).digest("hex")}`, "utf8");
}

// The Flowplan-Signature header for exactly these body bytes.
export async function signRelayRequest(instance: string, body: Uint8Array, now = Date.now()) {
  let row = await signingRow(now);
  let key: KeyObject;
  try {
    key = privateKeyOf(row);
  } catch {
    // The secrets key changed and the stored key cannot be opened any more:
    // it is useless, so it goes and a new one takes over (the relay re-fetches
    // the document on an unknown key id).
    console.warn("push relay: the instance signing key could not be decrypted; a new one was created");
    await transaction(async () => {
      await orm.delete(k).where(eq(k.kid, row.kid));
      await insertKey(now, now);
    });
    row = await signingRow(now);
    key = privateKeyOf(row);
  }
  const ts = Math.floor(now / 1000);
  const sig = sign(null, signatureBase(instance, ts, body), key).toString("base64url");
  return { header: `kid=${row.kid}, ts=${ts}, sig=${sig}`, kid: row.kid, ts };
}

// A new signing key; see the top of the file. Returns the key ids.
export async function rotatePushIdentity(options: { immediate?: boolean; graceMs?: number } = {}, now = Date.now()) {
  const grace = Math.max(0, Math.min(options.graceMs ?? DEFAULT_GRACE, 90 * 24 * 3_600_000));
  return await transaction(async () => {
    await purge(now);
    // The key that signs now (it may already be retiring after an earlier rotation).
    const previous = await signingAt(now);
    if (options.immediate || !previous) {
      // Every older key goes now (a key that may have leaked).
      await orm.delete(k);
      const kid = await insertKey(now, now);
      return { kid, activeFrom: now, retired: previous?.kid ?? null, retiredAt: previous ? now : null };
    }
    // Keys still waiting from an earlier rotation are replaced.
    await orm.delete(k).where(gt(k.active_from, now));
    const activeFrom = now + PUBLISH_DELAY;
    const kid = await insertKey(now, activeFrom);
    const retiredAt = activeFrom + grace;
    // Older keys end with the grace period at the latest.
    await orm.update(k).set({ retire_at: retiredAt }).where(and(ne(k.kid, kid), live(retiredAt)));
    // The document stays small (a relay accepts at most 10 keys): the new
    // key, the one signing now and at most three before them.
    const kept = [kid, previous.kid];
    await orm
      .delete(k)
      .where(
        and(
          notInArray(k.kid, kept),
          notInArray(k.kid, orm.select({ kid: k.kid }).from(k).where(notInArray(k.kid, kept)).orderBy(desc(k.created_at)).limit(3)),
        ),
      );
    return { kid, activeFrom, retired: previous.kid, retiredAt };
  });
}

// For the administration: which keys exist and when they sign or end.
export async function pushIdentityStatus(now = Date.now()) {
  await signingRow(now);
  await purge(now);
  const signing = (await signingRow(now)).kid;
  return (await orm
    .select({ kid: k.kid, created_at: k.created_at, active_from: k.active_from, retire_at: k.retire_at })
    .from(k)
    .orderBy(asc(k.created_at))).map((k) => ({ id: k.kid, createdAt: k.created_at, activeFrom: k.active_from, retireAt: k.retire_at, signing: k.kid === signing }));
}

// Public keys as KeyObjects (tests, verification of own signatures).
export function publicKeyObject(base64url: string) {
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: base64url }, format: "jwk" });
}
