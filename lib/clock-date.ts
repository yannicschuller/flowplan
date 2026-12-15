import { currentClockHours } from "./clock";
import { formatDateValueFor } from "./date-values";
import { LOCALE_TAG } from "./locale-tag";

// A date value (a date reminder's, #1157) in the page's language and the
// person's clock. Its own module: lib/clock.ts is on every page (the
// sign-in page too) and must not pull in the Temporal polyfill of
// lib/date-values.ts.
export function formatDateValueHere(value: string, zone: string): string {
  return formatDateValueFor(value, zone, LOCALE_TAG, currentClockHours(LOCALE_TAG));
}
