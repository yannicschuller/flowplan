"use client";
// The marks behind a page's title: a lock while it is read-only, a key while
// it is protected with a password (#950, #1833) – the same with the same
// names in the page tree, the favourites (#1007), the document list and the
// start page's widgets (#1880). Nothing for any other page. The title beside
// them shortens itself, never the marks (.page-mark, app/globals.css).
import { Key, Lock } from "@phosphor-icons/react";
import { useT } from "./i18n";
import type { Page } from "@/lib/types";

export function PageMarks({ page }: { page: Pick<Page, "locked" | "protected_at"> | undefined }) {
  const t = useT();
  const locked = t("Schreibgeschützt", "Read-only"),
    secret = t("Mit Passwort geschützt", "Protected with password");
  // `alt` is the drawing's <title>: the tooltip.
  return (
    <>
      {page?.locked === 1 && <Lock size={12} className="page-mark" role="img" aria-label={locked} alt={locked} />}
      {!!page?.protected_at && <Key size={12} weight="fill" className="page-mark" role="img" aria-label={secret} alt={secret} />}
    </>
  );
}
