"use client";
// The words for a conversation's name (#951): "Allgemein", "Nur du" and –
// for channels of end-to-end encrypted spaces (schema 171) – the name
// decrypted with the space key once it is unlocked ("Verschlüsselter
// Kanal" until then).
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useCallback, useMemo } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { decryptChats, decryptedChat, openSpace, openedSpace, useE2ee } from "@/modules/auth/ui/e2ee-store";
import type { ChannelSummary } from "@/modules/chat/chat";

// The name is bound to its channel as "<channel>/name" (modules/auth/e2ee.ts encryptChat).
export const NAME_PART = "name";

export function useChatWords(channels: readonly (Pick<ChannelSummary, "id" | "spaceId"> & { nameCipher?: string | null })[]) {
  const t = useT();
  const e2ee = useE2ee();
  const locked = useMemo(() => channels.filter((c) => c.nameCipher && c.spaceId), [channels]);
  const decryptNames = useCallback(async (signal: AbortSignal) => {
    if (!e2ee.unlocked) return;
    for (const { spaceId, id, nameCipher } of locked) {
      if (signal.aborted) return;
      if (!spaceId || !nameCipher) continue;
      if (!openedSpace(spaceId)) {
        try {
          await openSpace(spaceId);
        } catch {
          continue;
        }
      }
      if (!signal.aborted) await decryptChats(spaceId, id, [{ id: NAME_PART, cipher: nameCipher }]);
    }
  }, [e2ee.unlocked, locked]);
  useAbortableTask(decryptNames, { onError: () => console.warn("Chat name decryption failed") });
  return useMemo(
    () => ({
      general: t("Allgemein", "General"),
      self: t("Nur du", "Just you"),
      locked: t("Verschlüsselter Kanal", "Encrypted channel"),
      decrypt: (cipher: string) => decryptedChat(NAME_PART, cipher),
    }),
    // The revision moves when something was decrypted or the keys locked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, e2ee.revision],
  );
}
