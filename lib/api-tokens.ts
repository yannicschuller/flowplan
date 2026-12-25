// Personal API tokens for scripts, n8n or Home Assistant. A request with
// "Authorization: Bearer fp_…" acts as the person who created the token,
// with their rights; read tokens only answer GET requests. Clipper tokens
// (the browser extension, lib/clipper.ts) only reach the clipper endpoints:
// everywhere else they count as no token at all. Only a hash is stored,
// the token is shown once.
//
// "KI und Transkription" (#199, column `ai`): only a token created with this
// permission reaches the AI features, transcription and meeting notes – off
// unless chosen, and the administration can switch it off for the whole
// instance (Administration → KI, `tokens`). Such requests count against
// the same AI limits as the interface.
//
// "Marketplace-Prüfung" (column `marketplace_check`): the token may run the
// import check of marketplace packages (POST /api/marketplace/check,
// lib/marketplace-check.ts) – also a read token, because the check never
// keeps anything. It never imports for real. Off unless chosen.
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { id, lockFor, one, run } from "./db";
import { db } from "./db-driver";
import { securityEvent } from "./security-events";
import { HttpError } from "./auth";
import type { Identity, User } from "./types";

export type ApiScope = "read" | "write" | "clipper";
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const MAX_TOKENS = 20;

// Synchronous until command() (lib/api.ts, "token.create"/"token.revoke")
// is asynchronous: its SQL is plain, so on Postgres it goes through the
// transitional bridge of lib/db.ts (docs/architecture/database.md).
export async function createApiToken(user: Identity, input: unknown) {
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar.");
  if (user.apiScope) throw new HttpError(403, "API-Tokens können keine weiteren Tokens erstellen.");
  const b = z
    .object({
      name: z.string().trim().min(1).max(80),
      scope: z.enum(["read", "write", "clipper"]),
      days: z.number().int().min(1).max(3650).nullable().optional(),
      // The "KI und Transkription" permission (never for clipper tokens).
      ai: z.boolean().optional(),
      // The "Marketplace-Prüfung" permission (never for clipper tokens).
      marketplaceCheck: z.boolean().optional(),
    })
    .parse(input);
  // In the command's transaction: a person's new tokens are counted one at a time.
  await lockFor(`api-tokens:${user.id}`);
  const count = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM api_tokens WHERE user_id=?", user.id))?.n || 0);
  if (count >= MAX_TOKENS) throw new HttpError(409, `Höchstens ${MAX_TOKENS} Tokens pro Person.`);
  const token = `fp_${randomBytes(30).toString("base64url")}`;
  const tokenId = id();
  await run(
    "INSERT INTO api_tokens(id,user_id,name,scope,token_hash,prefix,created_at,expires_at,ai,marketplace_check) VALUES(?,?,?,?,?,?,?,?,?,?)",
    tokenId,
    user.id,
    b.name,
    b.scope,
    hashToken(token),
    token.slice(0, 10),
    Date.now(),
    b.days ? Date.now() + b.days * 86400_000 : null,
    b.ai && b.scope !== "clipper" ? 1 : 0,
    b.marketplaceCheck && b.scope !== "clipper" ? 1 : 0,
  );
  const extras = `${b.ai && b.scope !== "clipper" ? "+ai" : ""}${b.marketplaceCheck && b.scope !== "clipper" ? "+marketplace-check" : ""}`;
  securityEvent("account.token_created", { actorId: user.id, detail: `${b.scope}${extras} ${token.slice(0, 10)} ${b.name}` });
  return { id: tokenId, token };
}

export async function listApiTokens(user: Identity) {
  return db.all<{
    id: string;
    name: string;
    scope: ApiScope;
    prefix: string;
    created_at: number;
    last_used_at: number | null;
    expires_at: number | null;
    ai: number;
    marketplace_check: number;
  }>(
    "SELECT id,name,scope,prefix,created_at,last_used_at,expires_at,ai,marketplace_check FROM api_tokens WHERE user_id=? ORDER BY created_at DESC",
    user.id,
  );
}

export async function revokeApiToken(user: Identity, tokenId: unknown) {
  if (user.apiScope) throw new HttpError(403, "API-Tokens können keine Tokens widerrufen.");
  if ((await run("DELETE FROM api_tokens WHERE id=? AND user_id=?", z.string().parse(tokenId), user.id)).changes)
    securityEvent("account.token_revoked", { actorId: user.id });
}

// The identity behind a bearer token, or null. Clipper tokens are only
// accepted where the caller asks for them (the clipper endpoints).
export async function identityFromApiToken(header: string | null, options: { clipper?: boolean } = {}): Promise<Identity | null> {
  const match = header?.match(/^Bearer\s+(fp_[A-Za-z0-9_-]{20,80})$/);
  if (!match) return null;
  const row = await tokenRow("token_hash", hashToken(match[1]));
  if (!row || (row.scope === "clipper" && !options.clipper)) return null;
  // Last use for the overview, at most once a minute.
  if (!row.last_used_at || Date.now() - row.last_used_at > 60_000)
    await db.run("UPDATE api_tokens SET last_used_at=? WHERE id=?", Date.now(), row.token_id);
  return identityOf(row);
}

// The identity of a token by its id, for what was made with it and acts
// later (#1751, lib/mcp-upload-links.ts); null once it is revoked or expired.
export async function apiTokenIdentity(tokenId: string, now = Date.now()): Promise<Identity | null> {
  const row = await tokenRow("id", tokenId, now);
  return row && row.scope !== "clipper" ? identityOf(row) : null;
}

type TokenRow = User & { token_id: string; scope: ApiScope; last_used_at: number | null; token_ai: number; token_marketplace_check: number };
const tokenRow = async (by: "token_hash" | "id", value: string, now = Date.now()) =>
  await db.one<TokenRow>(
    `SELECT u.*,t.id token_id,t.scope,t.last_used_at,t.ai token_ai,t.marketplace_check token_marketplace_check FROM api_tokens t JOIN users u ON u.id=t.user_id
     WHERE t.${by}=? AND (t.expires_at IS NULL OR t.expires_at>?) AND u.disabled=0 AND u.demo_until IS NULL`,
    value,
    now,
  );

function identityOf(row: TokenRow): Identity {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    disabled: row.disabled,
    created_at: row.created_at,
    avatar: row.avatar,
    demo_until: null,
    demo: false,
    // Groups come from the identity provider at sign-in; tokens carry none,
    // so they never get administration rights.
    groups: [],
    isAdmin: false,
    apiScope: row.scope,
    apiTokenId: row.token_id,
    ...(row.token_ai && row.scope !== "clipper" ? { apiAi: true } : {}),
    ...(row.token_marketplace_check && row.scope !== "clipper" ? { apiMarketplaceCheck: true } : {}),
  };
}
