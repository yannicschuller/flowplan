"use client";
// The icons and names of special folders (docs/specs/mail.md, part 3).
import { Archive, FileDashed, FolderSimple, PaperPlaneTilt, Prohibit, Star, Trash, Tray, Stack } from "@phosphor-icons/react";
import type { FolderEntry, SpecialUse } from "@/modules/mail/mail-app/inbox";

type T = (de: string, en: string) => string;

export function FolderIcon({ use, size = 16 }: { use: SpecialUse; size?: number }) {
  const props = { size, "aria-hidden": true } as const;
  switch (use) {
    case "inbox":
      return <Tray {...props} />;
    case "sent":
      return <PaperPlaneTilt {...props} />;
    case "drafts":
      return <FileDashed {...props} />;
    case "archive":
      return <Archive {...props} />;
    case "trash":
      return <Trash {...props} />;
    case "junk":
      return <Prohibit {...props} />;
    case "flagged":
      return <Star {...props} />;
    case "all":
      return <Stack {...props} />;
    default:
      return <FolderSimple {...props} />;
  }
}

// Special folders by their use in the person's language; others by the
// name the server gives them.
export function folderName(folder: Pick<FolderEntry, "use" | "name">, t: T): string {
  switch (folder.use) {
    case "inbox":
      return t("Posteingang", "Inbox");
    case "sent":
      return t("Gesendet", "Sent");
    case "drafts":
      return t("Entwürfe", "Drafts");
    case "archive":
      return t("Archiv", "Archive||folder");
    case "trash":
      return t("Papierkorb", "Trash");
    case "junk":
      return t("Spam", "Junk");
    case "flagged":
      return t("Markiert", "Flagged");
    case "all":
      return t("Alle Nachrichten", "All mail");
    default:
      return folder.name;
  }
}
