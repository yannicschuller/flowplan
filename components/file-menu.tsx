"use client";
// The entries of a stored file's menu, the same in the same order wherever
// the file lies: in a folder (components/folder-view.tsx), in an encrypted one
// (components/encrypted-folder.tsx) and in the media library (components/
// media-library.tsx). A place passes what can be done with the file there;
// the rest is left out, never named or placed differently.
import { ArrowSquareIn, ArrowSquareOut, ClockCounterClockwise, CopySimple, Database, DownloadSimple, EnvelopeSimple, Eye, FileText, FolderSimple, LinkSimple, NotePencil, PencilSimple, Rows, SidebarSimple, Trash, UploadSimple } from "@phosphor-icons/react";
import type { ReactElement } from "react";
import type { MediaItem } from "@/lib/media-library";
import type { OfficeMode } from "@/lib/office-edit";
import { moreItems, type ContextMenuItem } from "./context-menu";
import { copyOrShow } from "./copy-refused";
import type { useT } from "./i18n";
import { openPdfPanel } from "./pdf-viewer";
import { showToast } from "./toast";

type T = ReturnType<typeof useT>;
type Act = (() => void) | { run: () => void; disabled?: boolean };

export type FileActions = {
  // On one of several selected files, for all of them: how many.
  many?: number;
  open?: Act;
  office?: { mode: OfficeMode; run: () => void };
  panel?: Act;
  download?: Act;
  copyLink?: Act;
  rename?: Act;
  move?: Act;
  newVersion?: Act;
  versions?: Act;
  copyTo?: Act;
  asDatabase?: Act;
  asRecord?: Act;
  insert?: Act;
  // Who sent it through a link (#1661).
  email?: { address: string; run: () => void };
  // Where it lies, for a list over many pages.
  place?: { kind: "page" | "folder" | "chat"; title: string; run: () => void };
  trash?: Act;
};

export function fileMenu(t: T, can: FileActions): ContextMenuItem[] {
  const entry = (icon: ReactElement, label: string, act: Act | undefined): ContextMenuItem[] => (act ? [{ icon, label, ...(typeof act === "function" ? { run: act } : act) }] : []);
  const { many, office, email, place } = can;
  return [
    ...entry(<ArrowSquareOut />, t("Öffnen", "Open"), can.open),
    ...entry(office?.mode === "edit" ? <NotePencil /> : <Eye />, office?.mode === "edit" ? t("Bearbeiten", "Edit") : t("Im Office-Editor ansehen", "View in the office editor"), office?.run),
    ...entry(<SidebarSimple />, t("Im Seitenfenster öffnen", "Open in side panel"), can.panel),
    ...entry(<DownloadSimple />, many ? t(`${many} Dateien als ZIP herunterladen`, `Download ${many} files as ZIP`) : t("Herunterladen", "Download"), can.download),
    ...entry(<LinkSimple />, t("Link kopieren", "Copy link"), can.copyLink),
    ...entry(<PencilSimple />, t("Umbenennen", "Rename"), can.rename),
    ...entry(<FolderSimple />, t("Verschieben …", "Move …"), can.move),
    ...moreItems(t, [
      ...entry(<UploadSimple />, t("Neue Version hochladen …", "Upload new version …"), can.newVersion),
      ...entry(<ClockCounterClockwise />, t("Versionen …", "Versions …"), can.versions),
      ...entry(<CopySimple />, t("In Ordner kopieren …", "Copy to folder …"), can.copyTo),
      ...entry(<Database />, t("Als Datenbank", "As database"), can.asDatabase),
      ...entry(<Rows />, t("Als Eintrag in Datenbank …", "As a record in a database …"), can.asRecord),
      ...entry(<ArrowSquareIn />, t("In Seite einfügen …", "Insert into page …"), can.insert),
      ...entry(<EnvelopeSimple />, t(`E-Mail an ${email?.address}`, `E-mail ${email?.address}`), email?.run),
      ...entry(
        place?.kind === "folder" ? <FolderSimple /> : <FileText />,
        place?.kind === "chat"
          ? t("Im Chat öffnen", "Open in the chat")
          : place?.kind === "folder"
            ? t(`Ordner „${place.title}“ öffnen`, `Open folder “${place.title}”`)
            : t(`Seite „${place?.title}“ öffnen`, `Open page “${place?.title}”`),
        place?.run,
      ),
    ]),
    ...(can.trash ? (["separator", ...entry(<Trash />, t("In den Papierkorb", "Move to trash"), can.trash).map((item) => ({ ...(item as object), danger: true }))] as ContextMenuItem[]) : []),
  ];
}

// What works with every file that has an address the browser can read.
export function readableFile(file: Pick<MediaItem, "name" | "url" | "kind">, t: T): Pick<FileActions, "panel" | "download" | "copyLink"> {
  return {
    panel: file.kind === "pdf" ? () => openPdfPanel(file.url, file.name) : undefined,
    download: () => downloadFile(file),
    copyLink: () =>
      void copyOrShow(`${location.origin}${file.url}`).then((copied) => {
        if (copied) showToast({ text: t("Link kopiert", "Link copied"), tone: "info" });
      }),
  };
}

export function downloadFile(file: { name: string; url: string }) {
  const link = document.createElement("a");
  link.href = file.url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
}
