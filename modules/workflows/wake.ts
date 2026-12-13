// The wake signal of the workflow queue (./queue.ts): a write that queued a
// step or an event wakes this instance's queue and, over the cluster bus,
// the others. The queue hands over its pump when its worker starts
// (startWorkflowWorker); until then this instance has nothing to wake.
import { publish } from "@/modules/platform/cluster/bus";
import { afterTransaction } from "@/modules/platform/db-driver/context";

const holder: typeof globalThis & { flowplanWorkflowPump?: () => Promise<void> } = globalThis;

export function setPump(pump: () => Promise<void>) {
  holder.flowplanWorkflowPump = pump;
}

// Wakes this instance's queue (soon, not inside the caller's transaction).
export function wake() {
  const pump = holder.flowplanWorkflowPump;
  if (pump) setTimeout(() => pump(), 0).unref?.();
}
// After a write that queued something: this instance and the others – once
// the caller's transaction has ended (right away without one). Sent before
// the COMMIT, the others would claim before the row is visible, find
// nothing and sleep until their next poll.
export function wakeAfterCommit() {
  afterTransaction(() => {
    wake();
    publish("workflow:wake", 1);
  });
}
