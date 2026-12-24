// What a booked meeting shows of the booking pages: the question about its
// event in the calendar, and handing it to somebody else of the team. The
// shell registers both as slots (modules/app-shell/ui/host-registration.ts)
// for modules/scheduling/ui/meeting-view.tsx; one chunk.
export { CalendarChanged } from "@/modules/appointments/ui/calendar-question";
export { HostChange } from "@/modules/appointments/ui/host-change";
