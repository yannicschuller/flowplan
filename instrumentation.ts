export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // The mail client's relay (lib/mail-relay.ts, docs/specs/mail.md): a
    // WebSocket at /api/mail/relay, taken from the HTTP server's `upgrade`
    // events before Next.js sees them. Installed before the peer stamp
    // below, so the stamp (which wraps it) runs first.
    {
      const [{ installMailRelay }, http] = await Promise.all([import("./lib/mail-relay-install"), import("node:http")]);
      installMailRelay(http.Server);
    }
    // WebDAV (#1663): PROPFIND, LOCK … below /api/webdav reach their route
    // handler as POST (lib/webdav-install.ts).
    {
      const [{ installWebdavMethods }, http] = await Promise.all([import("./lib/webdav-install"), import("node:http")]);
      installWebdavMethods(http.Server);
    }
    // The size of downloads, which Next.js leaves out (lib/body-length.ts).
    {
      const [{ installBodyLength }, http] = await Promise.all([import("./lib/body-length"), import("node:http")]);
      installBodyLength(http.ServerResponse);
    }
    // Sign-in through a reverse proxy (AUTH_PROXY_USER_HEADER): the address
    // of each request's connection, which Next.js does not pass on, is
    // stamped into the request (lib/proxy-auth-config.ts). As early as
    // possible; requests before it count as coming from an unknown peer.
    if (process.env.AUTH_PROXY_USER_HEADER?.trim()) {
      const [{ installPeerStamp }, http] = await Promise.all([import("./lib/proxy-auth-config"), import("node:http")]);
      installPeerStamp(http.Server);
    }
    // Before anything reads it: Node.js's localStorage without a file
    // (lib/node-web-storage.ts, #194).
    const { quietUnconfiguredLocalStorage } = await import("./lib/node-web-storage");
    quietUnconfiguredLocalStorage();
  }
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NEXT_PHASE !== "phase-production-build"
  ) {
    // The server log on disk and the heartbeat for the restart history
    // (Administration → Überwachung → Neustarts): before the first line, so
    // the copy has it; what the previous run left is taken over here, before
    // this run writes anything (lib/restarts/tracker.ts).
    const { installLogCapture } = await import("./lib/restarts/log-file");
    installLogCapture();
    // Several processes on this host (FLOWPLAN_PROCESSES, scripts/processes.mjs):
    // process 1 runs what must run once per host – the restart history, the
    // setup checks and every timed job below; the others only answer
    // requests (lib/cluster/processes.ts, docs/architecture/multi-process.md).
    const { primaryProcess, announceReady } = await import("./lib/cluster/processes");
    const primary = primaryProcess();
    const { buildInfo, versionLine } = await import("./lib/build-info");
    const { startRestartTracker, setTrackerInstance } = await import("./lib/restarts/tracker");
    if (primary) startRestartTracker({ version: buildInfo().version || null });
    // What is running, as the first line Flowplan writes (#194).
    console.log(versionLine());
    // Cluster mode (FLOWPLAN_CLUSTER=1): PostgreSQL, Redis and S3 are
    // checked first – the process exits naming what is missing – then the
    // bus, the leader election and the heartbeat start (lib/cluster). Both
    // modes: a graceful shutdown on SIGTERM/SIGINT.
    const { startInstance } = await import("./lib/cluster/runtime");
    const { poolStats } = await import("./lib/db-driver/pool-stats");
    await startInstance({ pool: poolStats, version: buildInfo().version || null });
    // Event-loop delay and SQLite time for load tests (FLOWPLAN_METRICS_LOOP=1).
    const { startRuntimeMetrics } = await import("./lib/runtime-metrics");
    startRuntimeMetrics();
    // Catalogues of further languages for server-side texts: loaded on first
    // use, not here (lib/i18n-catalogs-server.ts); this only sets up the
    // loader, so a text that comes before its catalogue logs once.
    await import("./lib/i18n-catalogs-server");
    // From here on everything of the server's core comes from this one module
    // (why: lib/server-core.ts). Loaded after the checks above.
    const core = await import("./lib/server-core");
    if (!primary) {
      // Requests per minute and this process's CPU and memory (lib/metrics.ts).
      core.startMetricsWorker();
      return;
    }
    // The database opened (and migrated) before the other processes of the
    // host start (they wait for this; nothing waits outside a group).
    await core.startOpening();
    announceReady();
    // The previous run's end into the restart history, then every five
    // minutes runs of other containers on this data folder that went stale.
    const { instanceId } = await import("./lib/cluster/config");
    setTrackerInstance(instanceId());
    await core.startRestartWorker().catch((e) => console.error("Restart history failed:", (e as Error)?.message));
    // A new instance on a public address without FLOWPLAN_SETUP_TOKEN: the
    // first visitor could create the administrator (lib/local-auth.ts).
    // With the token: where the first account is created (without the token).
    try {
      const warning = await core.setupWarning();
      if (warning) console.warn(warning);
      const hint = await core.setupHint();
      if (hint) console.log(hint);
    } catch (e) {
      console.error("Setup check failed:", (e as Error)?.message);
    }
    // SMTP/LDAP certificates not verified on purpose (#286): never silent.
    const { warnUnverifiedTlsOnce } = await import("./lib/tls-trust");
    warnUnverifiedTlsOnce();
    // Every timed job, after the database is open (lib/server-workers.ts).
    await core.startWorkers();
  }
}

// An error Next.js caught itself (a route handler or server rendering that
// threw, a server action): the request it belongs to keeps it for the error
// details of the monitoring (lib/error-details.ts) – the 5xx answer that
// follows is captured with it. Synchronous and without I/O.
export async function onRequestError(error: unknown, request: { path: string; method: string }, context: { routePath?: string; routeType?: string }) {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { noteRequestError, requestContext } = await import("./lib/request-context");
  if (requestContext()) {
    noteRequestError(error);
    return;
  }
  // No request context (should not happen): kept on its own, with the
  // route file Next.js names – never the path as typed.
  const { captureError, routeKey } = await import("./lib/server-core");
  const route = String(request?.path || "").startsWith("/api/") ? routeKey(request.method, request.path) : `${/^[A-Z]{3,7}$/.test(request?.method || "") ? request.method : "GET"} (pages)`;
  captureError({ method: request?.method, route: context?.routePath ? `${route} [${String(context.routePath).slice(0, 80)}]` : route, status: 500, error });
}
