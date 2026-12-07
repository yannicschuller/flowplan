"use client";
// The words for a conversation's name (#951): "Allgemein", "Nur du" and –
// for channels of end-to-end encrypted spaces (schema 171) – the name
// decrypted with the space key once it is unlocked ("Verschlüsselter
// Kanal" until then).
import { useEffect, useMemo } from "react";
import { useT } from "../i18n";
import { decryptChats, decryptedChat, openSpace, openedSpace, useE2ee } from "../e2ee-store";
import type { ChannelSummary } from "@/lib/chat";

// The name is bound to its channel as "<channel>/name" (lib/e2ee.ts encryptChat).
export const NAME_PART = "name";

export function useChatWords(channels: readonly (Pick<ChannelSummary, "id" | "spaceId"> & { nameCipher?: string | null })[]) {
  const t = useT();
  const e2ee = useE2ee();
  const locked = useMemo(() => channels.filter((c) => c.nameCipher && c.spaceId), [channels]);
  useEffect(() => {
    if (!e2ee.unlocked || !locked.length) return;
    void (async () => {
      for (const c of locked) {
        if (!openedSpace(c.spaceId!)) await openSpace(c.spaceId!).catch(() => null);
        await decryptChats(c.spaceId!, c.id, [{ id: NAME_PART, cipher: c.nameCipher! }]);
      }
    })();
  }, [e2ee.unlocked, locked]);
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
