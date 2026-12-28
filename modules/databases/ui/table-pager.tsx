"use client";
// The page navigation in a table's footer (#1173, view.pageSize): first,
// previous, next and last page and where the page is ("1–50 von 65.904").
// Plain buttons, reachable with Tab; the position is announced when it
// changes.
import { CaretDoubleLeft, CaretDoubleRight, CaretLeft, CaretRight } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { pageCount, pageRange } from "@/modules/databases/table-pages";

export function TablePager({ page, size, total, busy, onPage }: { page: number; size: number; total: number; busy?: boolean; onPage: (page: number) => void }) {
  const t = useT();
  const last = pageCount(total, size) - 1;
  const { from, to } = pageRange(page, total, size);
  const n = (value: number) => value.toLocaleString(LOCALE_TAG);
  const button = (target: number, label: string, icon: React.ReactNode, off: boolean) => (
    <button type="button" className="icon-button" aria-label={label} title={label} disabled={off} onClick={() => onPage(target)}>
      {icon}
    </button>
  );
  return (
    <nav className="table-pager" aria-label={t("Seiten", "Pages")} aria-busy={busy || undefined}>
      {button(0, t("Erste Seite", "First page"), <CaretDoubleLeft size={14} aria-hidden="true" />, page <= 0)}
      {button(page - 1, t("Vorherige Seite", "Previous page"), <CaretLeft size={14} aria-hidden="true" />, page <= 0)}
      <span className="table-pager-range" role="status">
        {t(`${n(from)}–${n(to)} von ${n(total)}`, `${n(from)}–${n(to)} of ${n(total)}||range`)}
      </span>
      {button(page + 1, t("Nächste Seite", "Next page"), <CaretRight size={14} aria-hidden="true" />, page >= last)}
      {button(last, t("Letzte Seite", "Last page"), <CaretDoubleRight size={14} aria-hidden="true" />, page >= last)}
    </nav>
  );
}
