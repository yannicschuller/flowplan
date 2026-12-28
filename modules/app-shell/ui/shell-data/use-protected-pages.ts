import { announceLock } from "@/modules/page-locks/unlock-signal";
import { useUnlockWatch } from "@/modules/documents/ui/use-unlock-watch";
import type { PageDataState } from "./use-page-data";
export function useProtectedPages({ core }: { core: PageDataState }) {
  "use no memo";
  const { act, data, dataRef, refresh } = core;
  // "Passwort wieder verlangen" on an unlocked protected page (#950): the space closes
  // for this session.
  const lockProtectedNow = async () => {
    const spaceId = dataRef.current?.protection?.spaceId;
    if (!spaceId) return;
    if (await act({ action: "protection.lock", spaceId })) {
      // The other tabs of this browser show the lock screen too.
      announceLock(`protected:${spaceId}`);
      await refresh({ page: true });
    }
  };
  // The open page behind a protection or a journal PIN shows its lock
  // screen once the unlock ends, without a reload (modules/documents/ui/unlock-watch.ts).
  useUnlockWatch(data, () => refresh({ boot: false }));
  return { lockProtectedNow };
}
export type ProtectedPages = ReturnType<typeof useProtectedPages>;
