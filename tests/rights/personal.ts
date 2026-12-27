// What belongs to a person and what people say to each other: own settings,
// journals, reminders, capture (personal-*.ts), chat, meetings, bookings.
import type { Area } from "./matrix";
import { appointments } from "./personal-appointments";
import { chat } from "./personal-chat";
import { pages } from "./personal-pages";
import { scheduling } from "./personal-scheduling";
import { settings } from "./personal-settings";

export const personal: Area = { ...settings, ...pages, ...chat, ...scheduling, ...appointments };
