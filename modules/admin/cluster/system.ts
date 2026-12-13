// Administration → Überwachung → System: how this installation runs –
// single container or cluster, the database (kind, version, pool), Redis,
// the object storage, the instances alive, the leader and what the
// distributed queues hold. Part of the monitoring overview
// (modules/admin-console/admin-monitoring.ts); no secrets (hosts only, no credentials).
import { errorMessage } from "@/modules/platform/error-message";
import { and, count as countRows, eq, gt, isNull, lt, lte, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { mailQueueTable } from "@/modules/platform/db-schema/mail-queue";
import { messengerDeliveriesTable } from "@/modules/platform/db-schema/messenger-deliveries";
import { pushDeliveriesTable } from "@/modules/platform/db-schema/push-deliveries";
import { storageQueueTable } from "@/modules/platform/db-schema/storage-queue";
import { webhookDeliveriesTable } from "@/modules/platform/db-schema/webhook-deliveries";
import { database, poolStats } from "@/modules/platform/db-driver";
import { postgresTimeouts } from "@/modules/platform/db-driver/postgres";
import { clusterMode, instanceId } from "@/modules/platform/cluster/config";
import { busStats, redis } from "@/modules/platform/cluster/bus";
import { checkBucket, checkDatabase, checkRedis, type Check } from "@/modules/platform/cluster/health";
import { liveInstances, type InstanceBeat } from "@/modules/platform/cluster/instances";
import { isLeader, leaderError, leaderSince } from "@/modules/platform/cluster/leader";
import { storageConfig, storageStatus } from "@/modules/platform/storage";
import { secondInstances, type SecondInstance } from "@/modules/platform/cluster/single-instance";
import { waitingContainer, type WaitingContainer } from "@/modules/platform/cluster/data-dir-lock";
import { litestreamStatus, type LitestreamStatus } from "@/modules/admin/litestream-health";

export type SystemOverview = {
  mode: "single" | "cluster";
  instance: string;
  database: {
    kind: "sqlite" | "postgres";
    version: string | null;
    check: Check;
    pool: { size: number; total: number; idle: number; waiting: number } | null;
    timeouts: { statementMs: number; lockMs: number; idleInTransactionMs: number } | null;
  };
  redis: { check: Check; version: string | null; host: string; published: number; received: number; failed: number } | null;
  objectStorage: { configured: boolean; host: string | null; bucket: string | null; check: Check | null; pending: number | null; retrying: boolean };
  instances: InstanceBeat[];
  instancesError: string | null;
  leader: { id: string | null; self: boolean; since: number | null; error: string | null };
  queues: { storageDue: number; storageInFlight: number; mailDue: number; pushDue: number; webhooksDue: number; messengersDue: number };
  // PostgreSQL without cluster mode: instances that run against the same
  // database without the single-instance lock (modules/platform/cluster/single-instance.ts).
  secondInstances: SecondInstance[];
  // SQLite: a second container on the same data folder waits for its lock
  // (docker/entrypoint.sh, modules/platform/cluster/data-dir-lock.ts).
  waitingContainer: WaitingContainer | null;
  // SQLite with Litestream: whether the replica in the bucket is stuck and
  // its repair (modules/admin/litestream-health.ts); null when it does not apply.
  litestream: LitestreamStatus | null;
};

const count = async (table: PgTable, where: SQL | undefined) => Number((await orm.select({ n: countRows() }).from(table).where(where))[0]?.n || 0);
const sq = storageQueueTable,
  mq = mailQueueTable,
  pd = pushDeliveriesTable,
  wd = webhookDeliveriesTable,
  md = messengerDeliveriesTable;
const hostOf = (url: string) => {
  try {
    const parsed = new URL(url);
    return parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
  } catch {
    return "";
  }
};

async function databaseVersion(kind: "sqlite" | "postgres") {
  try {
    // Raw: server catalog functions, one per database.
    if (kind === "postgres") return (await one<{ v: string }>("SELECT current_setting('server_version') AS v"))?.v ?? null;
    return (await one<{ v: string }>("SELECT sqlite_version() AS v"))?.v ?? null; // sqlite-only
  } catch {
    return null;
  }
}
async function redisVersion() {
  try {
    const info = String(await redis().command("INFO", "server"));
    return /redis_version:([^\r\n]+)/.exec(info)?.[1] ?? null;
  } catch {
    return null;
  }
}

export async function systemOverview(now = Date.now()): Promise<SystemOverview> {
  const cluster = clusterMode();
  const kind = database().backend;
  const config = storageConfig();
  const [dbCheck, version] = await Promise.all([checkDatabase(), databaseVersion(kind)]);
  let instances: InstanceBeat[] = [];
  let instancesError: string | null = null;
  try {
    instances = await liveInstances(now);
  } catch (error) {
    instancesError = errorMessage(error) || "Unknown error";
  }
  const leaderEntry = instances.find((i) => i.leader);
  const mirror = await storageStatus().catch(() => ({ enabled: false as const }));
  const timeouts = kind === "postgres" ? postgresTimeouts() : null;
  const bus = busStats();
  return {
    mode: cluster ? "cluster" : "single",
    instance: instanceId(),
    database: {
      kind,
      version,
      check: dbCheck,
      pool: poolStats(),
      timeouts: timeouts && { statementMs: timeouts.statementTimeout, lockMs: timeouts.lockTimeout, idleInTransactionMs: timeouts.idleInTransactionTimeout },
    },
    redis: cluster
      ? { check: await checkRedis(), version: await redisVersion(), host: hostOf(process.env.REDIS_URL || ""), published: bus.published, received: bus.received, failed: bus.failed }
      : null,
    objectStorage: {
      configured: !!config,
      host: config ? hostOf(config.endpoint) : null,
      bucket: config?.bucket ?? null,
      check: cluster && config ? await checkBucket(now) : null,
      pending: mirror.enabled ? mirror.pending : null,
      retrying: mirror.enabled ? mirror.failing : false,
    },
    instances,
    instancesError,
    leader: {
      id: cluster ? (isLeader() ? instanceId() : (leaderEntry?.id ?? null)) : instanceId(),
      self: isLeader(),
      since: cluster ? (isLeader() ? leaderSince() : null) : null,
      error: cluster ? leaderError() : null,
    },
    queues: {
      storageDue: config ? await count(sq, lte(sq.next_at, now)) : 0,
      storageInFlight: config ? await count(sq, and(gt(sq.next_at, now), eq(sq.attempts, 0))) : 0,
      mailDue: await count(mq, and(isNull(mq.sent_at), lt(mq.attempts, 8), lte(mq.next_at, now))),
      pushDue: await count(pd, and(isNull(pd.delivered_at), lt(pd.attempts, 5), lte(pd.available_at, now))),
      webhooksDue: await count(wd, and(isNull(wd.delivered_at), lte(wd.next_at, now))),
      messengersDue: await count(md, and(isNull(md.delivered_at), lte(md.available_at, now))),
    },
    secondInstances: await secondInstances(now),
    waitingContainer: waitingContainer(now),
    litestream: await litestreamStatus(),
  };
}
