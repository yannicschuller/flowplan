// Which sign-ins get the lifetime of the desktop and mobile apps (#133,
// modules/auth/session-policy.ts). The user agent (FlowplanMobile/, FlowplanDesktop/)
// alone no longer does: any browser can claim it, and with it would leave
// the administration's browser lifetime behind. A session is the app's when
// the app proves it:
//
// - "handoff": the app's sign-in through the system browser (passkey, SSO,
//   "Im Browser anmelden" – modules/auth/desktop-sign-in.ts). The app keeps the
//   verifier, and only the code redeemed with it ends in a session, from the
//   app's own page. Every app version does this, 1.0.5 included.
// - "device": the password form inside the app. Newer apps (iOS/Android
//   after 1.0.5, desktop after 1.3.0) make a random device key per profile
//   on first launch, keep it in the system's key store (Keychain/Keystore,
//   Electron safeStorage) and put it into the instance's page only
//   (window.FlowplanApp.deviceKey / window.FlowplanDesktop.deviceKey,
//   modules/ui/native-app.ts). The sign-in form sends it with the password; the
//   first sign-in of an account on that device registers it (trust on first
//   use, only after the password – and the code – were right), later ones
//   must bring the same secret for that device id. Only its hash is kept.
//
// Older apps send no key: their password sign-ins last like a browser's
// (with "Stay signed in" where the instance offers it), their hand-off
// sign-ins keep the app lifetime. Sessions marked as the app's before stay
// so.
//
// What this does not do: prove the app against someone who scripts the
// protocol themselves (runs the hand-off by hand, or puts a made-up key
// into the page). Nothing short of platform attestation could; it is their
// own account and session, so nobody gains rights – it only takes more than
// switching the user agent.
import { z } from "zod";
import { createHash, timingSafeEqual } from "node:crypto";
import { and, desc, eq, notInArray } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { appDevicesTable } from "@/modules/auth/db-schema/app-devices";
import { isAppAgent } from "./session-policy";

export type AppDeviceKey = { id: string; secret: string };

const ID = /^[A-Za-z0-9_-]{16,64}$/;
const SECRET = /^[A-Za-z0-9_-]{32,128}$/;
// Devices kept per account; the one unused longest makes room.
export const MAX_APP_DEVICES = 50;

const digest = (secret: string) => createHash("sha256").update(`flowplan-app-device:${secret}`).digest();

const deviceId = z.string().regex(ID);
const deviceSecret = z.string().regex(SECRET);

type FormProof = Extract<AppProof, { via: "form" }>;
function hasDeviceFields(value: FormProof["input"]): value is { device?: unknown; id?: unknown; secret?: unknown } {
  return z.util.isObject(value) || Array.isArray(value);
}

// The key from a sign-in form's body ({ device: { id, secret } }), checked.
export function appDeviceKey(input: FormProof["input"]): AppDeviceKey | null {
  const device = hasDeviceFields(input) ? input.device : null;
  if (!hasDeviceFields(device)) return null;
  const { id, secret } = device;
  const parsedId = deviceId.safeParse(id);
  if (!parsedId.success) return null;
  const parsedSecret = deviceSecret.safeParse(secret);
  return parsedSecret.success ? { id: parsedId.data, secret: parsedSecret.data } : null;
}

export type AppDeviceResult = "registered" | "known" | "mismatch" | "none";

// The device key of a sign-in whose credentials were right: registered on
// first use, compared afterwards.
export async function checkAppDevice(userId: string, key: AppDeviceKey | null, now = Date.now()): Promise<AppDeviceResult> {
  if (!key) return "none";
  const d = appDevicesTable;
  const [row] = await orm
    .select({ secret_hash: d.secret_hash })
    .from(d)
    .where(and(eq(d.user_id, userId), eq(d.device_id, key.id)))
    .limit(1);
  if (row) {
    const stored = Buffer.from(row.secret_hash);
    const given = digest(key.secret);
    if (stored.length !== given.length || !timingSafeEqual(stored, given)) return "mismatch";
    await orm.update(d).set({ last_used_at: now }).where(and(eq(d.user_id, userId), eq(d.device_id, key.id)));
    return "known";
  }
  const kept = orm.select({ device_id: d.device_id }).from(d).where(eq(d.user_id, userId)).orderBy(desc(d.last_used_at)).limit(MAX_APP_DEVICES - 1);
  await orm.delete(d).where(and(eq(d.user_id, userId), notInArray(d.device_id, kept)));
  await orm.insert(d).values({ user_id: userId, device_id: key.id, secret_hash: digest(key.secret), created_at: now, last_used_at: now });
  return "registered";
}

// Whether a sign-in is the app's (its session then lasts as long as the
// app's): the hand-off always; the form inside the app (password, its
// code, a passkey, creating the account) with the app's user agent and
// device key. Nothing else – a user agent alone, SSO in the page – is.
export type AppProof =
  | { via: "handoff" }
  | { via: "form"; userId: string; input: unknown; agent: string | null | undefined };
export async function provesApp(proof: AppProof, now = Date.now()) {
  if (proof.via === "handoff") return true;
  if (!isAppAgent(proof.agent)) return false;
  const result = await checkAppDevice(proof.userId, appDeviceKey(proof.input), now);
  return result === "registered" || result === "known";
}
