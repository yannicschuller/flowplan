// The Marketplace's signature under a Flowlet (#1318, docs/specs/flowlets.md
// "Marketplace"). A package from there is a file that went through a browser
// and may come from anyone, so nothing in it counts but this: Ed25519 over
//
//   flowplan-flowlet/1\n<slug>\n<version>\n<hash>\n<publisher>
//
// – the package's address there, its version number, the hash of the
// bundle's files (bundleHash in modules/flowlets/flowlet-bundle.ts) and the publisher's
// handle. The first line keeps a signature made for anything else from
// counting here; no field can hold a line break, so a message reads in
// exactly one way.
//
// The public keys are in FLOWPLAN_MARKETPLACE_KEYS (it replaces the
// built-in list): SPKI DER as base64, several separated by commas while a
// key is being replaced. Without a usable key nothing can be installed from
// a package: closed, not open. The private key is only in the
// Marketplace's own environment.
import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";
import { z } from "zod";

// The Marketplace's own public keys (gallery.flowplan.org).
const BUILT_IN_KEYS: string[] = ["MCowBQYDK2VwAyEAMDtZnOXSPncKBMvTY6uYDGHDF8Hui/j1Ig3/Hm5lLvo="];

export const signedSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]{1,80}$/),
  version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  publisher: z.string().regex(/^[a-z0-9_-]{1,80}$/),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
});
export type Signed = z.infer<typeof signedSchema>;
// What a stored version keeps of it (plugin_versions.signature).
export type StoredSignature = Omit<Signed, "hash"> & { key: string; signature: string };

export const signedMessage = (s: Signed) => Buffer.from(["flowplan-flowlet/1", s.slug, s.version, s.hash, s.publisher].join("\n"));

const DER_BYTES = 44; // SPKI of an Ed25519 key
export function marketplaceKeys(raw: string | undefined = process.env.FLOWPLAN_MARKETPLACE_KEYS): Map<string, KeyObject> {
  const value = (raw ?? "").trim();
  const list = value ? value.split(/[\s,]+/).filter(Boolean) : BUILT_IN_KEYS;
  const keys = new Map<string, KeyObject>();
  for (const text of list) {
    try {
      const der = Buffer.from(text, "base64");
      if (der.length !== DER_BYTES) continue;
      const key = createPublicKey({ key: der, format: "der", type: "spki" });
      if (key.asymmetricKeyType !== "ed25519") continue;
      keys.set(createHash("sha256").update(der).digest("hex").slice(0, 16), key);
    } catch {}
  }
  return keys;
}

export type SignatureProblem = "no-keys" | "unsigned" | "unknown-key" | "invalid";
export const SIGNATURE_PROBLEMS = {
  "no-keys": "Diese Instanz kennt keinen Schlüssel des Marketplace und übernimmt deshalb keine Flowlets von dort.",
  unsigned: "Dieses Flowlet ist nicht vom Marketplace signiert und lässt sich nicht installieren.",
  "unknown-key": "Dieses Flowlet ist mit einem Schlüssel signiert, den diese Instanz nicht kennt.",
  invalid: "Die Signatur des Marketplace passt nicht zu diesem Flowlet. Es wird nicht installiert.",
} satisfies Record<SignatureProblem, string>;

const claimSchema = z.object({ hash: z.string().max(64), key: z.string().regex(/^[0-9a-f]{16}$/), signature: z.string().regex(/^[A-Za-z0-9+/]{86}==$/) });
// Does a package's template.json carry a signature for exactly these files?
// `hash` is the one computed here from the files, never the one it names.
export function verifyFlowlet(
  manifest: { author?: { handle?: unknown } | null; marketplace?: { slug?: unknown; version?: unknown; flowlet?: unknown } | null },
  hash: string,
  keys = marketplaceKeys(),
): { ok: true; signed: Signed; stored: StoredSignature } | { ok: false; problem: SignatureProblem } {
  if (!keys.size) return { ok: false, problem: "no-keys" };
  if (!manifest.marketplace?.flowlet) return { ok: false, problem: "unsigned" };
  const claim = claimSchema.safeParse(manifest.marketplace.flowlet);
  const signed = signedSchema.safeParse({ slug: manifest.marketplace.slug, version: manifest.marketplace.version, publisher: manifest.author?.handle, hash });
  if (!claim.success || !signed.success || claim.data.hash !== hash) return { ok: false, problem: "invalid" };
  const key = keys.get(claim.data.key);
  if (!key) return { ok: false, problem: "unknown-key" };
  if (!verify(null, signedMessage(signed.data), key, Buffer.from(claim.data.signature, "base64"))) return { ok: false, problem: "invalid" };
  const { slug, version, publisher } = signed.data;
  return { ok: true, signed: signed.data, stored: { slug, version, publisher, key: claim.data.key, signature: claim.data.signature } };
}

const originSchema = signedSchema.omit({ hash: true });
export type FlowletOrigin = z.infer<typeof originSchema>;
// Where a stored version, or a Flowlet (plugins.marketplace: the newest
// package version it ever had), came from; null: not from the Marketplace.
export function flowletOrigin(json: string | null | undefined): FlowletOrigin | null {
  if (!json) return null;
  try {
    return originSchema.parse(JSON.parse(json));
  } catch {
    return null;
  }
}
