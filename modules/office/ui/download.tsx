"use client";
// The download at the top of Flowplan's own editors: the file itself, and
// what else its editor makes of what is open (types.ts, formats). Before the
// editor is there, the button downloads the stored file at once.
import { useRef, useState, type ReactNode } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { CircleNotch, DownloadSimple, FileCsv, FileDoc, FileHtml, FileMd, FilePdf, FilePpt, FileTxt, FileXls, Images, Table } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { showToast } from "@/modules/ui/ui/toast";
import { downloadBlob } from "@/modules/ui/ui/ui";
import { IconButton } from "@/modules/ui/ui/ui-kit";
import type { OpenedOffice } from "@/modules/office/office-live";
import { menuHost } from "./menu-host";
import { Item, Line } from "./tools";
import { TooLarge, type OfficeEditorHandle, type OfficeFormat, type OfficeFormats } from "./types";

const OWN = {
  document: ["Word", <FileDoc key="i" aria-hidden />],
  sheet: ["Excel", <FileXls key="i" aria-hidden />],
  slides: ["PowerPoint", <FilePpt key="i" aria-hidden />],
} as const;

export function DownloadMenu({ file, editor, copy }: { file: OpenedOffice["file"] | undefined; editor: () => OfficeEditorHandle | null; copy: () => Promise<void> }) {
  const t = useT();
  const [formats, setFormats] = useState<OfficeFormats | null>(null),
    [busy, setBusy] = useState(false);
  // Gone with the menu itself.
  const here = useRef<HTMLButtonElement>(null);
  const label = t("Herunterladen", "Download");
  const names: [OfficeFormat, string, ReactNode, string][] = [
    ["pdf", "PDF", <FilePdf key="i" aria-hidden />, t("über den Druckdialog", "through the print dialog")],
    ["md", "Markdown", <FileMd key="i" aria-hidden />, ".md"],
    ["html", t("Webseite (HTML)", "Web page (HTML)"), <FileHtml key="i" aria-hidden />, ".html"],
    ["txt", t("Nur Text", "Plain text"), <FileTxt key="i" aria-hidden />, ".txt"],
    ["csv", t("CSV, nur dieses Blatt", "CSV, this sheet only"), <FileCsv key="i" aria-hidden />, ".csv"],
    ["ods", "OpenDocument", <Table key="i" aria-hidden />, ".ods"],
    ["png", t("Bilder der Folien", "Pictures of the slides"), <Images key="i" aria-hidden />, "PNG"],
  ];
  const base = file ? file.name.replace(/\.[^.]*$/, "") || file.name : "";
  const make = async (id: OfficeFormat) => {
    const now = editor();
    if (!now?.formats?.[id] || busy) return;
    setBusy(true);
    try {
      // What is still being typed belongs to it.
      now.flush(true);
      const made = await now.formats[id](base);
      // Somebody who has gone on does not want a dialog any more.
      if (!here.current) return;
      if ("print" in made) (await import("@/modules/ui/ui/print-page")).printDocument(made.print);
      else {
        downloadBlob(`${base}.${made.extension}`, made.file);
        if (made.note) showToast({ text: made.note });
      }
    } catch (error) {
      console.error(error);
      showToast({
        tone: "error",
        text: error instanceof TooLarge ? t("Diese Datei ist dafür zu groß.", "This file is too large for that.") : t("Daraus ließ sich gerade keine Datei machen. Versuch es noch einmal.", "No file could be made of this right now. Try again."),
      });
    } finally {
      if (here.current) setBusy(false);
    }
  };
  const [own, ownIcon] = OWN[file?.kind ?? "document"];
  return (
    <Dropdown.Root
      modal={false}
      open={!!formats}
      onOpenChange={(open) => {
        if (!open) return setFormats(null);
        const now = editor()?.formats;
        if (now) setFormats(now);
        else copy().catch(console.error);
      }}
    >
      <Dropdown.Trigger ref={here} asChild>
        <IconButton label={label} icon={busy ? <CircleNotch className="spin" aria-hidden /> : <DownloadSimple />} disabled={!file || busy} aria-busy={busy || undefined} />
      </Dropdown.Trigger>
      {formats && (
        <Dropdown.Portal container={file?.kind === "sheet" ? menuHost() : undefined}>
          <MenuContent className="dropdown" align="end" sideOffset={6} collisionPadding={safeCollisionPadding()} aria-label={label}>
            <Item icon={ownIcon} hint={`.${file?.extension}`} onSelect={copy}>
              {own}
            </Item>
            <Line />
            {names
              .filter(([id]) => formats[id])
              .map(([id, name, icon, hint]) => (
                <Item key={id} icon={icon} hint={hint} onSelect={() => make(id)}>
                  {name}
                </Item>
              ))}
          </MenuContent>
        </Dropdown.Portal>
      )}
    </Dropdown.Root>
  );
}
