"use client";
// "Loslegen mit" below an empty document (theme switch emptyPageStarters,
// docs/specs/themes.md): a database below this page, the templates, the
// import and "…" (the "Neue Seite" dialog with every kind) – the same
// dialogs as the sidebar's and the page menu's. Shown only while the
// editor is empty (app/ui-theme.css: the editor's empty marker), so it
// goes away with the first letter and comes back when the page is cleared.
import { DotsThree, DownloadSimple, SquaresFour, Table } from "@phosphor-icons/react";
import { useT } from "./i18n";

export function PageStarters({ onDatabase, onTemplates, onImport, onMore }: { onDatabase: () => void; onTemplates: () => void; onImport?: () => void; onMore: () => void }) {
  const t = useT();
  return (
    <div className="page-starters" role="group" aria-labelledby="page-starters-title">
      <p className="page-starters-title" id="page-starters-title">
        {t("Loslegen mit", "Get started with")}
      </p>
      <div className="page-starters-row">
        <button type="button" className="page-starter" onClick={onDatabase}>
          <Table size={16} aria-hidden />
          {t("Datenbank", "Database")}
        </button>
        <button type="button" className="page-starter" onClick={onTemplates}>
          <SquaresFour size={16} aria-hidden />
          {t("Vorlagen", "Templates")}
        </button>
        {onImport && (
          <button type="button" className="page-starter" onClick={onImport}>
            <DownloadSimple size={16} aria-hidden />
            {t("Importieren", "Import")}
          </button>
        )}
        <button type="button" className="page-starter page-starter-more" aria-label={t("Weitere Seitenarten", "More kinds of pages")} title={t("Weitere Seitenarten", "More kinds of pages")} onClick={onMore}>
          <DotsThree size={18} weight="bold" aria-hidden />
        </button>
      </div>
    </div>
  );
}
