// What every write notes, shared by the synchronous helpers of
// modules/platform/db.ts and both drivers (modules/platform/db-driver): the
// write generation that outdates the read memos (modules/platform/read-memo.ts),
// the per-table clock of the kept answers (modules/platform/kept-answers.ts)
// and, for an insert into notifications, telling each recipient's open tabs
// (the hook modules/workspaces/workspace-live.ts registers). In a file of
// its own, importing neither db.ts nor the drivers, so a driver can note a
// write without loading db.ts and its migrations; read-memo.ts reads the
// generation from here for the same reason. The state is on globalThis:
// bundles may hold this module more than once.
import { z } from "zod";
import { noteTransaction as noteTransactionMetric, runtimeMetricsOn } from "./runtime-metrics";
import { code, next, tuple } from "./sql-scan";
import type { Param } from "./db-driver/types";

const holder: typeof globalThis & {
  flowplanWrites?: number;
  flowplanTableClock?: TableClock;
  flowplanReadMemo?: { getStore(): { tables?: Set<string> } | undefined };
  flowplanNotificationHook?: (userId: string) => void;
} = globalThis;

// Only reads: a SELECT, or a WITH … SELECT without INSERT/UPDATE/DELETE.
export const READ_ONLY = /^\s*(SELECT\b|WITH\b(?![\s\S]*\b(INSERT|UPDATE|DELETE|REPLACE)\b))/i;

// Moves with every write (run(), statements that are not plain reads, a
// rolled back transaction, a reopened database): what was read before may
// be outdated (modules/platform/read-memo.ts).
export function writeGeneration() {
  return holder.flowplanWrites ?? 0;
}

// ---- Which tables were written when (modules/platform/kept-answers.ts, #383) ----
//
// A clock that moves with every write, the clock reading of the last write
// per table, and of the last write whose tables are not known (a rollback,
// exec(), a reopened database: everything counts as written). A kept
// answer read from some tables is still current while none of them was
// written after it was computed. Only for SQLite, where every write of this
// process goes through the helpers below; writes of other processes on the
// same file show in PRAGMA data_version (sqliteDataVersion()).
type TableClock = { now: number; unknown: number; at: Map<string, number> };
const tableClock = (): TableClock => (holder.flowplanTableClock ??= { now: 0, unknown: 0, at: new Map() });
function noteTablesWritten(tables: readonly string[] | null | undefined) {
  const clock = tableClock();
  clock.now++;
  if (!tables) clock.unknown = clock.now;
  else for (const table of tables) clock.at.set(table, clock.now);
}
// The clock reading now: take it before reading what is to be kept.
export function tableClockNow() {
  return tableClock().now;
}
// Whether none of `tables` (nor anything unknown) was written after `stamp`.
export function tablesUnchangedSince(tables: Iterable<string>, stamp: number) {
  const clock = tableClock();
  if (clock.unknown > stamp) return false;
  for (const table of tables) if ((clock.at.get(table) ?? 0) > stamp) return false;
  return true;
}
// Something not tracked by table changed (in memory, e.g. who has a page
// open): a name of its own, read with noteNamesRead().
export function noteNamesWritten(names: readonly string[]) {
  noteTablesWritten(names);
}
export function noteNamesRead(names: readonly string[]) {
  const into = readTracker();
  if (into) for (const name of names) into.add(name);
}
// The tables read by the code running now, when it is being tracked
// (modules/platform/read-memo.ts withTrackedReads; the store is on globalThis there).
export const readTracker = () => holder.flowplanReadMemo?.getStore()?.tables;

// For the Postgres driver: what it writes outdates memoized reads
// (modules/platform/read-memo.ts) as SQLite writes do.
export function noteWriteOf(sql: string, params: readonly Param[] = []) {
  if (READ_ONLY.test(sql)) return false;
  noteWrite();
  noteNotificationInsert(sql, params);
  return true;
}
// For the Postgres driver: a transaction that wrote is committed, or a
// writing statement outside a transaction is done. Its writes were noted
// when they were sent, but other connections only see them now – a read
// on another connection in between (a memoized read, the workspace live
// signal's version check, modules/workspaces/workspace-live.ts) saw the old rows under the
// new write generation and would keep them. Noting the commit as a write
// again outdates those.
export function noteCommitted() {
  noteWrite();
}
// A new notification, whoever inserts it (some thirty places): the
// recipients' open tabs are told to fetch their notifications
// (modules/workspaces/workspace-live.ts registers the hook). Found from the statement –
// `INSERT INTO notifications(…,user_id,…) VALUES(…), (…)` with each row's
// recipient as a parameter – `?`, or numbered as the query builder writes
// it (`insert into "notifications" ("id", "user_id", …) values ($1, $2, …)`,
// `?2` on SQLite, modules/platform/orm.ts); a recipient that is an
// expression, and anything else (a SELECT as the source), is not followed
// and left to the timed refresh.
const NOTIFICATION_INSERT = /^\s*INSERT\s+INTO\s+"?notifications"?\s*(?=\()/i;
const NUMBERED_PARAM = /^[?$](\d+)$/;
const notificationParams = new Map<string, number[]>();
// The parameter index of each row's recipient.
export function notificationParamIndexes(sqlText: string): number[] {
  let indexes = notificationParams.get(sqlText);
  if (indexes !== undefined) return indexes;
  indexes = notificationRecipients(sqlText);
  if (notificationParams.size > 500) notificationParams.clear();
  notificationParams.set(sqlText, indexes);
  return indexes;
}
// The first row's.
export function notificationParamIndex(sqlText: string): number {
  return notificationParamIndexes(sqlText)[0] ?? -1;
}
function notificationRecipients(sqlText: string): number[] {
  const head = NOTIFICATION_INSERT.exec(sqlText);
  if (!head) return [];
  try {
    const columns = tuple(sqlText, head[0].length);
    const column = columns.items.map((c) => c.replace(/^"(.*)"$/, "$1").toLowerCase()).indexOf("user_id");
    const valuesAt = next(sqlText, columns.end + 1);
    if (column < 0 || !/^values\b/i.test(sqlText.slice(valuesAt, valuesAt + 7))) return [];
    const out: number[] = [];
    // Plain `?`s before the recipient, in this row and the rows before.
    let positional = 0;
    const plain = (item: string) => code(item).match(/\?(?!\d)/g)?.length ?? 0;
    for (let at = next(sqlText, valuesAt + 6); ; ) {
      const row = tuple(sqlText, at);
      const value = row.items[column] ?? "";
      const numbered = NUMBERED_PARAM.exec(value);
      if (numbered) out.push(Number(numbered[1]) - 1);
      else if (value === "?") out.push(positional + row.items.slice(0, column).reduce((n, item) => n + plain(item), 0));
      positional += row.items.reduce((n, item) => n + plain(item), 0);
      const comma = next(sqlText, row.end + 1);
      if (sqlText[comma] !== ",") return out;
      at = next(sqlText, comma + 1);
      if (sqlText[at] !== "(") return out;
    }
  } catch {
    return [];
  }
}
const userIdText = z.string();
export function noteNotificationInsert(sqlText: string, params: readonly Param[]) {
  if (!/^\s*INSERT\s+INTO\s+"?notifications\b/i.test(sqlText)) return;
  const hook = holder.flowplanNotificationHook;
  if (!hook) return;
  const told = new Set<string>();
  for (const index of notificationParamIndexes(sqlText)) {
    const userId = userIdText.safeParse(params[index]).data;
    if (userId !== undefined && !told.has(userId)) {
      told.add(userId);
      hook(userId);
    }
  }
}
export function noteWrite(tables?: readonly string[] | null) {
  holder.flowplanWrites = (holder.flowplanWrites ?? 0) + 1;
  noteTablesWritten(tables);
}
// A write whose tables are not known (exec() of the SQLite driver).
export function noteUnknownWrite() {
  noteWrite();
}

// The bookkeeping of the drivers (modules/platform/db-driver): a rollback outdates
// memoized reads and runs the rollback callbacks of the transaction; a
// transaction's time goes to the runtime metrics.
export function noteRollback(root?: { rollback?: (() => void)[] }) {
  noteWrite();
  if (!root) return;
  for (const cleanup of root.rollback ?? [])
    try {
      cleanup();
    } catch {
      /* preserve the original failure */
    }
  root.rollback = undefined;
}
export function noteTransaction(start: number) {
  if (runtimeMetricsOn) noteTransactionMetric(start);
}
