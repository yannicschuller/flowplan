// WOPI proof keys (#1664): whether a request really comes from the office
// server. It signs the access token, the address it asks and the time with
// its private key; the public keys – the current and the one before – are in
// its discovery (modules/office/office-server.ts). Written after Microsoft's
// "Verifying that requests originate from the WOPI client by using proof
// keys" (Office-Online-Test-Tools-and-Documentation, scenarios/proofkeys.rst).
import { createPublicKey, verify, type KeyObject } from "node:crypto";

export type ProofKeys = { current: KeyObject; old: KeyObject | null };
// "Ensure that the X-WOPI-TimeStamp header is no more than 20 minutes old."
export const PROOF_MAX_AGE_MS = 20 * 60_000;

// X-WOPI-TimeStamp counts 100-nanosecond steps since the year 1.
const EPOCH_TICKS = 621_355_968_000_000_000n;
export const ticksOf = (ms: number) => BigInt(Math.trunc(ms)) * 10_000n + EPOCH_TICKS;
export const msOfTicks = (ticks: bigint) => Number((ticks - EPOCH_TICKS) / 10_000n);

// Modulus and exponent as the discovery gives them (base64, big endian).
export function proofKey(modulus: string | undefined, exponent: string | undefined): KeyObject | null {
  if (!modulus || !exponent) return null;
  const url = (value: string) => Buffer.from(value, "base64").toString("base64url");
  try {
    const key = createPublicKey({ key: { kty: "RSA", n: url(modulus), e: url(exponent) }, format: "jwk" });
    return (key.asymmetricKeyDetails?.modulusLength ?? 0) >= 1024 ? key : null;
  } catch {
    return null;
  }
}

// What is signed: each part behind its length (4 bytes, big endian); the
// address in capitals, the time as 8 bytes.
export function proofBytes(token: string, url: string, ticks: bigint) {
  const part = (data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    return [length, data];
  };
  const time = Buffer.alloc(8);
  time.writeBigInt64BE(ticks);
  return Buffer.concat([...part(Buffer.from(token, "utf8")), ...part(Buffer.from(url.toUpperCase(), "utf8")), ...part(time)]);
}

export type Proof = { token: string; url: string; timestamp: string | null; proof: string | null; proofOld: string | null };
export function proofValid(keys: ProofKeys, given: Proof, now = Date.now()): boolean {
  if (!given.proof || !given.timestamp || !/^\d{1,19}$/.test(given.timestamp)) return false;
  const ticks = BigInt(given.timestamp);
  if (ticks > 0x7fffffffffffffffn) return false;
  // Nor one from the future: a clock that far off is not to be trusted.
  if (Math.abs(now - msOfTicks(ticks)) > PROOF_MAX_AGE_MS) return false;
  const data = proofBytes(given.token, given.url, ticks);
  const signed = (key: KeyObject | null, signature: string | null) => {
    if (!key || !signature) return false;
    try {
      return verify("RSA-SHA256", data, key, Buffer.from(signature, "base64"));
    } catch {
      return false;
    }
  };
  // While the keys rotate: the office server may already sign with a key
  // this server has not read yet, or still with the one before.
  return signed(keys.current, given.proof) || signed(keys.current, given.proofOld) || signed(keys.old, given.proof);
}
