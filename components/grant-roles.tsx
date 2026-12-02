"use client";
// The rights a group or person can have in a space (grant.set), shared by
// Settings → Gruppen & Rechte → Zugriff auf Bereiche and the space dialog's
// "Wer hat Zugriff" (#816). `none`: the label of "remove" – left out where
// removing is a button of its own.
import { useT } from "./i18n";

export function GrantRoleOptions({ none = true }: { none?: boolean }) {
  const t = useT();
  return (
    <>
      {none && <option value="remove">{t("Keine zusätzlichen Rechte", "No additional permissions")}</option>}
      <option value="viewer">{t("Ansehen", "View||role")}</option>
      <option value="editor">{t("Bearbeiten", "Edit")}</option>
    </>
  );
}
