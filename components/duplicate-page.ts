"use client";
// "Duplicate" of a page, from its own menu and from the list: the copy opens
// when it is there. Chosen again meanwhile, it does not make a second one.
import type { Act } from "./copy-run";
import { reportError } from "./ui";

// Where a tab keeps the copies it waits for (components/copy-run.ts).
export const COPIES_KEPT = "flowplan-copies";
export function resumeCopies(onDone: () => void) {
  try {
    if (!sessionStorage.getItem(COPIES_KEPT)) return;
  } catch {
    return;
  }
  void import("./copy-run").then((m) => m.followKeptCopies(onDone)).catch(() => {});
}

const running = new Set<string>();

export async function duplicatePage(pageId: string, act: Act, open: (id: string) => unknown) {
  if (running.has(pageId)) return;
  running.add(pageId);
  try {
    const { copyWithToast } = await import("./copy-run");
    const copy = await copyWithToast({ action: "page.duplicate", pageId }, act);
    if (copy?.id) void open(String(copy.id));
  } catch (error) {
    reportError(error);
  } finally {
    running.delete(pageId);
  }
}
