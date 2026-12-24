import { errorMessage } from "@/modules/platform/error-message";

declare global {
  var flowplanNodeBootstrap: Promise<void> | undefined;
}
type BootstrapOptions = { drainServer?: (deadline: number) => Promise<void> };

// The production launcher waits before listening. The development server
// may evaluate this module repeatedly during HMR or concurrent requests.
export function bootstrapNode(options: BootstrapOptions = {}) {
  const host = globalThis;
  return host.flowplanNodeBootstrap ??= startNode(options);
}

async function prepareNode() {
  // The mail client's relay (modules/mail/mail-relay.ts, docs/specs/mail.md): a
  // WebSocket at /api/mail/relay, taken from the HTTP server's `upgrade`
  // events before the request handler sees them. Installed before the peer
  // stamp below, so the stamp (which wraps it) runs first.
  {
    const [{ installMailRelay }, http] = await Promise.all([import("./modules/mail/mail-relay-install"), import("node:http")]);
    installMailRelay(http.Server);
  }
  // WebDAV (#1663): PROPFIND, LOCK … below /api/webdav reach their route
  // handler as POST (modules/webdav/webdav-install.ts).
  {
    const [{ installWebdavMethods }, http] = await Promise.all([import("./modules/webdav/webdav-install"), import("node:http")]);
    installWebdavMethods(http.Server);
  }
  // Sign-in through a reverse proxy (AUTH_PROXY_USER_HEADER): the address
  // of each request's connection is
  // stamped into the request (modules/auth/proxy-auth-config.ts). As early as
  // possible; requests before it count as coming from an unknown peer.
  if (process.env.AUTH_PROXY_USER_HEADER?.trim()) {
    const [{ installPeerStamp }, http] = await Promise.all([import("./modules/auth/proxy-auth-config"), import("node:http")]);
    installPeerStamp(http.Server);
  }
  // Before anything reads it: Node.js's localStorage without a file
  // (modules/platform/node-web-storage.ts, #194).
  const { quietUnconfiguredLocalStorage } = await import("./modules/platform/node-web-storage");
  quietUnconfiguredLocalStorage();
}

async function startNode({ drainServer }: BootstrapOptions) {
  await prepareNode();
  // The server log on disk and the heartbeat for the restart history
  // (Administration → Überwachung → Neustarts): before the first line, so
  // the copy has it; what the previous run left is taken over here, before
  // this run writes anything (modules/platform/restarts/tracker.ts).
  const { installLogCapture } = await import("./modules/platform/restarts/log-file");
  installLogCapture();
  // Several processes on this host (FLOWPLAN_PROCESSES, scripts/processes.mjs):
  // process 1 runs what must run once per host – the restart history, the
  // setup checks and every timed job below; the others only answer
  // requests (modules/platform/cluster/processes.ts, docs/architecture/multi-process.md).
  const { primaryProcess, announceReady } = await import("./modules/platform/cluster/processes");
  const primary = primaryProcess();
  const { buildInfo, versionLine } = await import("./modules/platform/build-info");
  const { startRestartTracker, setTrackerInstance } = await import("./modules/platform/restarts/tracker");
  if (primary) startRestartTracker({ version: buildInfo().version || null });
  // What is running, as the first line Flowplan writes (#194).
  console.log(versionLine());
  // Cluster mode (FLOWPLAN_CLUSTER=1): PostgreSQL, Redis and S3 are
  // checked first – the process exits naming what is missing – then the
  // bus, the leader election and the heartbeat start (modules/platform/cluster). Both
  // modes: a graceful shutdown on SIGTERM/SIGINT.
  const { startInstance } = await import("./modules/platform/cluster/runtime");
  const { poolStats } = await import("./modules/platform/db-driver/pool-stats");
  // The data steps the database's opening runs (modules/platform/data-steps-registry.ts):
  // registered before anything opens it, in every process of the host.
  await import("./modules/api/data-steps");
  // How worker threads start (modules/platform/job-worker-registry.ts):
  // registered before anything sends a job, in every process of the host.
  await import("./modules/api/job-worker-start");
  await startInstance({ drainServer, pool: poolStats, version: buildInfo().version || null });
  // Event-loop delay and SQLite time for load tests (FLOWPLAN_METRICS_LOOP=1).
  const { startRuntimeMetrics } = await import("./modules/platform/runtime-metrics");
  startRuntimeMetrics();
  // Catalogues of further languages for server-side texts: loaded on first
  // use, not here (modules/i18n/i18n-catalogs-server.ts); this only sets up the
  // loader, so a text that comes before its catalogue logs once. The
  // default language's catalogue is loaded right away: texts outside of a
  // request (timed jobs, e-mails to people without a language) use it.
  const [{ ensureCatalog }, { DEFAULT_LOCALE }] = await Promise.all([import("./modules/i18n/i18n-catalogs-server"), import("./modules/i18n/i18n")]);
  await ensureCatalog(DEFAULT_LOCALE);
  // From here on everything of the server's core comes from this one module
  // (why: modules/api/server-core.ts). Loaded after the checks above.
  const core = await import("./modules/api/server-core");
  if (!primary) {
    // Requests per minute and this process's CPU and memory (modules/platform/metrics.ts).
    core.startMetricsWorker();
    return;
  }
  // The database opened (and migrated) before the other processes of the
  // host start (they wait for this; nothing waits outside a group).
  await core.startOpening();
  announceReady();
  // The previous run's end into the restart history, then every five
  // minutes runs of other containers on this data folder that went stale.
  const { instanceId } = await import("./modules/platform/cluster/config");
  setTrackerInstance(instanceId());
  await core.startRestartWorker().catch((e) => console.error("Restart history failed:", errorMessage(e)));
  // A new instance on a public address without FLOWPLAN_SETUP_TOKEN: the
  // first visitor could create the administrator (modules/auth/local-auth.ts).
  // With the token: where the first account is created (without the token).
  try {
    const warning = await core.setupWarning();
    if (warning) console.warn(warning);
    const hint = await core.setupHint();
    if (hint) console.log(hint);
  } catch (e) {
    console.error("Setup check failed:", errorMessage(e));
  }
  // SMTP/LDAP certificates not verified on purpose (#286): never silent.
  const { warnUnverifiedTlsOnce } = await import("./modules/platform/tls-trust");
  warnUnverifiedTlsOnce();
  // Every timed job, after the database is open (modules/api/server-workers.ts).
  await core.startWorkers();
}

// Attach an uncaught server error to the current request for monitoring.
export async function onRequestError(cause: unknown, request: { path: string; method: string }, context: { routePath?: string; routeType?: string }) {
  const { noteRequestError, requestContext } = await import("./modules/platform/request-context");
  if (requestContext()) {
    noteRequestError(cause);
    return;
  }
  // No request context (should not happen): kept on its own, with the
  // route template – never the path as typed.
  const { captureError, routeKey } = await import("./modules/api/server-core");
  const route = String(request?.path || "").startsWith("/api/") ? routeKey(request.method, request.path) : `${/^[A-Z]{3,7}$/.test(request?.method || "") ? request.method : "GET"} (pages)`;
  captureError({ method: request?.method, route: context?.routePath ? `${route} [${String(context.routePath).slice(0, 80)}]` : route, status: 500, error: cause });
}
