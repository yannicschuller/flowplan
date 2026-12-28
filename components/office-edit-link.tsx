"use client";
// "Bearbeiten" for an office file (#1664): next to the previews, on file
// cards in documents and among a record's files. A link to the page with the
// editor, in a tab of its own; nothing where there is no office server, the
// file is of another kind or the person may not. `view`: offered to look at
// as well where it cannot be edited.
import { Eye, NotePencil } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { fileIdOf } from "@/lib/file-cells";
import { useOfficeMode, useOfficeOffer } from "@/lib/office-client";
import { officeHash, officePageFrom, officePageUrl } from "@/lib/office-edit";
import "@/app/office-edit.css";

export function OfficeEditLink({ src, name, className, view = false }: { src: string; name: string; className: string; view?: boolean }) {
  const t = useT();
  const mode = useOfficeMode(src, name);
  const own = !!useOfficeOffer()?.own;
  if (!mode || (mode === "view" && !view)) return null;
  const edit = mode === "edit";
  return (
    <a
      className={className}
      href={own ? officeHash(fileIdOf(src)!) : officePageUrl(fileIdOf(src)!)}
      {...(own ? {} : { target: "_blank", rel: "noopener noreferrer" })}
      // Where it is opened from is known at the click.
      onClick={(e) => {
        if (!own) e.currentTarget.href = officePageFrom(fileIdOf(src)!, location.hash);
      }}
      data-office-edit={mode}
      draggable={false}
      aria-label={edit ? t(`${name} bearbeiten`, `Edit ${name}`) : t(`${name} im Office-Editor ansehen`, `View ${name} in the office editor`)}
      title={edit ? t("Im Office-Editor bearbeiten", "Edit in the office editor") : t("Im Office-Editor ansehen", "View in the office editor")}
    >
      {edit ? <NotePencil size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
      <span>{edit ? t("Bearbeiten", "Edit") : t("Office-Ansicht", "Office view")}</span>
    </a>
  );
}
