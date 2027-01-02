"use client";
// "Duplicate" of a page, from its own menu and from the list: the copy opens
// when it is there. Chosen again meanwhile, it does not make a second one.
import { flushOpenDocuments } from "@/lib/document-flush";
import { tr } from "@/lib/locale-tag";
import { withBusyToast } from "./busy-toast";
import { reportError } from "./ui";

const running = new Set<string>();

export async function duplicatePage(
  pageId: string,
  send: (command: { action: "page.duplicate"; pageId: string }) => Promise<unknown>,
  open: (id: string) => unknown,
) {
  if (running.has(pageId)) return;
  running.add(pageId);
  // The server copies what is stored: the last words typed go first.
  const copy = async () => {
    await flushOpenDocuments();
    return await send({ action: "page.duplicate", pageId });
  };
  try {
    const result = (await withBusyToast(tr("Wird dupliziert …", "Duplicating …"), copy())) as { id?: unknown } | undefined;
    if (result?.id) void open(String(result.id));
  } catch (error) {
    reportError(error);
  } finally {
    running.delete(pageId);
  }
}
