"use client";
// "Bearbeiten" for an office file (#1664): next to the previews, on file
// cards in documents and among a record's files. A link to the page with the
// editor, in a tab of its own; nothing where there is no office server, the
// file is of another kind or the person may not. `view`: offered to look at
// as well where it cannot be edited.
import { Eye, NotePencil } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { fileIdOf } from "@/modules/shared/file-cells";
import { useOfficeMode, useOfficeOffer } from "@/modules/files/office-client";
import { officeHash, officePageUrl } from "@/modules/files/office-edit";
import { cn } from "@/modules/ui/cn";

// A button among a record's files or below a file's card, a tool in a
// viewer's bar (its word hidden on a phone, as every labelled tool's).
const LOOKS = {
  file: cn("file-preview-button inline-flex flex-none items-center gap-fixed-4 px-2 py-0.5 no-underline any-pointer-coarse:min-h-(--control-md)"),
  card: cn("file-preview-button office-card-edit mt-2 flex w-fit items-center gap-fixed-4 px-2 py-0.5 no-underline any-pointer-coarse:min-h-(--control-md)"),
  tool: cn(
    "office-edit-tool inline-flex h-8.5 min-w-8.5 shrink-0 items-center justify-center gap-1.5 rounded-[0.5rem] px-2 text-md text-secondary-text no-underline hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary max-sm:[&_span]:hidden",
  ),
};

export function OfficeEditLink({ src, name, look = "file", view = false }: { src: string; name: string; look?: keyof typeof LOOKS; view?: boolean }) {
  const t = useT();
  const mode = useOfficeMode(src, name);
  const own = !!useOfficeOffer()?.own;
  const fileId = fileIdOf(src);
  if (!fileId || !mode || (mode === "view" && !view)) return null;
  const edit = mode === "edit";
  return (
    <a
      className={LOOKS[look]}
      href={own ? officeHash(fileId) : officePageUrl(fileId)}
      {...(own ? {} : { target: "_blank", rel: "noopener noreferrer" })}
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
