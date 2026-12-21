// Settings of the mail client that hold no personal data and must work
// while the vault is locked (docs/specs/mail.md, part 3): when it locks
// itself, kept on this device per person. And the rules of the notices:
// the AI notice before a mail goes to the instance's AI, the bar for
// blocked images. Pure (storage passed in), for tests/mail-app.test.ts.
import { z } from "zod";
import type { MailSettings } from "./accounts";

export type DevicePrefs = {
  // Lock after this many minutes without activity (0: only on reload).
  autoLockMinutes: number;
  // Conversations instead of single messages in the list.
  threads: boolean;
};
export const AUTO_LOCK_CHOICES = [5, 15, 30, 60, 240, 0] as const;
export const DEFAULT_DEVICE_PREFS: DevicePrefs = { autoLockMinutes: 30, threads: true };

const storedDevicePrefs = z
  .object({
    autoLockMinutes: z
      .number()
      .refine((minutes) => (AUTO_LOCK_CHOICES as readonly number[]).includes(minutes))
      .catch(DEFAULT_DEVICE_PREFS.autoLockMinutes),
    threads: z.boolean().catch(DEFAULT_DEVICE_PREFS.threads),
  })
  .catch(() => ({ ...DEFAULT_DEVICE_PREFS }));

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;
const key = (userId: string) => `flowplan-mail-prefs:${userId}`;

export function loadDevicePrefs(storage: Storage | null, userId: string): DevicePrefs {
  try {
    const raw = storage?.getItem(key(userId));
    if (!raw) return { ...DEFAULT_DEVICE_PREFS };
    return storedDevicePrefs.parse(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_DEVICE_PREFS };
  }
}

export function saveDevicePrefs(storage: Storage | null, userId: string, prefs: DevicePrefs) {
  try {
    storage?.setItem(key(userId), JSON.stringify(prefs));
  } catch {
    // Private mode or full storage: the defaults again next time.
  }
}

// The AI notice: shown before the first AI action on a mail (each mail
// once per unlock), unless the person chose "Nicht mehr fragen".
export function aiNoticeNeeded(settings: Pick<MailSettings, "aiNoticeSkip">, confirmed: ReadonlySet<string>, mailKey: string): boolean {
  return !settings.aiNoticeSkip && !confirmed.has(mailKey);
}

// Remote images of a mail: loaded once (this mail, until it is closed) or
// always for its sender (kept in the vault).
export function remoteAllowed(settings: Pick<MailSettings, "remoteSenders">, sender: string | null | undefined, loadedOnce: boolean): boolean {
  if (loadedOnce) return true;
  return !!sender && settings.remoteSenders.includes(sender.toLowerCase());
}

export function allowSender(settings: MailSettings, sender: string): MailSettings {
  const address = sender.toLowerCase();
  if (settings.remoteSenders.includes(address)) return settings;
  return { ...settings, remoteSenders: [...settings.remoteSenders, address].slice(-500) };
}

// The strength hint of a new mail passphrase: 0 (too short) … 4 (strong),
// from length and kinds of characters – a hint, not a rule; the vault
// needs 10 characters (MAIL_PASSPHRASE_MIN).
export function passphraseStrength(passphrase: string): 0 | 1 | 2 | 3 | 4 {
  const text = passphrase.normalize("NFC");
  if (text.length < 10) return 0;
  const kinds = [/[a-zäöüß]/, /[A-ZÄÖÜ]/, /\d/, /[^\p{L}\d]/u].filter((r) => r.test(text)).length;
  const words = text.trim().split(/\s+/).length;
  // Repeated characters ("aaaaaaaaaaaa") count as one.
  const distinct = new Set(text).size;
  if (distinct < 5) return 1;
  let score = 1;
  if (text.length >= 14) score++;
  if (text.length >= 20 || words >= 4) score++;
  if (kinds >= 3) score++;
  return Math.min(4, score) as 1 | 2 | 3 | 4;
}
