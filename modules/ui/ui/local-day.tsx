"use client";
// A day on a page the server renders for everybody (shared pages): the
// server does not know where the reader is and writes the day in UTC; in the
// browser it becomes the day it was there.
import { useSyncExternalStore } from "react";
import { displayDate } from "@/modules/shared/display-date";

export function localDay(at: number, tag: string, long: boolean, timeZone?: string): string {
  return long ? new Date(at).toLocaleDateString(tag, { day: "numeric", month: "long", year: "numeric", timeZone }) : displayDate(at, timeZone);
}
const never = () => () => {};
export function LocalDay({ at, tag, long = false }: { at: number; tag: string; long?: boolean }) {
  const text = useSyncExternalStore(
    never,
    () => localDay(at, tag, long),
    () => localDay(at, tag, long, "UTC"),
  );
  return <time dateTime={new Date(at).toISOString()}>{text}</time>;
}
