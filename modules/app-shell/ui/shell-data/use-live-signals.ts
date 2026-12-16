import { useRef } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { visiblePoll } from "@/modules/app-shell/visible-poll";
import { LIVE_REFRESH_MS, POLL_REFRESH_MS, PRESENCE_REFRESH_MS, useWorkspaceSignals } from "@/modules/ui/ui/use-workspace-signals";
import { useNotificationSoundAlerts } from "@/modules/notifications/ui/use-notification-sound-alerts";
import { refreshFailed } from "../background-tasks";
import type { PageDataState } from "./use-page-data";
import type { TaskDay } from "./use-task-day";
export function useLiveSignals({ core, taskDay }: { core: PageDataState; taskDay: TaskDay }) {
  "use no memo";
  const { boot, currentId, refresh, signedOut } = core;
  const { backgroundRefresh } = taskDay;
  // The workspace's live signal (#383, modules/ui/ui/workspace-live.ts): what
  // changed is fetched when it changes; the timed refresh below is then
  // only a safety net.
  // "Ton bei neuen Benachrichtigungen" (#401): new notifications make a
  // short sound in one open tab.
  const notificationSoundCheck = useRef<() => void>(() => {});
  const live = useWorkspaceSignals(boot.user.id, boot.workspace.id, currentId, refresh, notificationSoundCheck, !signedOut);
  useNotificationSoundAlerts(boot.user.id, boot.notifications, live, notificationSoundCheck);
  useSubscription(() => {
    // Paused while the tab is hidden, made up for when it is shown (#383).
    // One background refresh at a time: a slow one (or the day check's
    // above) is waited for, not joined by another.
    return visiblePoll(() => {
      if (backgroundRefresh.current) return;
      backgroundRefresh.current = true;
      refresh()
        .finally(() => {
          backgroundRefresh.current = false;
        })
        .catch(refreshFailed);
    }, live ? LIVE_REFRESH_MS : POLL_REFRESH_MS);
  }, [refresh, live, backgroundRefresh]);
  // With the signal, the open page in between: the person stays present on it.
  useSubscription(() => {
    if (!live) return () => {};
    let polling = false;
    return visiblePoll(() => {
      if (polling) return;
      polling = true;
      refresh({ boot: false })
        .finally(() => {
          polling = false;
        })
        .catch(refreshFailed);
    }, PRESENCE_REFRESH_MS);
  }, [refresh, live]);
}
