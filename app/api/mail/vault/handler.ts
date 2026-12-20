import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { checkOrigin, HttpError, sessionIdentityFromRequest } from "@/lib/auth";
import { allow } from "@/lib/action-limits";
import { localeOfRequest, withRequestLocale } from "@/lib/content-locale";
import { localizedMessage } from "@/lib/i18n-errors";
import { requireMailClient } from "@/lib/mail-client-config";
import { deleteMailVault, getMailVault, MAIL_VAULT_REQUEST_BYTES, MailVaultConflict, putMailVault } from "@/lib/mail-vault-server";
import { serverError } from "@/lib/request-context";
import { readJsonLimited } from "@/lib/request-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The mail client's encrypted vault (lib/mail-vault-server.ts,
// docs/specs/mail.md): only ciphertext, only with the session cookie (no
// API tokens), 404 while the mail client is off.
// GET    /api/mail/vault  → { vault: StoredVault | null }
// PUT    /api/mail/vault  { baseVersion: number | null, format, passphrase, recovery, prf, data }
//                          → { version, updatedAt }; 409 { error, version }
// DELETE /api/mail/vault  → { deleted: boolean }
const headers = { "Cache-Control": "no-store" };
// Saving the vault: after every change of an account, a few per minute.
const PUT_LIMIT = [60, 60_000] as const;

function failure(e: unknown, req: Request) {
  const status = e instanceof HttpError ? e.status : e instanceof ZodError || e instanceof SyntaxError ? 400 : serverError(e);
  if (status === 500) console.error(e);
  const message = status === 500 ? "Fehler" : e instanceof ZodError || e instanceof SyntaxError ? "Ungültige Anfrage." : (e as Error).message;
  return NextResponse.json({ error: localizedMessage(message, localeOfRequest(req)), ...(e instanceof MailVaultConflict ? { version: e.version } : {}) }, { status, headers });
}

async function caller(req: Request) {
  const user = await sessionIdentityFromRequest(req);
  await requireMailClient(user);
  return user!;
}

export const GET = withRequestLocale(handleGET);
async function handleGET(req: Request) {
  try {
    const user = await caller(req);
    return NextResponse.json({ vault: await getMailVault(user) }, { headers });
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
    return NextResponse.json(await putMailVault(user, body), { headers });
  } catch (e) {
    return failure(e, req);
  }
}

export const DELETE = withRequestLocale(handleDELETE);
async function handleDELETE(req: Request) {
  try {
    await checkOrigin(req);
    const user = await caller(req);
    return NextResponse.json(await deleteMailVault(user), { headers });
  } catch (e) {
    return failure(e, req);
  }
}
