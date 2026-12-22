// Confirming a sensitive step of one's own account (#101: connecting or
// disconnecting SSO, removing or setting the password) once more, though
// signed in: the password, a code from the authenticator app (or a
// recovery code), or one of the account's passkeys – whatever the account
// has. Failures count against the same limits as at sign-in (per account
// and per address). An account with none of them (SSO only, without
// passkey or app) confirms by a sign-in within the last ten minutes.
// With OIDC_LINKED_SSO_ONLY the password of a linked account no longer
// counts here either; passkeys and codes do.
// Adding a sign-in factor (a passkey, the authenticator app, the app's
// passkey link) is such a step too: a factor confirms steps itself, so a
// session alone never mints one (confirmEnrollment).
import type { readJsonLimited } from "@/modules/platform/request-body";
import { z } from "zod";
import { eq, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { localAccountsTable } from "@/modules/platform/db-schema/local-accounts";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { hash } from "./auth";
import { HttpError } from "@/modules/platform/http-error";
import { addressKey } from "@/modules/platform/client-address";
import { checkAttempt, passkeyConfirm, verifyingPasskeys, verifyPassword } from "./local-auth";
import { verifyLdapPassword } from "./ldap-auth";
import { confirmSecondFactor } from "./two-factor";
import { signInMethods, ssoOnlyAccount } from "./identities";
import { translate, type Locale } from "@/modules/i18n/i18n";

export const RECENT_SIGN_IN_MS = 10 * 60_000;

// When the session of this cookie began (null without one).
export async function sessionStartedAt(token: string | undefined) {
  if (!token) return null;
  const s = sessionsTable;
  const [row] = await orm
    .select({ at: sql<number | null>`coalesce(${s.authenticated_at}, ${s.created_at})` })
    .from(s)
    .where(eq(s.token, hash(token)))
    .limit(1);
  return row?.at ?? null;
}

// What the account can confirm with, for the dialogs.
export async function stepUpMethods(userId: string, sessionStart: number | null, now = Date.now()) {
  const m = await signInMethods(userId);
  const password = (m.password || m.ldap) && !(await ssoOnlyAccount(userId));
  // Only passkeys that verify the person confirm a step (passkeyConfirm).
  const passkey = m.passkeys > 0 && (await verifyingPasskeys(userId)).length > 0;
  const strong = password || m.totp || passkey;
  return {
    password,
    code: m.totp,
    passkey,
    // Nothing else to confirm with: a fresh sign-in counts.
    recent: !strong,
    recentOk: !strong && !!sessionStart && now - sessionStart <= RECENT_SIGN_IN_MS,
  };
}
export type StepUpMethods = Awaited<ReturnType<typeof stepUpMethods>>;

const stepSchema = z.object({
  password: z.string().max(200).optional(),
  code: z.string().max(40).optional(),
  passkey: z.unknown().optional(),
});

function hasStepFields(input: Awaited<ReturnType<typeof readJsonLimited>>): input is { confirm?: unknown } {
  return z.util.isObject(input) || Array.isArray(input);
}

export async function confirmStep(
  userId: string,
  input: Parameters<typeof hasStepFields>[0],
  context: { address: string; locale: Locale; passkeyToken?: string; sessionStart: number | null },
) {
  const t = translate(context.locale);
  const step = stepSchema.parse((hasStepFields(input) ? input.confirm : undefined) ?? {});
  const methods = await stepUpMethods(userId, context.sessionStart);
  const keys = [...addressKey("ip", context.address), `totp:${userId}`];
  if (step.code && methods.code) return await confirmSecondFactor(userId, step.code, context.address, context.locale);
  const tooMany = t("Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.", "Too many attempts. Please try again in 15 minutes.");
  if (step.passkey && methods.passkey)
    return await checkAttempt(
      keys,
      async () => await passkeyConfirm(userId, context.passkeyToken, step.passkey),
      tooMany,
      t("Der Passkey konnte nicht bestätigt werden.", "The passkey could not be confirmed."),
    );
  const password = step.password;
  if (password !== undefined && methods.password)
    return await checkAttempt(
      keys,
      async () => {
        const l = localAccountsTable;
        const [local] = await orm.select({ password_hash: l.password_hash }).from(l).where(eq(l.user_id, userId)).limit(1);
        return local?.password_hash ? await verifyPassword(password, local.password_hash) : await verifyLdapPassword(userId, password);
      },
      tooMany,
      t("Das Passwort stimmt nicht.", "The password is wrong."),
    );
  if (methods.recentOk) return;
  throw new HttpError(
    401,
    methods.recent
      ? t("Bitte melde dich zur Bestätigung erneut an und versuche es dann gleich noch einmal.", "Please sign in again to confirm, then try again right away.")
      : t("Bitte bestätige mit deinem Passwort, einem Passkey oder einem Code aus der App.", "Please confirm with your password, a passkey or a code from the app."),
  );
}

// Adding a passkey or the authenticator app. The screen an instance shows
// when it requires a second factor the account does not have yet comes
// right after the password sign-in: that sign-in, if fresh, confirms it.
// Otherwise the same confirmation as any other sensitive step.
const freshSignIn = (sessionStart: number | null, now: number) => !!sessionStart && now - sessionStart <= RECENT_SIGN_IN_MS;
export async function enrollmentMethods(userId: string, sessionStart: number | null, forcedSetup = false, now = Date.now()): Promise<StepUpMethods> {
  if (forcedSetup && freshSignIn(sessionStart, now)) return { password: false, code: false, passkey: false, recent: true, recentOk: true };
  return await stepUpMethods(userId, sessionStart, now);
}
export async function confirmEnrollment(
  userId: string,
  input: Parameters<typeof confirmStep>[1],
  context: { address: string; locale: Locale; passkeyToken?: string; sessionStart: number | null; forcedSetup?: boolean },
) {
  if (context.forcedSetup && freshSignIn(context.sessionStart, Date.now())) return;
  await confirmStep(userId, input, context);
}
