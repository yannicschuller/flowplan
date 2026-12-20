// The mail vault's storage (docs/specs/mail.md "Vault"): one row per person
// in mail_vault, holding only what the browser encrypted (modules/mail/mail-vault.ts)
// – the wrapped vault key (passphrase, recovery key, passkeys) and the
// encrypted account list. The server checks shapes and sizes, keeps
// versions apart (a write must name the version it started from) and never
// sees a key or a plaintext; nothing here can decrypt.
//
// GET    /api/mail/vault  → { vault: StoredVault | null }
// PUT    /api/mail/vault  { baseVersion: number | null, ...VaultBody }
//                          → { version, updatedAt }; 409 { error, version }
//                          when the stored version is another one (null:
//                          none stored); 413 above MAIL_VAULT_MAX_BYTES
// DELETE /api/mail/vault  → { deleted: boolean } (reset: forgotten
//                          passphrase and recovery key – the accounts are
//                          added again)
// Only with the session cookie, while the mail client is on
// (modules/mail/mail-client-config.ts requireMailClient).
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { one, run } from "@/modules/platform/db";
import { MAIL_VAULT_FORMAT, MAIL_VAULT_MAX_BYTES, MAIL_VAULT_MAX_PRF, type StoredVault, type VaultBody } from "./mail-vault";
import type { Identity } from "@/modules/shared/types";

const b64 = (max: number) => z.string().max(max).regex(/^[A-Za-z0-9+/]*={0,2}$/);
const passphraseWrap = z
  .object({
    alg: z.literal("PBKDF2-SHA256/AES-256-GCM"),
    v: z.number().int().min(1).max(10),
    salt: b64(64),
    iterations: z.number().int().min(600_000).max(10_000_000),
    iv: b64(32),
    ct: b64(128),
  })
  .strict();
const secretWrap = z.object({ alg: z.literal("HKDF-SHA256/AES-256-GCM"), v: z.number().int().min(1).max(10), salt: b64(64), iv: b64(32), ct: b64(128) }).strict();
const prfWrap = z
  .object({
    credentialId: z.string().min(1).max(1400).regex(/^[A-Za-z0-9_-]+$/),
    input: b64(64),
    wrap: secretWrap,
  })
  .strict();
const vaultData = z.object({ alg: z.literal("AES-256-GCM"), v: z.number().int().min(1).max(10), iv: b64(32), ct: b64(MAIL_VAULT_MAX_BYTES) }).strict();
export const vaultBodySchema = z
  .object({
    format: z.literal(MAIL_VAULT_FORMAT),
    passphrase: passphraseWrap,
    recovery: secretWrap,
    prf: z
      .array(prfWrap)
      .max(MAIL_VAULT_MAX_PRF)
      .refine((list) => new Set(list.map((p) => p.credentialId)).size === list.length, "Each passkey once."),
    data: vaultData,
  })
  .strict();
export const vaultPutSchema = vaultBodySchema.extend({ baseVersion: z.number().int().min(1).nullable() }).strict();
// The request body may be a little larger than the stored fields.
export const MAIL_VAULT_REQUEST_BYTES = MAIL_VAULT_MAX_BYTES + 4096;

// A write that started from another version than the stored one: the
// browser loads the vault again, merges and retries.
export class MailVaultConflict extends HttpError {
  constructor(public readonly version: number | null) {
    super(409, "Der Mail-Tresor wurde inzwischen geändert.");
  }
}

type Row = { version: number; format: number; wrapped_key_passphrase: string; wrapped_key_recovery: string; wrapped_key_prf: string | null; ciphertext: string; updated_at: number };

export async function getMailVault(user: Pick<Identity, "id">): Promise<StoredVault | null> {
  const row = await one<Row>("SELECT version,format,wrapped_key_passphrase,wrapped_key_recovery,wrapped_key_prf,ciphertext,updated_at FROM mail_vault WHERE user_id=?", user.id);
  if (!row) return null;
  return {
    version: Number(row.version),
    updatedAt: Number(row.updated_at),
    format: Number(row.format),
    passphrase: JSON.parse(row.wrapped_key_passphrase),
    recovery: JSON.parse(row.wrapped_key_recovery),
    prf: row.wrapped_key_prf ? JSON.parse(row.wrapped_key_prf) : [],
    data: JSON.parse(row.ciphertext),
  };
}

export async function mailVaultVersion(userId: string): Promise<number | null> {
  const row = await one<{ version: number }>("SELECT version FROM mail_vault WHERE user_id=?", userId);
  return row ? Number(row.version) : null;
}

// A PUT body: the vault and the version it started from (null: none stored).
export type MailVaultPut = VaultBody & { baseVersion: number | null };
// Checks the shapes again (strict, with the size bounds), whoever calls it.
export async function putMailVault(user: Pick<Identity, "id">, input: MailVaultPut, now = Date.now()) {
  const { baseVersion, ...body } = vaultPutSchema.parse(input);
  const fields = {
    passphrase: JSON.stringify(body.passphrase),
    recovery: JSON.stringify(body.recovery),
    prf: body.prf.length ? JSON.stringify(body.prf) : null,
    data: JSON.stringify(body.data),
  };
  const size = fields.passphrase.length + fields.recovery.length + (fields.prf?.length ?? 0) + fields.data.length;
  if (size > MAIL_VAULT_MAX_BYTES) throw new HttpError(413, "Der Mail-Tresor ist zu groß.");
  // A new vault starts at the time in ms, above any version a deleted one reached, so a
  // device that still holds the old version cannot overwrite it.
  const created = now;
  const changes =
    baseVersion === null
      ? (
          await run(
            "INSERT INTO mail_vault(user_id,version,format,wrapped_key_passphrase,wrapped_key_recovery,wrapped_key_prf,ciphertext,size,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO NOTHING",
            user.id,
            created,
            body.format,
            fields.passphrase,
            fields.recovery,
            fields.prf,
            fields.data,
            size,
            now,
            now,
          )
        ).changes
      : (
          await run(
            "UPDATE mail_vault SET version=version+1,format=?,wrapped_key_passphrase=?,wrapped_key_recovery=?,wrapped_key_prf=?,ciphertext=?,size=?,updated_at=? WHERE user_id=? AND version=?",
            body.format,
            fields.passphrase,
            fields.recovery,
            fields.prf,
            fields.data,
            size,
            now,
            user.id,
            baseVersion,
          )
        ).changes;
  if (!Number(changes)) throw new MailVaultConflict(await mailVaultVersion(user.id));
  return { version: baseVersion === null ? created : baseVersion + 1, updatedAt: now };
}

export async function deleteMailVault(user: Pick<Identity, "id">) {
  return { deleted: Number((await run("DELETE FROM mail_vault WHERE user_id=?", user.id)).changes) > 0 };
}

// For the administration and the person's own overview: whether there is a
// vault and how large – never its contents.
export async function mailVaultSize(userId: string): Promise<number | null> {
  const row = await one<{ size: number }>("SELECT size FROM mail_vault WHERE user_id=?", userId);
  return row ? Number(row.size) : null;
}
export type { VaultBody };
