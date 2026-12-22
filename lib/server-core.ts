// The door from the server's start into its core (lib/api.ts and what it
// brings): everything instrumentation.ts and lib/mail-relay-install.ts need of
// it, loaded with one import().
//
// One door on purpose. The build works out every path through nested import()s
// (turbopackServerSideNestedAsyncChunking, next.config.ts). With an import()
// per timed job and check these were hundreds of thousands: the compile took
// over 10 minutes instead of 4 and ran out of memory. With the core loaded
// first there is next to nothing left to work out. The API route has it all
// through ordinary imports (app/api/[...path]/route.ts).
// tests/server-core.test.ts keeps it that way.
import "./api";
export { startOpening } from "./db-driver";
export { captureError } from "./error-details";
export { setupHint, setupWarning } from "./local-auth";
export { handleMailRelayUpgrade } from "./mail-relay";
export { routeKey } from "./metrics";
export { startMetricsWorker } from "./metrics-worker";
export { startRestartWorker } from "./restarts/history";
export { startWorkers } from "./server-workers";
