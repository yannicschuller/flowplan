"use client";
// The database's Import button (#931): a menu with the table import (CSV,
// Excel, Numbers or Markdown – components/database-view.tsx reads those)
// and "Dateien (je ein Eintrag)": the system's file picker, several files,
// handed to the same flow as files dropped onto the view (#905: the Files
// property, the progress panel, undo, the record template, rights,
// pictures compressed first). It is a plain <input type=file multiple>, so
// it works where nothing can be dragged: phones, tablets and the iOS and
// Android app. Without `onFiles` (views without that flow) the button
// opens the table import straight away, as before.
import { useRef } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { MenuContent } from "./menu-sheet";
import { Files, Table, UploadSimple } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { safeCollisionPadding } from "./safe-area";

export function DatabaseImportMenu({ onTable, onFiles }: { onTable: () => void; onFiles?: (files: File[]) => void }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const label = onFiles ? t("Importieren", "Import") : t("CSV, Excel, Numbers oder Markdown importieren", "Import CSV, Excel, Numbers or Markdown");
  if (!onFiles)
    return (
      <button title={label} aria-label={label} onClick={onTable}>
        <UploadSimple size={17} />
      </button>
    );
  return (
    <>
      <Dropdown.Root>
        <Dropdown.Trigger asChild>
          <button title={label} aria-label={label}>
            <UploadSimple size={17} />
          </button>
        </Dropdown.Trigger>
        <Dropdown.Portal>
          <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown" align="end" sideOffset={4}>
            <Dropdown.Item className="dropdown-item" onSelect={onTable}>
              <Table />
              {t("CSV, Excel, Numbers oder Markdown", "CSV, Excel, Numbers or Markdown")}
            </Dropdown.Item>
            <Dropdown.Item
              className="dropdown-item"
              onSelect={() => {
                // Still inside the tap: browsers open a picker only from one.
                if (input.current) input.current.value = "";
                input.current?.click();
              }}
            >
              <Files />
              {t("Dateien (je ein Eintrag)", "Files (one record each)")}
            </Dropdown.Item>
          </MenuContent>
        </Dropdown.Portal>
      </Dropdown.Root>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        data-testid="database-import-files"
        onChange={(e) => {
          const files = [...(e.target.files || [])];
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}
