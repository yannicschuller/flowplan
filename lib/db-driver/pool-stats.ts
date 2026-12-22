// On its own, without the drivers: instrumentation.ts hands it to the cluster
// before anything of the server's core is loaded (lib/server-core.ts).
import type { Db } from "./types";

const holder = globalThis as unknown as { flowplanAsyncDb?: Db };

// Connections per process (FLOWPLAN_PG_POOL, default 10). With several
// instances: instances × pool (+1 each for the leader election in cluster
// mode) must stay below the server's max_connections.
export const poolSize = () => Math.max(1, Math.min(500, Number(process.env.FLOWPLAN_PG_POOL) || 10));

// The Postgres pool of this process, for the system view and the heartbeat
// (null on SQLite or before the first use).
export function poolStats(): { size: number; total: number; idle: number; waiting: number } | null {
  const current = holder.flowplanAsyncDb as (Db & { pool?: { totalCount: number; idleCount: number; waitingCount: number } }) | undefined;
  const pool = current?.pool;
  if (!pool) return null;
  return { size: poolSize(), total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount };
}
