// The read-only state of an instance that is moving (modules/admin/instance-move.ts):
// after "Quelle schreibschützen und letzten Stand holen" every change is
// refused with a clear message, and after the move the instance points to
// its new address. Reads keep working, and so do signing in and out.
// Read from the database on every check: route handlers and pages run as
// separate module instances, so an in-memory flag would go stale.
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { instanceSettingsTable } from "@/modules/platform/db-schema/instance-settings";

export const MOVE_KEY = "instanceMove";
export const INCOMING_KEY = "instanceMoveIncoming";
export type ReadOnlyState = { readOnly: boolean; movedTo: string | null; redirect: boolean };

export async function readOnlyState(): Promise<ReadOnlyState> {
  try {
    const [row] = await orm.select({ value: instanceSettingsTable.value }).from(instanceSettingsTable).where(eq(instanceSettingsTable.key, MOVE_KEY)).limit(1);
    if (!row) return { readOnly: false, movedTo: null, redirect: false };
    const state: { readOnlyAt?: number | null; movedTo?: string | null; redirect?: boolean } = JSON.parse(row.value);
    return { readOnly: !!state.readOnlyAt || !!state.movedTo, movedTo: state.movedTo || null, redirect: !!state.movedTo && !!state.redirect };
  } catch {
    return { readOnly: false, movedTo: null, redirect: false };
  }
}

// Requests that still work while the instance is read-only: signing in and
// out, the move itself, and reads that are sent with a body.
const ALLOWED = [
  /^\/api\/auth\/(login|logout|callback|passkey|passkey-options|password|totp-login|totp-after-passkey|totp-recovery|desktop|desktop-redeem|no-script|app-sign-in-report)$/,
  /^\/api\/admin\/instance-move$/,
  /^\/api\/move\//,
  /^\/api\/(home\/data|presence|activity|capture\/preview|clip)$/,
  /^\/api\/mobile\/widgets\/data$/,
  // Answered without being stored (app/api/display).
  /^\/api\/display\/heartbeat$/,
  /^\/api\/whiteboards\/[^/]+\/cursor$/,
];
export const readOnlyMessage = (movedTo: string | null) =>
  movedTo
    ? `Diese Instanz ist umgezogen nach ${movedTo}. Änderungen sind nur noch dort möglich.`
    : "Diese Instanz ist wegen eines Umzugs schreibgeschützt. Änderungen sind erst auf der neuen Instanz wieder möglich.";
// The refusal for a change at `path`, or null when it may go through.
export async function readOnlyRefusal(path: string): Promise<string | null> {
  const state = await readOnlyState();
  if (!state.readOnly) return null;
  if (ALLOWED.some((pattern) => pattern.test(path))) return null;
  return readOnlyMessage(state.movedTo);
}

// Background workers (started in instrumentation.ts) that change the
// database or other systems skip their round while the instance is
// read-only: the frozen source must not take in mail, send notifications,
// sync calendars or run workflows that would be lost on the new instance
// (or happen twice). Mail stays unseen and queues stay queued for the
// target. Derived work (search index, file texts) and the operations and
// metrics counters keep running, and so does the move itself.
export async function workersPaused(): Promise<boolean> {
  return (await readOnlyState()).readOnly;
}
