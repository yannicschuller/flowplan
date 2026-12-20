"use client";
// The database's Import button (#931): a menu with the table import (CSV,
// Excel, Numbers or Markdown – modules/screens/ui/database-view.tsx reads those)
// and "Dateien (je ein Eintrag)": the system's file picker, several files,
// handed to the same flow as files dropped onto the view (#905: the Files
// property, the progress panel, undo, the record template, rights,
// pictures compressed first). It is a plain <input type=file multiple>, so
// it works where nothing can be dragged: phones, tablets and the iOS and
// Android app. Without `onFiles` (views without that flow) the button
// opens the table import straight away, as before.
import { useRef, type RefObject } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent, MenuSubContent } from "@/modules/ui/ui/menu-sheet";
import { CaretRight, Files, Table, UploadSimple } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";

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
      <DatabaseImportInput inputRef={input} onFiles={onFiles} />
    </>
  );
}

// The file picker behind "Dateien (je ein Eintrag)": a plain input that stays
// mounted beside the menu, so the picker's answer reaches it after the menu
// has closed.
export function DatabaseImportInput({ inputRef, onFiles }: { inputRef: RefObject<HTMLInputElement | null>; onFiles: (files: File[]) => void }) {
  return (
    <input
      ref={inputRef}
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
  );
}

// "Importieren" as an entry of the "…" menu: a submenu with the two ways, or
// the table import itself where there is no files flow. The caller renders
// the <DatabaseImportInput> that `inputRef` points to.
export function DatabaseImportSub({ onTable, onFiles, inputRef }: { onTable: () => void; onFiles?: (files: File[]) => void; inputRef: RefObject<HTMLInputElement | null> }) {
  const t = useT();
  if (!onFiles)
    return (
      <Dropdown.Item className="dropdown-item" onSelect={onTable}>
        <UploadSimple />
        <span>{t("Importieren …", "Import …")}</span>
      </Dropdown.Item>
    );
  return (
    <Dropdown.Sub>
      <Dropdown.SubTrigger className="dropdown-item page-menu-sub-trigger">
        <UploadSimple />
        <span>{t("Importieren", "Import")}</span>
        <CaretRight className="page-menu-sub-caret" aria-hidden="true" />
      </Dropdown.SubTrigger>
      <Dropdown.Portal>
        <MenuSubContent className="dropdown page-menu-sub" sideOffset={4} alignOffset={-4} collisionPadding={safeCollisionPadding()}>
          <Dropdown.Item className="dropdown-item" onSelect={onTable}>
            <Table />
            {t("CSV, Excel, Numbers oder Markdown", "CSV, Excel, Numbers or Markdown")}
          </Dropdown.Item>
          <Dropdown.Item
            className="dropdown-item"
            onSelect={() => {
              // Still inside the tap: browsers open a picker only from one.
              if (inputRef.current) inputRef.current.value = "";
              inputRef.current?.click();
            }}
          >
            <Files />
            {t("Dateien (je ein Eintrag)", "Files (one record each)")}
          </Dropdown.Item>
        </MenuSubContent>
      </Dropdown.Portal>
    </Dropdown.Sub>
  );
}
