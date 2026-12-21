// "Nächstes Mal mit Touch ID entsperren?" (docs/specs/mail.md, part 3): the
// offer after unlocking the mail vault with the passphrase or the recovery
// key, and the quiet hint on the lock screen, both only while no passkey
// unlocks the vault and this device has a built-in authenticator (Touch ID,
// Face ID, Windows Hello, a fingerprint). "Nicht mehr fragen" is kept on
// this device per person. Pure (storage and browser passed in), for
// tests/mail-app.test.ts.

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;
const key = (userId: string) => `flowplan-mail-passkey-offer:${userId}`;

export function passkeyOfferDeclined(storage: Storage | null, userId: string): boolean {
  try {
    return storage?.getItem(key(userId)) === "never";
  } catch {
    return false;
  }
}

export function declinePasskeyOffer(storage: Storage | null, userId: string) {
  try {
    storage?.setItem(key(userId), "never");
  } catch {
    // Private mode or full storage: asked again after the next unlock.
  }
}

// The offer after an unlock: asked for by that unlock, no passkey yet, not
// declined, and the device can do it.
export function passkeyOfferWanted(state: { offered: boolean; passkeys: number; declined: boolean; possible: boolean }): boolean {
  return state.offered && state.passkeys === 0 && !state.declined && state.possible;
}

// The hint on the lock screen: the same, without an unlock to follow.
export function passkeyHintWanted(state: { passkeys: number; declined: boolean; possible: boolean }): boolean {
  return state.passkeys === 0 && !state.declined && state.possible;
}

type PublicKeyCredentialStatics = {
  isUserVerifyingPlatformAuthenticatorAvailable?: () => Promise<boolean>;
  getClientCapabilities?: () => Promise<Record<string, boolean | undefined>>;
};

// Whether this browser has a built-in authenticator that verifies the
// person (Touch ID, Windows Hello …). A browser that says it lacks the PRF
// extension counts as unable; one that does not say is tried, and a missing
// PRF result then gives "prf-unsupported".
export async function platformPasskeyPossible(credential: PublicKeyCredentialStatics | undefined | null): Promise<boolean> {
  if (!credential || typeof credential.isUserVerifyingPlatformAuthenticatorAvailable !== "function") return false;
  try {
    if (!(await credential.isUserVerifyingPlatformAuthenticatorAvailable())) return false;
  } catch {
    return false;
  }
  try {
    const capabilities = await credential.getClientCapabilities?.();
    if (capabilities && capabilities["extension:prf"] === false) return false;
  } catch {
    // An older browser: the authenticator answers.
  }
  return true;
}

// The name of the built-in authenticator in the texts.
export type PlatformKind = "apple" | "windows" | "other";
export function platformKind(userAgent: string): PlatformKind {
  if (/Macintosh|Mac OS X|iPhone|iPad|iPod/i.test(userAgent)) return "apple";
  if (/Windows/i.test(userAgent)) return "windows";
  return "other";
}
