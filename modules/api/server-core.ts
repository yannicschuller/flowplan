// The door from the server's start into its core (modules/api/api.ts and what it
// brings): everything instrumentation.ts needs of
// it, loaded with one import().
//
// One door on purpose (upstream's, whose build had to work out every path
// through nested import()s): a new job or check of the start belongs here or
// into server-workers.ts, so the API route and the start share one list. The
// API route has it all through ordinary imports (app/api/[...path]/route.ts).
// tests/server-core.test.ts keeps it that way.
import "./api";
export { startOpening } from "@/modules/platform/db-driver";
export { captureError } from "@/modules/platform/error-details";
export { setupHint, setupWarning } from "@/modules/auth/local-auth";
export { routeKey } from "@/modules/platform/metrics";
export { startMetricsWorker } from "@/modules/admin/metrics-worker";
export { startRestartWorker } from "@/modules/admin/restarts/history";
export { startWorkers } from "./server-workers";
