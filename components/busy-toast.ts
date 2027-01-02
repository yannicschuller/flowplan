"use client";
// Work that goes on after its menu or dialog has closed ("Duplicating …"):
// said with a spinner, but only once it takes a moment, and taken away when
// it is done. An error says itself, over the spinner.
import { dismissToast, showToast } from "./toast";

const AFTER_MS = 400;

export async function withBusyToast<T>(text: string, work: Promise<T>): Promise<T> {
  let shown: number | undefined;
  const timer = setTimeout(() => {
    shown = showToast({ text, tone: "busy" });
  }, AFTER_MS);
  try {
    return await work;
  } finally {
    clearTimeout(timer);
    if (shown !== undefined) dismissToast(shown);
  }
}
