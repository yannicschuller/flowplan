"use client";
// Placeholders in the shape of what is loading: a table, a board, a calendar,
// a gallery, a list, a record, the inbox, search hits, a start page widget,
// a settings section. They shimmer softly (still with reduced motion, and in
// the dark theme on its own colors – app/globals.css, .sk) and tell screen
// readers once that something is loading.
import { createContext, useContext, type CSSProperties } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { useSubscription } from "./effects";

// A region whose content may still load (the sidebar's tab panels,
// modules/app-shell/ui/workspace-app.tsx): told while a placeholder shows inside it,
// so it can say so itself (aria-busy). +1 when one appears, -1 when it goes.
export const SkeletonBusyScope = createContext<((delta: 1 | -1) => void) | null>(null);
function useMarkBusy() {
  const mark = useContext(SkeletonBusyScope);
  useSubscription(() => {
    if (!mark) return () => {};
    mark(1);
    return () => mark(-1);
  }, [mark]);
}

export type SkeletonViewType = "table" | "board" | "calendar" | "gallery" | "list" | "timeline" | "chart" | "feed" | "form" | "sprint" | "study" | "checklist" | "flowlet";

const bar = (width: string | number, height?: number, style: CSSProperties = {}) => (
  <span className="sk" style={{ width, ...(!!height && { height }), ...style }} />
);

// The body of a database view while its data loads (no label, aria-hidden).
export function ViewSkeletonBody({ type = "table" }: { type?: SkeletonViewType }) {
  switch (type) {
    case "board":
    case "sprint":
      return (
        <div className="sk-board display-grid gap-fixed-12 overflow-hidden">
          {[3, 2, 4, 1].map((cards, column) => (
            <div className="sk-board-column display-grid [align-content:start] gap-fixed-8" key={column}>
              {bar("55%", 16)}
              {Array.from({ length: cards }, (_, i) => (
                <span key={i} className="sk sk-card" />
              ))}
            </div>
          ))}
        </div>
      );
    case "calendar":
      return (
        <div className="sk-calendar display-grid grid-cols-[repeat(7,_1fr)] gap-fixed-1 overflow-hidden [background:var(--border)]">
          {Array.from({ length: 35 }, (_, i) => (
            <span key={i} className="sk-day display-grid [align-content:start] min-h-fixed-64 p-[theme(--spacing-fixed-8)_theme(--spacing-fixed-6)] [background:var(--bg)]">
              {i % 5 === 2 && bar("80%", 10)}
            </span>
          ))}
        </div>
      );
    case "gallery":
      return (
        <div className="sk-gallery display-grid grid-cols-[repeat(auto-fill,_minmax(min(theme(--spacing-fixed-180),_100%),_1fr))] gap-fixed-14">
          {Array.from({ length: 6 }, (_, i) => (
            <div className="sk-gallery-card display-grid gap-fixed-8 pb-fixed-8 overflow-hidden" key={i}>
              <span className="sk sk-cover" />
              {bar("70%", 12)}
              {bar("45%", 10)}
            </div>
          ))}
        </div>
      );
    case "list":
    case "feed":
    case "study":
    case "checklist":
      return <LinesBody rows={7} avatar />;
    case "timeline":
      return (
        <div className="sk-timeline display-grid gap-fixed-10">
          {[[0, 40], [15, 30], [30, 45], [10, 25], [45, 35], [25, 50]].map(([left, width], i) => (
            <div className="sk-timeline-row display-grid grid-cols-[minmax(theme(--spacing-fixed-80),_theme(--spacing-fixed-160))_1fr] gap-fixed-12 items-center" key={i}>
              {bar("80%", 12)}
              <span className="sk-timeline-track block">{bar(`${width}%`, 18, { marginLeft: `${left}%` })}</span>
            </div>
          ))}
        </div>
      );
    case "chart":
      return (
        <div className="sk-chart flex items-end gap-fixed-12 h-fixed-200 p-fixed-12 [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)]">
          {[60, 85, 40, 70, 95, 55, 75].map((h, i) => (
            <span key={i} className="sk" style={{ height: `${h}%` }} />
          ))}
        </div>
      );
    case "form":
      return (
        <div className="sk-form display-grid gap-fixed-16 max-w-fixed-560">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="sk-form-field">
              {bar("30%", 12)}
              {bar("100%", 34)}
            </div>
          ))}
        </div>
      );
    default:
      return (
        <div className="sk-table display-grid">
          {Array.from({ length: 7 }, (_, i) => (
            <div className="sk-row items-center min-h-fixed-38" key={i}>
              <span className="sk" />
              <span className="sk" />
              <span className="sk" />
            </div>
          ))}
        </div>
      );
  }
}

function LinesBody({ rows, avatar = false, meta = true }: { rows: number; avatar?: boolean; meta?: boolean }) {
  return (
    <div className="sk-lines display-grid gap-fixed-4">
      {Array.from({ length: rows }, (_, i) => (
        <div className="sk-line-item flex items-center gap-fixed-12 p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-4)]" key={i}>
          {avatar && <span className="sk sk-avatar" />}
          <span className="sk-line-text">
            {bar(`${[78, 62, 88, 54, 70, 66, 82, 58][i % 8]}%`, 13)}
            {meta && bar(`${[34, 42, 28, 38][i % 4]}%`, 10)}
          </span>
        </div>
      ))}
    </div>
  );
}

// A labelled placeholder: one polite announcement, the shape is hidden.
function Frame({ label, className = "", children }: { label: string; className?: string; children: React.ReactNode }) {
  useMarkBusy();
  return (
    <div className={`skeleton ${className}`} role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true">{children}</div>
    </div>
  );
}

// A database view that is switched to or loads (also inside linked views).
export function ViewSkeleton({ type }: { type?: SkeletonViewType }) {
  const t = useT();
  return (
    <Frame label={t("Ansicht wird geladen …", "Loading view …")} className="skeleton-view">
      <ViewSkeletonBody type={type} />
    </Frame>
  );
}

// Inbox items, search hits, tasks: rows with a line of detail.
export function ListSkeleton({ rows = 5, avatar = false, label }: { rows?: number; avatar?: boolean; label?: string }) {
  const t = useT();
  return (
    <Frame label={label ?? t("Wird geladen …", "Loading …")} className="skeleton-list">
      <LinesBody rows={rows} avatar={avatar} />
    </Frame>
  );
}

// The record dialog: properties, the text below (only the text while the
// record's document loads – its properties are already there).
export function RecordSkeleton({ properties = true }: { properties?: boolean }) {
  const t = useT();
  return (
    <Frame label={properties ? t("Eintrag wird geladen …", "Loading record …") : t("Dokument wird geladen …", "Loading document …")} className="skeleton-record">
      {properties && <div className="sk-properties display-grid gap-[theme(--spacing-fixed-14)_theme(--spacing-fixed-24)] pb-fixed-14 [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)]">
        {[0, 1, 2, 3].map((i) => (
          <div className="sk-property" key={i}>
            {bar("80%", 12)}
            {bar(`${[60, 40, 75, 50][i]}%`, 14)}
          </div>
        ))}
      </div>}
      <div className="sk-document display-grid gap-fixed-12">
        {[92, 100, 76, 0, 84, 60].map((w, i) => (w ? <span key={i} className="sk sk-line" style={{ width: `${w}%` }} /> : <span key={i} className="sk-gap h-fixed-8" />))}
      </div>
    </Frame>
  );
}

// A start page widget.
export function WidgetSkeleton({ rows = 3 }: { rows?: number }) {
  const t = useT();
  return (
    <Frame label={t("Wird geladen …", "Loading …")} className="skeleton-widget">
      <LinesBody rows={rows} meta={false} />
    </Frame>
  );
}

// The content of a settings or administration section while it loads,
// below the section's head that is already there (modules/settings/ui/
// shell.tsx): cards of settings in the sections' own card (.setting-group),
// each with its heading and a few rows. `announce`: false inside a
// placeholder that speaks for itself (modules/app-shell/ui/page-skeleton.tsx).
export function SettingsSkeleton({ announce = true }: { announce?: boolean }) {
  const t = useT();
  const cards = [0, 1].map((group) => (
    <section className="sk-settings-card" key={group}>
      <header>
        <h2>
          <span className="sk sk-text sk-setting-heading" />
        </h2>
      </header>
      <div className="setting-rows">
        {[0, 1, 2].map((i) => (
          <div className="sk-setting-row" key={i}>
            <span className="sk-line-text">
              {bar(`${[45, 60, 35][i]}%`, 13)}
              {bar(`${[70, 50, 65][i]}%`, 10)}
            </span>
            {bar(44, 24)}
          </div>
        ))}
      </div>
    </section>
  ));
  if (!announce) return <div aria-hidden="true" className="skeleton-settings">{cards}</div>;
  return (
    <Frame label={t("Wird geladen …", "Loading …")} className="skeleton-settings">
      {cards}
    </Frame>
  );
}

// The view a database showed last in this tab, so its placeholder has that
// shape the next time it opens (only the view type, no content).
const VIEW_TYPE_KEY = "flowplan:view-shape";
let viewTypesByPage: Record<string, SkeletonViewType> | null = null;
function readViewTypes() {
  if (viewTypesByPage) return viewTypesByPage;
  try {
    viewTypesByPage = JSON.parse(sessionStorage.getItem(VIEW_TYPE_KEY) || "{}") || {};
  } catch {
    viewTypesByPage = {};
  }
  return viewTypesByPage!;
}
export function rememberViewType(pageId: string, type: SkeletonViewType) {
  const all = readViewTypes();
  if (all[pageId] === type) return;
  all[pageId] = type;
  const keys = Object.keys(all);
  if (keys.length > 200) delete all[keys[0]];
  try {
    sessionStorage.setItem(VIEW_TYPE_KEY, JSON.stringify(all));
  } catch {}
}
export const lastViewTypeOf = (pageId: string | null | undefined): SkeletonViewType | undefined =>
  pageId && typeof window !== "undefined" ? readViewTypes()[pageId] : undefined;
