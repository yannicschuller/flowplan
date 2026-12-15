type StorageState = {
  flowplanStorage?: {
    draining: boolean;
    again: boolean;
    timer?: ReturnType<typeof setInterval>;
    prune?: ReturnType<typeof setInterval>;
    pruneSoon?: ReturnType<typeof setTimeout>;
    pruning?: boolean;
    unlisten?: () => void;
    settled?: PromiseWithResolvers<void>;
    hydrated?: Promise<void>;
  };
};
const holder: typeof globalThis & StorageState = globalThis;
export const state: StorageState = holder;

// The database is closed and opened again (modules/platform/db.ts, reopenDatabase).
export function stopStorage() {
  const s = state.flowplanStorage;
  if (s?.timer) clearInterval(s.timer);
  if (s?.prune) clearInterval(s.prune);
  if (s?.pruneSoon) clearTimeout(s.pruneSoon);
  s?.unlisten?.();
  state.flowplanStorage = undefined;
}
