// What belongs to a person and what people say to each other: own settings,
// journals, reminders, capture (personal-*.ts), chat, meetings, bookings.
import type { Area } from "./matrix";
import { pages } from "./personal-pages";
import { settings } from "./personal-settings";

export const personal: Area = { ...settings, ...pages };
