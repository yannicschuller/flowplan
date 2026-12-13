"use client";
// Settings → Web-Clipper: bookmarklet, browser extension, quick capture and
// importing browser bookmarks.
import { z } from "zod";
import { useT } from "@/modules/i18n/ui/i18n";
import { ClipperSettings } from "@/modules/capture/ui/clipper-settings";
import { useUserSettings } from "../user-context";

const importedBookmarks = z.object({ added: z.number(), skipped: z.number().nullish() });

export default function ClipperSection() {
  const t = useT();
  const { boot, mutate } = useUserSettings();
  return (
    <ClipperSettings
      workspaceId={boot.workspace.id}
      spaces={boot.spaces.filter((space) => !space.deleted_at)}
      canWrite={boot.workspace.role !== "viewer" && !boot.workspace.guest}
      onImport={async (spaceId, html) => {
        const result = importedBookmarks.parse(await mutate({ action: "bookmarks.import", workspaceId: boot.workspace.id, spaceId, html }));
        return result.skipped
          ? t(`${result.added} Lesezeichen importiert, ${result.skipped} übersprungen.`, `${result.added} bookmarks imported, ${result.skipped} skipped.`)
          : t(`${result.added} Lesezeichen importiert.`, `${result.added} bookmarks imported.`);
      }}
    />
  );
}
