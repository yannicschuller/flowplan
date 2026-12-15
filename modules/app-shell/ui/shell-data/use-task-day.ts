import { deviceZone, zoneCookie, zoneFromCookies } from "@/modules/shared/person-day";
import { localToday } from "@/modules/document-model/task-due";
import { useCallback, useRef } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { refreshFailed } from "../background-tasks";
import type { PageDataState } from "./use-page-data";
export function useTaskDay({ core }: { core: PageDataState }) {
  "use no memo";
  const { boot, refresh } = core;
  // "Meine Aufgaben" counts the person's day (#1112, modules/shared/person-day.ts):
  // the device's time zone goes to the server in a cookie – written when it
  // differs (first load, after travelling) – and a count made for another
  // day than the device's is fetched again once. Around midnight the timed
  // refresh brings the new day's count (modules/platform/kept-answers.ts keeps nothing
  // across a quarter hour).
  // That fetch counts as a background refresh: the timed one below waits
  // while it is under way (backgroundRefresh), as for its own.
  const dayChecked = useRef("");
  const backgroundRefresh = useRef(false);
  const checkTaskDay = useCallback(async () => {
    const zone = deviceZone();
    if (!zone) return;
    if (zoneFromCookies(document.cookie) !== zone) document.cookie = zoneCookie(zone);
    const day = localToday();
    if (!boot.taskDay || boot.taskDay === day || dayChecked.current === `${boot.taskDay}|${day}`) return;
    dayChecked.current = `${boot.taskDay}|${day}`;
    if (backgroundRefresh.current) return;
    backgroundRefresh.current = true;
    await refresh({ page: false })
      .catch(refreshFailed)
      .finally(() => {
        backgroundRefresh.current = false;
      });
  }, [boot.taskDay, refresh]);
  useAbortableTask(checkTaskDay, { onError: refreshFailed });
  return { backgroundRefresh };
}
export type TaskDay = ReturnType<typeof useTaskDay>;
