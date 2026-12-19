"use client";
// The view settings of a database (modules/screens/ui/database-view.tsx): a
// panel docked at the right edge of the page, the table stays visible beside
// it. Its front page lists the settings as rows (a value and a chevron each);
// a row opens a page of its own whose header has a way back. Escape goes
// back one page, then closes the panel.
import { useRef, useState, type ReactNode } from "react";
import { ArrowLeft, CaretRight, X } from "@phosphor-icons/react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useT } from "@/modules/i18n/ui/i18n";

// A page that opens takes the focus (its header is new for each page).
const focusOnMount = (el: HTMLElement | null) => el?.focus({ preventScroll: true });

export function ViewSettingsPanel({
  title,
  pageKey,
  onBack,
  onClose,
  children,
}: {
  title: string;
  // Changes with the page: the header is made new, and takes the focus.
  pageKey: string;
  // Set on a sub-page: the arrow in front of its title.
  onBack?: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const root = useRef<HTMLElement>(null);
  // What had the focus when the panel opened (the toolbar's icon); closing
  // gives the focus back, so a keyboard user does not start from the top.
  const [opener] = useState(() => (typeof document === "undefined" ? null : document.activeElement));
  const close = () => {
    onClose();
    setTimeout(() => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    }, 0);
  };
  // Docked below the database's toolbar: its top follows the toolbar while the
  // page scrolls, and stays under the top bar once the toolbar is out of sight.
  useLayoutSync(() => {
    const el = root.current;
    if (!el) return;
    const place = () => {
      const toolbar = el.parentElement?.querySelector(".database-toolbar");
      const bottom = toolbar ? toolbar.getBoundingClientRect().bottom + 8 : 0;
      const top = Math.min(Math.max(bottom, 56), Math.max(56, window.innerHeight - 240));
      el.style.setProperty("--view-settings-top", `${Math.round(top)}px`);
    };
    // Disabling or removing a control during a save can blur it while React
    // is committing. Listen directly so Escape still reaches the panel.
    const keepFocus = (event: FocusEvent) => {
      const target = event.target;
      if (event.relatedTarget || !(target instanceof HTMLElement)) return;
      const disabled = target.matches(":disabled");
      queueMicrotask(() => {
        if ((disabled || !target.isConnected) && el.isConnected && document.activeElement === document.body) el.focus({ preventScroll: true });
      });
    };
    el.addEventListener("focusout", keepFocus);
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      el.removeEventListener("focusout", keepFocus);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, []);
  return (
    <aside
      ref={root}
      className="view-settings-panel"
      aria-label={t("Ansichtseinstellungen", "View settings")}
      tabIndex={-1}
      onKeyDown={(e) => {
        // A list inside (a select) that only closed itself keeps the panel.
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        if (onBack) onBack();
        else close();
      }}
    >
      <header className="view-settings-panel-head" key={pageKey}>
        {onBack && (
          <button type="button" className="icon-button" ref={focusOnMount} aria-label={t("Zurück", "Back")} onClick={onBack}>
            <ArrowLeft size={16} aria-hidden="true" />
          </button>
        )}
        <h3 tabIndex={-1} ref={onBack ? undefined : focusOnMount}>
          {title}
        </h3>
        <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} onClick={close}>
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <div className="view-settings-panel-body">{children}</div>
    </aside>
  );
}

// A row of the front page: icon, label, the current value and a chevron.
export function PanelRow({
  icon,
  label,
  value,
  onClick,
  chevron = true,
  disabled,
}: {
  icon: ReactNode;
  label: string;
  value?: ReactNode;
  onClick: () => void;
  chevron?: boolean;
  disabled?: boolean;
}) {
  return (
    <button type="button" className="panel-row" disabled={disabled} onClick={onClick}>
      {icon}
      <span className="panel-row-label">{label}</span>
      {value !== undefined && value !== "" && <span className="panel-row-value">{value}</span>}
      {chevron && <CaretRight size={12} aria-hidden="true" className="panel-row-caret" />}
    </button>
  );
}

export function PanelSection({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="panel-section">
      {title && <h4>{title}</h4>}
      {children}
    </section>
  );
}
