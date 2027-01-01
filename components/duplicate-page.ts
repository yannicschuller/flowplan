"use client";
// "Duplicate" of a page, from its own menu and from the list: the copy opens
// when it is there. Chosen again meanwhile, it does not make a second one.
import { tr } from "@/lib/locale-tag";
import { withBusyToast } from "./busy-toast";

const running = new Set<string>();

export async function duplicatePage(
  pageId: string,
  send: (command: { action: "page.duplicate"; pageId: string }) => Promise<unknown>,
  open: (id: string) => unknown,
) {
  if (running.has(pageId)) return;
  running.add(pageId);
  try {
    const result = (await withBusyToast(tr("Wird dupliziert …", "Duplicating …"), send({ action: "page.duplicate", pageId }))) as { id?: unknown } | undefined;
    if (result?.id) void open(String(result.id));
  } finally {
    running.delete(pageId);
  }
}
