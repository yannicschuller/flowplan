// Opens "Kalender verbinden" (components/calendar-wizard.tsx, held by
// components/workspace-app.tsx) from anywhere – the settings, a database's
// "Kalender-Sync", the command palette – without loading the wizard there.
// `pageId`/`viewId`: opened from a database (its view preselected);
// `journalId`: from a journal (its day bar takes an iCal link).
export const CONNECT_CALENDAR_EVENT = "flowplan:connect-calendar";
export type ConnectCalendar = { pageId?: string; viewId?: string; journalId?: string };
// Sent when the wizard closes: lists of connections load again.
export const CALENDAR_CHANGED_EVENT = "flowplan:calendar-changed";
export const connectCalendar =(detail: ConnectCalendar = {}) => window.dispatchEvent(new CustomEvent<ConnectCalendar>(CONNECT_CALENDAR_EVENT, { detail }));
