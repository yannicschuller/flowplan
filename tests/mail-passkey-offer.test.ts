// The passkey offer of the mail client (modules/mail/mail-app/passkey-offer.ts,
// modules/mail/ui/passkey-offer.tsx): when the offer after a passphrase
// unlock and the lock screen's hint show, "Nicht mehr fragen" per person
// and device, and which devices can unlock with a built-in authenticator.
import { test } from "node:test";
import assert from "node:assert/strict";
import { declinePasskeyOffer, passkeyHintWanted, passkeyOfferDeclined, passkeyOfferWanted, platformKind, platformPasskeyPossible } from "../modules/mail/mail-app/passkey-offer";

test("the offer: only after a passphrase unlock, without a passkey, on a capable device, until declined", () => {
  const base = { offered: true, passkeys: 0, declined: false, possible: true };
  assert.equal(passkeyOfferWanted(base), true);
  assert.equal(passkeyOfferWanted({ ...base, offered: false }), false);
  assert.equal(passkeyOfferWanted({ ...base, passkeys: 1 }), false);
  assert.equal(passkeyOfferWanted({ ...base, declined: true }), false);
  assert.equal(passkeyOfferWanted({ ...base, possible: false }), false);
  assert.equal(passkeyHintWanted({ passkeys: 0, declined: false, possible: true }), true);
  assert.equal(passkeyHintWanted({ passkeys: 2, declined: false, possible: true }), false);
  assert.equal(passkeyHintWanted({ passkeys: 0, declined: true, possible: true }), false);
  assert.equal(passkeyHintWanted({ passkeys: 0, declined: false, possible: false }), false);
});

test("\"Nicht mehr fragen\" is kept per person on this device; broken storage asks again", () => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
  assert.equal(passkeyOfferDeclined(storage, "u1"), false);
  declinePasskeyOffer(storage, "u1");
  assert.equal(passkeyOfferDeclined(storage, "u1"), true);
  assert.equal(passkeyOfferDeclined(storage, "u2"), false);
  const broken = {
    getItem: (): string | null => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("denied");
    },
  };
  assert.equal(passkeyOfferDeclined(broken, "u1"), false);
  assert.doesNotThrow(() => declinePasskeyOffer(broken, "u1"));
  assert.equal(passkeyOfferDeclined(null, "u1"), false);
});

test("the device: a built-in authenticator, and PRF unless the browser says no", async () => {
  const yes = async () => true;
  assert.equal(await platformPasskeyPossible(undefined), false);
  assert.equal(await platformPasskeyPossible({}), false);
  assert.equal(await platformPasskeyPossible({ isUserVerifyingPlatformAuthenticatorAvailable: async () => false }), false);
  const throws = async (): Promise<never> => {
    throw new Error("no");
  };
  assert.equal(await platformPasskeyPossible({ isUserVerifyingPlatformAuthenticatorAvailable: throws }), false);
  assert.equal(await platformPasskeyPossible({ isUserVerifyingPlatformAuthenticatorAvailable: yes }), true);
  assert.equal(await platformPasskeyPossible({ isUserVerifyingPlatformAuthenticatorAvailable: yes, getClientCapabilities: async () => ({ "extension:prf": true }) }), true);
  assert.equal(await platformPasskeyPossible({ isUserVerifyingPlatformAuthenticatorAvailable: yes, getClientCapabilities: async () => ({ "extension:prf": false }) }), false);
  assert.equal(await platformPasskeyPossible({ isUserVerifyingPlatformAuthenticatorAvailable: yes, getClientCapabilities: async () => ({}) }), true);
  // An older browser without the capability list: the authenticator answers.
  assert.equal(await platformPasskeyPossible({ isUserVerifyingPlatformAuthenticatorAvailable: yes, getClientCapabilities: throws }), true);
});

test("the authenticator's name follows the device", () => {
  assert.equal(platformKind("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15"), "apple");
  assert.equal(platformKind("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"), "apple");
  assert.equal(platformKind("Mozilla/5.0 (Windows NT 10.0; Win64; x64)"), "windows");
  assert.equal(platformKind("Mozilla/5.0 (Linux; Android 15; Pixel 9)"), "other");
});
