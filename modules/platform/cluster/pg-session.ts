// Dedicated PostgreSQL connections per process, outside the pool, for
// what needs a session of its own: LISTEN (notifications arrive on the
// connection that listens) and the leader's session-level advisory lock
// (modules/platform/cluster/leader.ts; held as long as the connection lives, so a crashed
// or cut-off leader frees it by itself) on one, the locks of the leader's
// running rounds on a second ("duties"). Each reconnects with a growing
// pause (and listens again); the leader election learns that its lock is
// gone.
import pg from "pg";
import { z } from "zod";
import { postgresSchema, postgresSessionUrl } from "../db-driver/context";
import { configureTypes } from "../db-driver/pg-types.mjs";
import { errorMessage } from "../error-message";

configureTypes(pg);

const readOnlyFailure = z.object({ code: z.literal("25006") });

type Listener = (payload: string) => void;
type State = {
  name: Name;
  client: pg.Client | null;
  connecting: Promise<pg.Client> | null;
  listeners: Map<string, Set<Listener>>;
  // Bumped on every new connection: session-level state (locks) of an
  // older one is gone.
  generation: number;
  attempt: number;
  closed: boolean;
  lastError: string | null;
  timer?: ReturnType<typeof setTimeout>;
  // Queries in flight on this connection (see on()).
  busy: number;
};
// "session": LISTEN and the leader lock. "duties": the per-duty locks of
// the leader's rounds (modules/platform/cluster/leader.ts) – on a connection of their
// own, so that losing the leader's connection does not also drop the lock
// of a round still running on it.
type Name = "session" | "duties";
const holder: typeof globalThis & { flowplanPgSession?: State; flowplanPgSessions?: Map<Name, State> } = globalThis;
const fresh = (name: Name): State => ({ name, client: null, connecting: null, listeners: new Map(), generation: 0, attempt: 0, closed: false, lastError: null, busy: 0 });
const state = (name: Name = "session"): State => {
  const all = (holder.flowplanPgSessions ??= new Map());
  let s = all.get(name);
  if (!s) all.set(name, (s = name === "session" ? (holder.flowplanPgSession ??= fresh(name)) : fresh(name)));
  return s;
};

// Channel names are per schema: tests run one schema per process on one
// database, and two installations may share a database.
export const channelName = (base: string) => `${base}_${postgresSchema()}`.slice(0, 63);
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

export function sessionGeneration() {
  return state().generation;
}
export function sessionConnected() {
  return !!state().client;
}
export function sessionError() {
  return state().lastError;
}

// The connection, opened if needed.
export function sessionClient(name: Name = "session"): Promise<pg.Client> {
  const s = state(name);
  if (s.client) return Promise.resolve(s.client);
  return (s.connecting ??= open(s).finally(() => {
    s.connecting = null;
  }));
}

async function open(s: State): Promise<pg.Client> {
  const url = postgresSessionUrl();
  if (!url) throw new Error("No PostgreSQL database (DATABASE_URL)");
  s.closed = false;
  const client = new pg.Client({
    connectionString: url,
    options: `-c search_path=${postgresSchema()} -c statement_timeout=30000 -c idle_in_transaction_session_timeout=60000`,
    application_name: `flowplan-${s.name}${process.env.FLOWPLAN_INSTANCE_ID ? `:${process.env.FLOWPLAN_INSTANCE_ID}` : ""}`.slice(0, 63),
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
  });
  client.on("error", (error) => {
    s.lastError = error.message;
  });
  client.on("notification", (message) => {
    for (const listener of s.listeners.get(message.channel) ?? [])
      try {
        listener(message.payload ?? "");
      } catch (error) {
        console.error("Postgres notification handler failed", error);
      }
  });
  client.on("end", () => {
    if (s.client !== client) return;
    s.client = null;
    if (s.closed) return;
    const pause = Math.min(10_000, 250 * 2 ** s.attempt++);
    reconnect(s, pause);
  });
  try {
    await client.connect();
  } catch (error) {
    s.lastError = errorMessage(error) ?? "PostgreSQL connection failed";
    const pause = Math.min(10_000, 250 * 2 ** s.attempt++);
    if (s.listeners.size && !s.closed) reconnect(s, pause);
    throw error;
  }
  for (const channel of s.listeners.keys()) await client.query(`LISTEN ${quote(channel)}`);
  // An idle connection must not keep scripts and tests alive (a query in
  // flight does, see on()).
  if (!s.busy) socket(client)?.unref?.();
  s.client = client;
  s.generation++;
  s.attempt = 0;
  s.lastError = null;
  return client;
}

function reconnect(s: State, pause: number) {
  s.timer = setTimeout(() => {
    sessionClient(s.name).catch((error) => {
      s.lastError = errorMessage(error) ?? "PostgreSQL connection failed";
    });
  }, pause);
  s.timer.unref?.();
}

// Calls `listener` for every NOTIFY on `channel` (the full name, see
// channelName()). Returns the function that stops listening.
export async function listen(channel: string, listener: Listener): Promise<() => void> {
  const s = state();
  let set = s.listeners.get(channel);
  const first = !set;
  if (!set) s.listeners.set(channel, (set = new Set()));
  set.add(listener);
  if (first && s.client) await on("session", (client) => client.query(`LISTEN ${quote(channel)}`));
  else if (!s.client) await sessionClient();
  return () => {
    set.delete(listener);
    if (!set.size) {
      s.listeners.delete(channel);
      s.client?.query(`UNLISTEN ${quote(channel)}`).catch(() => console.error("PostgreSQL UNLISTEN failed"));
    }
  };
}

// A query on the session connection (advisory locks of the leader).
export async function sessionQuery<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values: unknown[] = []) {
  return await on("session", (client) => client.query<T>(text, values));
}
// A query on the duties connection (the locks of running leader rounds).
export async function dutySessionQuery<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values: unknown[] = []) {
  return await on("duties", (client) => client.query<T>(text, values));
}
// After a failover the old primary may still accept this connection as a
// read-only standby (25006 read_only_sql_transaction): it is closed, and
// the reconnect (above) reaches the address again – the new primary. The
// locks held on it are gone with it, which the leader election notices
// (a new generation).
//
// While a query is in flight the connection keeps the process alive: with
// the socket unref'd, a process waiting only for this answer would find its
// event loop empty and end (or run its "beforeExit" handlers – the tests
// drop their schema there) before the answer arrives.
async function on<T>(name: Name, fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const s = state(name);
  const client = await sessionClient(name);
  s.busy++;
  socket(client)?.ref?.();
  try {
    return await fn(client);
  } catch (error) {
    if (readOnlyFailure.safeParse(error).success) {
      s.lastError = errorMessage(error) ?? "PostgreSQL session is read-only";
      client.end().catch(() => console.error("Failed to close read-only PostgreSQL session"));
    }
    throw error;
  } finally {
    if (!--s.busy) for (const c of new Set([client, s.client])) if (c) socket(c)?.unref?.();
  }
}
function socket(client: pg.Client) {
  const stream: pg.Connection["stream"] & { ref?: () => void; unref?: () => void } = client.connection?.stream;
  return stream;
}
export const dutySessionGeneration = () => state("duties").generation;

// Closes both connections (graceful shutdown, tests).
export async function closeSession() {
  await Promise.all(
    (["session", "duties"] as const).map(async (name) => {
      const s = state(name);
      s.closed = true;
      if (s.timer) clearTimeout(s.timer);
      const client = s.client;
      s.client = null;
      s.listeners.clear();
      await client?.end().catch(() => console.error("Failed to close PostgreSQL session"));
    }),
  );
}
