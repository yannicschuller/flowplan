// Profile pictures. Accounts that sign in through an identity provider get
// theirs from its picture claim: fetched once per sign-in on the server and
// stored in the database, so browsers never contact the provider, pictures
// work offline and are part of every backup. Local accounts (e-mail and
// password, #559) upload their own in the settings. Only raster images are
// accepted (no SVG: it could carry scripts).
import { z } from "zod";
import type { OidcProfile } from "./oidc-link";
import { createHash } from "node:crypto";
import { HttpError } from "@/modules/platform/http-error";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { userAvatarsTable } from "@/modules/platform/db-schema/user-avatars";
import { usersTable } from "@/modules/platform/db-schema/users";
import { isLocalAccount } from "./local-auth";
import { readBodyLimited } from "@/modules/platform/request-body";
import { safeFetch } from "@/modules/platform/safe-fetch";
import type { Identity } from "@/modules/shared/types";

export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
const MAX_BYTES = AVATAR_MAX_BYTES;
const TIMEOUT_MS = 5000;

// Image type by its first bytes; the declared content type is not trusted.
export function sniffImage(data: Uint8Array): string | null {
  const b = (i: number) => data[i];
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47)
    return "image/png";
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "image/jpeg";
  if (b(0) === 0x47 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x38)
    return "image/gif";
  if (
    String.fromCharCode(b(0), b(1), b(2), b(3)) === "RIFF" &&
    String.fromCharCode(b(8), b(9), b(10), b(11)) === "WEBP"
  )
    return "image/webp";
  return null;
}

async function removeAvatar(userId: string) {
  const u = usersTable;
  await orm.delete(userAvatarsTable).where(eq(userAvatarsTable.user_id, userId));
  await orm.update(u).set({ avatar: null }).where(and(eq(u.id, userId), isNotNull(u.avatar)));
}

// Stores a picture whose type was sniffed already. Its version (a hash of
// the bytes) goes into the picture's URL (?v=, modules/ui/ui/ui.tsx), so a
// browser that cached the old one loads the new one. Returns the version.
async function storeAvatar(userId: string, mime: string, data: Uint8Array) {
  const version = createHash("sha256").update(data).digest("hex").slice(0, 16);
  const u = usersTable, a = userAvatarsTable;
  if ((await orm.select({ one: sql`1` }).from(u).where(and(eq(u.id, userId), eq(u.avatar, version))).limit(1)).length) return version;
  // A new picture gets its placeholder when first asked for
  // (modules/files/image-placeholders.ts).
  await orm
    .insert(a)
    .values({ user_id: userId, mime, data })
    .onConflictDoUpdate({ target: a.user_id, set: { mime: sql`excluded.mime`, data: sql`excluded.data`, width: null, height: null, thumbhash: null } });
  await orm.update(u).set({ avatar: version }).where(eq(u.id, userId));
  return version;
}

// Own pictures (#559) only for local accounts and in the browser: an
// account of an identity provider gets its picture from there at each
// sign-in (an upload would be replaced), and API tokens do not change the
// profile.
async function requireOwnPicture(user: Identity) {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  if (!(await isLocalAccount(user.id)))
    throw new HttpError(403, "Dein Profilbild kommt von deinem Identitätsanbieter und wird bei jeder Anmeldung aktualisiert.");
}

// POST /api/avatars: the picture as the raw body, at most 2 MB. The type
// comes from its first bytes, never from Content-Type.
export async function uploadAvatar(user: Identity, req: Request) {
  await requireOwnPicture(user);
  const data = await readBodyLimited(req, AVATAR_MAX_BYTES, "Das Bild darf höchstens 2 MB groß sein.");
  const mime = data.length ? sniffImage(data) : null;
  if (!mime) throw new HttpError(400, "Bitte ein Bild als PNG, JPEG, WebP oder GIF hochladen.");
  return { avatar: await storeAvatar(user.id, mime, new Uint8Array(data)) };
}

// DELETE /api/avatars: back to the initials.
export async function deleteAvatar(user: Identity) {
  await requireOwnPicture(user);
  await removeAvatar(user.id);
  return { avatar: null };
}

// Takes the `picture` claim after sign-in. Never throws: a picture that
// cannot be loaded keeps the previous one (or the initials).
export async function syncAvatar(userId: string, picture: OidcProfile["picture"]) {
  if (process.env.OIDC_PICTURE === "off") return;
  try {
    const claim = z.string().safeParse(picture);
    if (!claim.success || !claim.data.trim()) {
      await removeAvatar(userId);
      return;
    }
    // Same protection as link previews: public HTTPS only, no internal
    // addresses on any redirect hop (the claim may be user-editable).
    const response = await safeFetch(claim.data, {
      maxBytes: MAX_BYTES,
      timeout: TIMEOUT_MS,
      accept: "image/png,image/jpeg,image/webp,image/gif",
      allowPrivate: process.env.OIDC_ALLOW_LOCAL_HTTP === "true",
    });
    if (response.status < 200 || response.status >= 300) return;
    const data = response.data;
    const mime = sniffImage(data);
    if (!mime) return;
    await storeAvatar(userId, mime, data);
  } catch (error) {
    console.error(
      "Profilbild konnte nicht geladen werden:",
      error instanceof Error ? error.message : "unbekannter Fehler",
    );
  }
}

async function sharesWorkspace(viewerId: string, userId: string) {
  const a = alias(membersTable, "a"), b = alias(membersTable, "b");
  return (
    await orm
      .select({ one: sql`1` })
      .from(a)
      .innerJoin(b, eq(a.workspace_id, b.workspace_id))
      .where(and(eq(a.user_id, viewerId), eq(b.user_id, userId)))
      .limit(1)
  ).length;
}

// Pictures are visible to people who share a workspace with the person.
export async function avatarFor(viewer: Identity, userId: string) {
  const shared =
    viewer.id === userId ||
    viewer.isAdmin ||
    !!(await sharesWorkspace(viewer.id, userId));
  if (!shared) return null;
  const av = userAvatarsTable;
  return (await orm.select({ mime: av.mime, data: av.data }).from(av).where(eq(av.user_id, userId)).limit(1))[0] || null;
}
