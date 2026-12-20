import { ZodError } from "zod";
import { checkOrigin, sessionIdentityFromRequest } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { localeOfRequest, withRequestLocale } from "@/modules/platform/content-locale";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { requireMailClient } from "@/modules/mail/mail-client-config";
import { deleteMailVault, getMailVault, MAIL_VAULT_REQUEST_BYTES, MailVaultConflict, putMailVault, vaultPutSchema } from "@/modules/mail/mail-vault-server";
import { serverError } from "@/modules/platform/request-context";
import { readJsonLimited } from "@/modules/platform/request-body";

// The mail client's encrypted vault (modules/mail/mail-vault-server.ts,
// docs/specs/mail.md): only ciphertext, only with the session cookie (no
// API tokens), 404 while the mail client is off.
// GET    /api/mail/vault  → { vault: StoredVault | null }
// PUT    /api/mail/vault  { baseVersion: number | null, format, passphrase, recovery, prf, data }
//                          → { version, updatedAt }; 409 { error, version }
// DELETE /api/mail/vault  → { deleted: boolean }
const headers = { "Cache-Control": "no-store" };
// Saving the vault: after every change of an account, a few per minute.
const PUT_LIMIT = [60, 60_000] as const;

function failure(cause: unknown, req: Request) {
  const status = cause instanceof HttpError ? cause.status : cause instanceof ZodError || cause instanceof SyntaxError ? 400 : serverError(cause);
  if (status === 500) console.error(cause);
  const message = cause instanceof HttpError && status !== 500 ? cause.message : status === 500 ? "Fehler" : "Ungültige Anfrage.";
  const error = localizedMessage(message, localeOfRequest(req));
  if (cause instanceof MailVaultConflict) return Response.json({ error, version: cause.version }, { status, headers });
  return Response.json({ error }, { status, headers });
}

async function caller(req: Request) {
  const user = await sessionIdentityFromRequest(req);
  await requireMailClient(user);
  // requireMailClient answers 401 without an account; this only narrows the type.
  if (!user) throw new HttpError(401, "Bitte melde dich an.");
  return user;
}

export const GET = withRequestLocale(handleGET);
async function handleGET(req: Request) {
  try {
    const user = await caller(req);
    return Response.json({ vault: await getMailVault(user) }, { headers });
  } catch (e) {
    return failure(e, req);
  }
}

export const PUT = withRequestLocale(handlePUT);
async function handlePUT(req: Request) {
  try {
    await checkOrigin(req);
    const user = await caller(req);
    if (!allow(`mail-vault:${user.id}`, ...PUT_LIMIT)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
    const body = await readJsonLimited(req, MAIL_VAULT_REQUEST_BYTES, "Der Mail-Tresor ist zu groß.");
    return Response.json(await putMailVault(user, vaultPutSchema.parse(body)), { headers });
  } catch (e) {
    return failure(e, req);
  }
}

export const DELETE = withRequestLocale(handleDELETE);
async function handleDELETE(req: Request) {
  try {
    await checkOrigin(req);
    const user = await caller(req);
    return Response.json(await deleteMailVault(user), { headers });
  } catch (e) {
    return failure(e, req);
  }
}
