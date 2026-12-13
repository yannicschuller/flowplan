// The push dispatch, late-bound: modules/notifications/push.ts
// registers its dispatchPush here when it loads, and the security
// detection rules (modules/auth/security-detect.ts) call through this
// slot instead of importing push.ts, whose closure reaches the chat
// and call modules. The incident notification itself is a database
// row (the ingest triggers queue its push and messenger deliveries),
// so a process that never loads push.ts – a secondary serving
// process, a job-worker thread – loses only the immediate flush: the
// primary process's push and messenger workers deliver the queued
// rows on their next round (30 s and 15 s). The primary process loads
// push.ts in instrumentation.ts, which registers the slot there.
type PushDispatcher = () => Promise<void> | void;
let dispatcher: PushDispatcher | undefined;
export function setPushDispatcher(fn: PushDispatcher) {
  dispatcher = fn;
}
export function dispatchPushNow() {
  return dispatcher?.();
}
