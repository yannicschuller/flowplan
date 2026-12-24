// Every minute on the cluster's leader, with the calendar sync's own round
// (modules/calendar/calendar-sync.ts startCalendarSyncWorker): the calendars of open
// booking pages, entries that did not work the first time, and what became
// of those that did (#1666).
import { workersPaused } from "@/modules/instance/instance-read-only";
import { checkEntered, work } from "./calendar-events";
import { calendarsRound } from "./calendars";

export async function appointmentCalendarsRound(now = Date.now()) {
  if (await workersPaused()) return;
  await work(now);
  await checkEntered(now);
  await calendarsRound(now);
}
