"use client";
// The entries of a mail's menu, the same in the same order in the list (one
// row or several chosen ones) and in the reader's "⋯": components/mail/
// mail-row-menu.tsx says what applies and does it, what is not passed is left
// out. The words of the deleting step are the ones of every button for it.
import {
  Archive,
  ArrowBendDoubleUpLeft,
  ArrowBendUpLeft,
  ArrowBendUpRight,
  CheckSquare,
  ClockCountdown,
  Database,
  DownloadSimple,
  EnvelopeOpen,
  EnvelopeSimple,
  FileText,
  Flag,
  FolderSimple,
  SquaresFour,
  Trash,
} from "@phosphor-icons/react";
import type { ReactElement } from "react";
import type { FolderEntry } from "@/lib/mail-app/inbox";
import { moreItems, type ContextMenuItem } from "../context-menu";
import { FolderIcon, folderName } from "./folder-icon";
import type { MailLinkAction } from "./mail-actions";

type T = (de: string, en: string) => string;
type Run = () => void;

export type MailMenuActions = {
  open?: Run;
  reply?: Run;
  read?: { run: Run; disabled?: boolean };
  // `several`: without the key, which is for the open mail.
  unread?: { run: Run; disabled?: boolean; several?: boolean };
  move?: { folders: FolderEntry[]; run: (folder: string) => void };
  archive?: Run;
  snooze?: Run;
  link?: (action: MailLinkAction) => void;
  replyAll?: Run;
  forward?: Run;
  flag?: { on: boolean; run: Run };
  eml?: Run;
  // `final`: for good, not into the trash.
  remove?: { final: boolean; run: Run };
};

// "In den Papierkorb", or what goes for good; `key`: with its shortcut.
export const removeText = (t: T, final: boolean, key = false) =>
  key ? (final ? t("Endgültig löschen (#)", "Delete permanently (#)") : t("In den Papierkorb (#)", "Move to trash (#)")) : final ? t("Endgültig löschen", "Delete permanently") : t("In den Papierkorb", "Move to trash");

export function mailMenu(t: T, can: MailMenuActions): ContextMenuItem[] {
  const entry = (icon: ReactElement, label: string, run: Run | undefined, disabled?: boolean): ContextMenuItem[] => (run ? [{ icon, label, run, disabled }] : []);
  const { read, unread, move, link, flag, remove } = can;
  const groups: ContextMenuItem[][] = [
    [...entry(<EnvelopeOpen />, t("Öffnen", "Open"), can.open), ...entry(<ArrowBendUpLeft />, t("Antworten (R)", "Reply (R)"), can.reply)],
    [
      ...entry(<EnvelopeOpen />, t("Als gelesen markieren", "Mark as read"), read?.run, read?.disabled),
      ...entry(<EnvelopeSimple />, unread?.several ? t("Als ungelesen markieren", "Mark as unread") : t("Als ungelesen markieren (U)", "Mark as unread (U)"), unread?.run, unread?.disabled),
      ...(move?.folders.length ? [{ icon: <FolderSimple />, label: t("Verschieben nach …", "Move to …"), items: move.folders.map((f) => ({ icon: <FolderIcon use={f.use} />, label: folderName(f, t), run: () => move.run(f.path) })) }] : []),
      ...entry(<Archive />, t("Archivieren (E)", "Archive (E)"), can.archive),
      ...entry(<ClockCountdown />, t("Zurückstellen …", "Snooze …"), can.snooze),
    ],
    [
      ...(link
        ? [
            {
              icon: <SquaresFour />,
              label: t("In Flowplan übernehmen", "Add to Flowplan"),
              items: [
                { icon: <CheckSquare />, label: t("Als Aufgabe …", "As a task …"), run: () => link("task") },
                { icon: <FileText />, label: t("Als Seite …", "As a page …"), run: () => link("page") },
                { icon: <Database />, label: t("Zu Datensatz …", "To a record …"), run: () => link("record") },
                { icon: <EnvelopeSimple />, label: t("In Seite einfügen …", "Insert into a page …"), run: () => link("card") },
              ],
            },
          ]
        : []),
      ...moreItems(t, [
        ...entry(<ArrowBendDoubleUpLeft />, t("Allen antworten (A)", "Reply all (A)"), can.replyAll),
        ...entry(<ArrowBendUpRight />, t("Weiterleiten (F)", "Forward (F)"), can.forward),
        ...entry(<Flag weight={flag?.on ? "fill" : "regular"} />, flag?.on ? t("Markierung entfernen (S)", "Unflag (S)") : t("Markieren (S)", "Flag (S)"), flag?.run),
        ...entry(<DownloadSimple />, t("Als .eml herunterladen", "Download as .eml"), can.eml),
      ]),
    ],
    remove ? [{ icon: <Trash />, label: removeText(t, remove.final, true), danger: true, run: remove.run }] : [],
  ];
  return groups.filter((group) => group.length).flatMap((group, i): ContextMenuItem[] => (i ? ["separator", ...group] : group));
}
