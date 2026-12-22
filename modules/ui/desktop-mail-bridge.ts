// The bridge to the desktop app's mail watch (`window.FlowplanDesktop.mailWatch`,
// contract version 1): its types, finding it, and forgetting every watched
// account. Below auth, so signing out can forget the watch without importing
// mail; what is handed over for an account is modules/mail/mail-desktop-watch.ts.
import { z } from "zod";

export const MAIL_WATCH_VERSION = 1;

export type MailWatchState = "starting" | "connecting" | "watching" | "offline" | "paused" | "auth" | "tls" | "host";
export type MailWatchAccount = { accountId: string; state: MailWatchState | string; unread: number | null };
export type MailWatchStatus = { version: number; available: boolean; accounts: MailWatchAccount[] };
export type MailWatchHandover = {
  version: 1;
  userId: string;
  accountId: string;
  label: string;
  email: string;
  imap: { host: string; port: 993; user: string };
  auth: { kind: "password"; password: string } | { kind: "oauth"; provider: "microsoft"; refreshToken: string; clientId: string; tokenUrl: string };
};
export type MailWatchBridge = {
  version: number;
  status(userId: string): Promise<MailWatchStatus>;
  enable(payload: MailWatchHandover): Promise<{ ok: boolean; error?: string }>;
  disable(accountId: string): Promise<boolean>;
  reset(): Promise<boolean>;
  active(on: boolean): void;
};

type Host = { FlowplanDesktop?: { mailWatch?: unknown; os?: unknown } | null } | undefined;
const browserHost = (): Host => (typeof window === "undefined" ? undefined : window);
// The whole contract, or it does not count.
const mailWatchBridge = z.custom<MailWatchBridge>(
  (bridge) =>
    z.util.isObject(bridge) &&
    bridge.version === MAIL_WATCH_VERSION &&
    typeof bridge.status === "function" &&
    typeof bridge.enable === "function" &&
    typeof bridge.disable === "function" &&
    typeof bridge.reset === "function" &&
    typeof bridge.active === "function",
);

// The desktop app's bridge when it has this contract, else null (a browser,
// the phone app, an older desktop app).
export function desktopMailWatch(host: Host = browserHost()): MailWatchBridge | null {
  return mailWatchBridge.safeParse(host?.FlowplanDesktop?.mailWatch).data ?? null;
}
// "Mac" or "PC" for the setting's words.
export const desktopKind = (host: Host = browserHost()): "mac" | "pc" => (host?.FlowplanDesktop?.os === "darwin" ? "mac" : "pc");

// Signing out on this device, deleting the vault: the desktop app forgets
// every watched account of this instance (never throws).
export async function forgetDesktopMailWatch(bridge: MailWatchBridge | null = desktopMailWatch()): Promise<void> {
  if (!bridge) return;
  try {
    await bridge.reset();
  } catch {}
}
