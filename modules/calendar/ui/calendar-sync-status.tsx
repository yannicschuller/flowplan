"use client";
// Upstream's home of what the calendar sync shows outside the settings (the
// database's "Kalendersynchronisation" dialog, the connect wizard). The fork
// keeps these where they were before: the provider's name in
// modules/calendar/calendar-sync-view.ts, MappingStatus and syncedAt in
// ./calendar-mapping-status.tsx (with their Tailwind utilities). Kept apart
// from ./calendar-connections.tsx so a database page does not load the
// whole settings list.
export type { CalendarSyncStatus } from "@/modules/calendar/calendar-sync-view";
export { providerName } from "@/modules/calendar/calendar-sync-view";
export { MappingStatus, syncedAt } from "./calendar-mapping-status";
