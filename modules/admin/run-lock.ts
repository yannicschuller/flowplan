// One run at a time for a long job (the SFTP backup, the scheduled backup):
// a row in instance_state holds the run – who started it, when, its
// heartbeat and whatever progress the job reports – so every instance of a
// cluster (modules/platform/cluster/*) sees it and the admin page can show it after a
// reload or on another device. A run whose heartbeat stopped for STALE_MS
// (a crashed or killed process) no longer counts: the next one takes over.
// In the process itself a guard refuses a second start before the row is
// even read.
//
// Taking the row is a compare-and-set that works on SQLite and PostgreSQL
// alike: INSERT … ON CONFLICT DO NOTHING when there is none, otherwise an
// UPDATE that only applies to the exact value just read. Later writes of
// the run only touch the row while it still carries the run's id.
import { z } from "zod";
import { errorMessage } from "@/modules/platform/error-message";
import { and, eq, like } from "drizzle-orm";
import { id } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { instanceStateTable } from "@/modules/platform/db-schema/instance-state";
import { HttpError } from "@/modules/platform/http-error";

const st = instanceStateTable;
// The stored value of a key.
const storedValue = async (key: string) => (await orm.select({ value: st.value }).from(st).where(eq(st.key, key)).limit(1))[0];

export const STALE_MS = 120_000;
const HEARTBEAT_MS = 15_000;
// Progress is written at most this often (phase changes at once).
const WRITE_MS = 1_000;

export type RunBase = {
  id: string;
  running: boolean;
  startedAt: number;
  heartbeat: number;
  finishedAt: number | null;
  error: string | null;
};
export type RunState<P> = RunBase & P;

const guard: typeof globalThis & { flowplanRunLocks?: Set<string> } = globalThis;
const local = () => (guard.flowplanRunLocks ??= new Set());

export class RunBusyError extends HttpError {
  constructor(message = "Eine Sicherung läuft schon.") {
    super(409, message);
  }
}

const parse = <P>(value: string | undefined): RunState<P> | null => {
  if (!value) return null;
  try {
    const state: RunState<P> = JSON.parse(value);
    return state && z.string().safeParse(state.id).success ? state : null;
  } catch {
    return null;
  }
};
export const isStale = (state: RunBase, now = Date.now()) => state.running && now - state.heartbeat > STALE_MS;

// The run as stored; one whose heartbeat stopped reads as ended.
export async function readRun<P>(key: string, now = Date.now()): Promise<RunState<P> | null> {
  const state = parse<P>((await storedValue(key))?.value);
  if (!state || !isStale(state, now)) return state;
  return { ...state, running: false, finishedAt: state.heartbeat, error: state.error || "Abgebrochen (keine Rückmeldung mehr)." };
}
export async function runActive(key: string, now = Date.now()) {
  if (local().has(key)) return true;
  return !!(await readRun(key, now))?.running;
}

export type RunHandle<P> = {
  readonly state: RunState<P>;
  // Merges progress in; written now when `now` is set, otherwise soon.
  update(patch: Partial<P>, now?: boolean): void;
  // Ends the run (error null: done) and releases it.
  finish(error: string | null, patch?: Partial<P>): Promise<void>;
};

// Takes the run or throws RunBusyError.
export async function acquireRun<P extends object>(key: string, initial: P, message?: string): Promise<RunHandle<P>> {
  if (local().has(key)) throw new RunBusyError(message);
  local().add(key);
  try {
    const now = Date.now();
    // id first: the later writes find the row by its beginning.
    const state: RunState<P> = { id: id(), running: true, startedAt: now, heartbeat: now, finishedAt: null, error: null, ...initial };
    const value = JSON.stringify(state);
    const row = await storedValue(key);
    const before = parse<P>(row?.value);
    if (before?.running && !isStale(before, now)) throw new RunBusyError(message);
    const taken = row
      ? await changes(orm.update(st).set({ value }).where(and(eq(st.key, key), eq(st.value, row.value))))
      : await changes(orm.insert(st).values({ key, value }).onConflictDoNothing());
    if (taken !== 1) throw new RunBusyError(message);
    if (before?.running) console.warn(`${key}: took over a run without a heartbeat since ${new Date(before.heartbeat).toISOString()}`);
    return handle(key, state);
  } catch (error) {
    local().delete(key);
    throw error;
  }
}

function handle<P>(key: string, state: RunState<P>): RunHandle<P> {
  const mine = `{"id":${JSON.stringify(state.id)},%`;
  let queue: Promise<void> = Promise.resolve();
  let lastWrite = 0;
  let pending: ReturnType<typeof setTimeout> | null = null;
  let lost = false;
  const write = () => {
    if (pending) clearTimeout(pending);
    pending = null;
    if (lost) return;
    state.heartbeat = Date.now();
    lastWrite = state.heartbeat;
    const value = JSON.stringify(state);
    queue = queue
      .then(() => changes(orm.update(st).set({ value }).where(and(eq(st.key, key), like(st.value, mine)))))
      .then((n) => {
        // Taken over (this run was thought dead): stop writing.
        if (n !== 1) lost = true;
      })
      .catch((error) => console.error(`${key}: progress not saved`, errorMessage(error) || "Unknown error"));
  };
  const beat = setInterval(write, HEARTBEAT_MS);
  beat.unref?.();
  return {
    state,
    update(patch, now) {
      Object.assign(state, patch);
      if (now || Date.now() - lastWrite >= WRITE_MS) write();
      else if (!pending) {
        pending = setTimeout(write, WRITE_MS);
        pending.unref?.();
      }
    },
    async finish(error, patch) {
      clearInterval(beat);
      Object.assign(state, patch ?? {}, { running: false, finishedAt: Date.now(), error });
      try {
        write();
        await queue;
      } finally {
        local().delete(key);
      }
    },
  };
}
