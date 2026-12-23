"use client";
// The parts of the settings screen (modules/settings/ui/settings.tsx,
// docs/settings-architecture.md): a tile (search results), and the page of
// a section with breadcrumb, title, one line of description and the
// section's content. The address is the hash (#settings/<section>[/<anchor>],
// #settings/instance/<section>[/<anchor>]), so reload, back and forward work
// and every section can be linked.
import { useMemo, useRef, useState, type ComponentType, type MouseEvent, type ReactNode } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { ArrowLeft, CaretRight } from "@phosphor-icons/react";
import { parseSettingsHash, settingsHash, settingsRouteFor, type SettingsArea, type SettingsRoute, type Text } from "@/modules/settings-kit/settings-sections";
import { anchorLevel, hiddenEntries, higherLevel, sectionMinLevel, withinLevel, type SettingsLevel } from "@/modules/settings-kit/settings-level";
import { LevelDot, LevelMore, LevelNotice, LevelViewProvider } from "@/modules/settings-kit/ui/settings-level";
import { SettingsSkeleton } from "@/modules/ui/ui/skeleton";
import { useT } from "@/modules/i18n/ui/i18n";
import { StatusBadge, type Tone } from "@/modules/ui/ui/form-primitives";
import { Sparkline } from "@/modules/ui/ui/sparkline";
import type { SectionDef } from "@/modules/settings/ui/section-definition";
import { useHistorySteps } from "@/modules/settings-kit/ui/history-buttons";
import { goToStep } from "@/modules/settings-kit/history-nav";
import { useSettingsDialog } from "@/modules/settings-kit/ui/settings-frame";

// What a tile says about its section besides the title. Optional and only
// on wide tiles: a figure with its label (`value` + `valueLabel`), a trend
// (`spark`, oldest first; `sparkLabel` names it for screen readers; colour
// 1–5 of the chart palette) or a meter (`meter`, 0–1). Phones show the trend
// or the meter small next to the title.
export type TileSummary = {
  line?: string;
  tone?: Tone;
  badge?: string;
  value?: string;
  valueLabel?: string;
  spark?: (number | null)[];
  sparkLabel?: string;
  sparkTone?: 1 | 2 | 3 | 4 | 5;
  meter?: number;
  meterLabel?: string;
  // Several labelled figures, each with an optional bar (share 0–1, null:
  // no bar – unlimited or off), shown on phones too (Speicher & KI).
  bars?: TileBar[];
};
export type TileBar = { label: string; text: string; share: number | null };

// Set when a tile (or a search result) opened the section: "back" can then
// go back in the history instead of adding an entry.
let openedFromHome = false;
export const markOpenedFromHome = () => {
  openedFromHome = true;
};

// The route in the address: of one area, or (no area) of the settings
// screen – personal or instance. Old addresses (#admin/…, old tab ids,
// unknown sections) are corrected in place, without a history step; so is
// the instance's section of displays for whoever is no administrator.
export function useSettingsRoute(area?: SettingsArea, admin = true): SettingsRoute {
  const read = (): SettingsRoute => {
    const parsed = globalThis.location === undefined ? null : settingsRouteFor(parseSettingsHash(location.hash), admin);
    return parsed && (!area || parsed.area === area) ? { area: parsed.area, section: parsed.section, anchor: parsed.anchor } : { area: area ?? "settings", section: null, anchor: null };
  };
  const [route, setRoute] = useState<SettingsRoute>(read);
  useSubscription(() => {
    const sync = () => {
      const parsed = settingsRouteFor(parseSettingsHash(location.hash), admin);
      if (!parsed || (area && parsed.area !== area)) return;
      if (parsed.redirected) history.replaceState(history.state, "", `${location.pathname}${location.search}${settingsHash(parsed)}`);
      setRoute((r) => (r.area === parsed.area && r.section === parsed.section && r.anchor === parsed.anchor ? r : { area: parsed.area, section: parsed.section, anchor: parsed.anchor }));
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [area, admin]);
  return route;
}

// A section loads: its outline (heading, groups of settings).
export function AdminLoading() {
  return (
    <div className="settings-loading">
      <SettingsSkeleton />
    </div>
  );
}

type DetailProps = {
  area: SettingsArea;
  // The screen's name ("Einstellungen"): back button and breadcrumb.
  title: string;
  // The section's group in the breadcrumb ("Instanz › Personen").
  groupName: string;
  section: SectionDef;
  anchor: string | null;
  // Buttons next to a section's title (e.g. "Aktualisieren").
  detailActions?: ReactNode;
  // Wraps the section content (providers that only sections need).
  Wrap?: ComponentType<{ children: ReactNode }>;
  // How a place of the history reads (modules/app-shell/ui/workspace-app.tsx
  // describeStep): a section opened from another place (the inbox, a page,
  // #775) names that place on its back button and goes back to it.
  describePlace?: (hash: string) => { title: string };
  // Settings levels (#294, modules/settings-kit/settings-level.ts), only for the personal
  // settings: the person's level and how to change it. A section opened
  // above it says so.
  level?: { value: SettingsLevel; onChange: (level: SettingsLevel) => void };
};

function useText() {
  const t = useT();
  return (text: Text) => t(text.de, text.en);
}

// A tile: a card on wide screens, a row of one inset list on phones (the
// list's frame is the search results' <ul> in start.tsx). Its grid's areas
// differ by kind (TILE_PLAIN, TILE_RICH, TILE_BARS). Hooks: settings-tile
// (the chrome rule of app/globals.css, specs), settings-tile-text and
// settings-tile-value (app/mobile-ux.css's lists), settings-tile-bar and
// settings-tile-meter with high/full (their rules stay in the old CSS).
const TILE =
  "settings-tile display-grid items-center gap-x-3 w-full py-3.5 pr-3.5 pl-4 border rounded-[0.875rem] bg-background text-foreground no-underline shadow-settings-card [transition:border-color_var(--motion-base)_var(--ease-out),box-shadow_var(--motion-base)_var(--ease-out)] hover-any:shadow-raised focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2 main-narrow:py-3 main-narrow:pr-3 main-narrow:pl-3.5 main-narrow:[border:0] main-narrow:rounded-none main-narrow:shadow-off main-narrow:hover-any:shadow-off main-narrow:focus-visible:-outline-offset-2";
// The border's colour: an alert's red one wins over the hovered one; the
// hovered one also over the phone's `border: 0` (as the old CSS's order).
const TILE_EDGE = (alert: boolean) => (alert ? "border-tile-alert-edge" : "border-border hover-any:border-tile-edge-strong main-narrow:hover-any:border-tile-edge-strong");
const TILE_PLAIN = "grid-cols-[auto_minmax(0,1fr)_auto_auto] [grid-template-areas:'icon_text_value_caret'_'icon_meta_meta_meta'] gap-y-2 min-h-19 main-narrow:min-h-15";
// A figure and a trend or meter (modules/admin/admin-summary.ts); on phones
// the trend or meter small next to the title, a problem's badge below.
const TILE_RICH =
  "grid-cols-[auto_minmax(0,1fr)_auto] [grid-template-areas:'icon_text_caret'_'foot_foot_foot'] content-between gap-y-2 min-h-33.5 main-narrow:grid-cols-[auto_minmax(0,1fr)_auto_auto] main-narrow:[grid-template-areas:'icon_text_visual_caret'_'icon_meta_meta_meta'] main-narrow:content-center main-narrow:min-h-15";
// Labelled figures with bars (Speicher & KI), under the title on phones too.
const TILE_BARS = "grid-cols-[auto_minmax(0,1fr)_auto] [grid-template-areas:'icon_text_caret'_'foot_foot_foot'] [align-content:start] gap-y-3 min-h-33.5 main-narrow:[grid-template-areas:'icon_text_caret'_'bars_bars_bars'] main-narrow:min-h-0";
const TILE_ICON = (alert: boolean) =>
  `[grid-area:icon] [align-self:start] display-grid place-items-center size-9 rounded-md main-narrow:size-8 ${alert ? "bg-tile-alert-soft text-tile-alert-text dark:bg-tile-alert-veil dark:text-danger" : "bg-blue-light text-primary"}`;
const TILE_TEXT = "settings-tile-text [grid-area:text] display-grid gap-0.5 min-w-0";
const TILE_TITLE = "text-lg font-semibold [&_.level-dot]:ml-2";
const TILE_LINE = "text-secondary-text text-sm-plus wrap-anywhere leading-[1.4]";
const TILE_CARET = "[grid-area:caret] text-muted-foreground";
// The icon of a section's page and of the start page (start.tsx).
export const HEAD_ICON = "display-grid place-items-center shrink-0 size-12 rounded-[0.875rem] bg-blue-light text-primary main-narrow:size-10 main-narrow:rounded-[0.75rem]";

// `onOpen`: runs on a click before the address changes (a desktop app
// setting opens the app's own settings and prevents it, flowplan#1191).
export function Tile({
  section,
  summary,
  title,
  anchor,
  level,
  onOpen,
}: {
  section: SectionDef;
  summary?: TileSummary;
  title: string;
  anchor?: string;
  level?: SettingsLevel;
  onOpen?: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const area = section.area;
  const tx = useText();
  const { Icon } = section;
  const tone = summary?.tone;
  const alert = tone === "error";
  const open = (e: MouseEvent<HTMLAnchorElement>) => {
    onOpen?.(e);
    if (!e.defaultPrevented) openedFromHome = true;
  };
  const visual =
    summary?.spark && summary.spark.filter(Number.isFinite).length >= 2 ? (
      <Sparkline values={summary.spark} label={summary.sparkLabel || ""} tone={summary.sparkTone} />
    ) : summary?.meter !== undefined ? (
      <span
        className={`settings-tile-meter${summary.meter >= 0.95 ? " full" : summary.meter >= 0.8 ? " high" : ""}`}
        role="meter"
        aria-label={summary.meterLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(Math.min(1, summary.meter) * 100)}
      >
        <span style={{ width: `${Math.max(2, Math.min(1, summary.meter) * 100)}%` }} />
      </span>
    ) : null;
  if (summary?.bars?.length)
    return (
      <a className={`${TILE} ${TILE_BARS} ${TILE_EDGE(false)}`} href={settingsHash({ area, section: section.id, anchor })} data-section={section.id} onClick={open}>
        <span className={TILE_ICON(false)} aria-hidden>
          <Icon size={20} />
        </span>
        <span className={TILE_TEXT}>
          <strong className={TILE_TITLE}>
            {title}
            {level && <LevelDot level={level} decorative />}
          </strong>
          <small className={TILE_LINE}>{summary.line || tx(section.description)}</small>
        </span>
        <CaretRight size={16} className={`${TILE_CARET} [align-self:start]`} aria-hidden />
        <span className="[grid-area:foot] display-grid gap-2.5 min-w-0 main-narrow:[grid-area:bars]">
          {summary.bars.map((b) => (
            <span key={b.label} className={`settings-tile-bar display-grid gap-1.25 min-w-0${b.share === null ? "" : b.share >= 1 ? " full" : b.share >= 0.8 ? " high" : ""}`}>
              <span className="flex flex-wrap items-baseline justify-between gap-x-2.5 gap-y-0.5 text-secondary-text text-sm-plus">
                <span>{b.label}</span>
                <strong className="text-foreground text-md font-semibold tabular-nums">{b.text}</strong>
              </span>
              {b.share !== null && <progress max={1000} value={Math.round(Math.min(1, b.share) * 1000)} aria-label={`${b.label}: ${b.text}`} />}
            </span>
          ))}
        </span>
      </a>
    );
  if (visual || summary?.valueLabel)
    return (
      <a className={`${TILE} ${TILE_RICH} ${TILE_EDGE(alert)}`} href={settingsHash({ area, section: section.id, anchor })} data-section={section.id} onClick={open}>
        <span className={TILE_ICON(alert)} aria-hidden>
          <Icon size={20} />
        </span>
        <span className={TILE_TEXT}>
          <strong className={TILE_TITLE}>{title}</strong>
          <small className={TILE_LINE}>{summary?.line || tx(section.description)}</small>
        </span>
        <CaretRight size={16} className={`${TILE_CARET} [align-self:start] main-narrow:self-center`} aria-hidden />
        <span className="[grid-area:foot] flex items-end justify-between gap-3.5 min-w-0 main-narrow:contents">
          {(summary?.value || summary?.badge) && (
            // Phones show only the badge (a problem), on the tile's second line.
            <span className={`display-grid justify-items-start gap-0.5 min-w-0 main-narrow:[grid-area:meta]${summary.badge ? "" : " main-narrow:hidden"}`}>
              {summary.value && <strong className="text-[1.375rem] font-[620] tracking-[-0.02em] tabular-nums leading-[1.1] main-narrow:hidden">{summary.value}</strong>}
              {summary.value && summary.valueLabel && (
                <small className="max-w-full overflow-hidden text-secondary-text text-sm text-ellipsis whitespace-nowrap main-narrow:hidden">{summary.valueLabel}</small>
              )}
              {summary.badge && <StatusBadge tone={summary.tone || "off"}>{summary.badge}</StatusBadge>}
            </span>
          )}
          {visual && <span className="flex-1 min-w-20 max-w-60 main-narrow:[grid-area:visual] main-narrow:w-16 main-narrow:min-w-0 main-narrow:[&_.sparkline]:h-6.5!">{visual}</span>}
        </span>
      </a>
    );
  return (
    <a
      className={`${TILE} ${TILE_PLAIN} ${TILE_EDGE(alert)}`}
      href={settingsHash({ area, section: section.id, anchor })}
      data-section={section.id}
      onClick={open}
    >
      <span className={TILE_ICON(alert)} aria-hidden>
        <Icon size={20} />
      </span>
      <span className={TILE_TEXT}>
        <strong className={TILE_TITLE}>
          {title}
          {level && <LevelDot level={level} decorative />}
        </strong>
        <small className={TILE_LINE}>{summary?.line || tx(section.description)}</small>
      </span>
      {summary?.value && <span className="settings-tile-value [grid-area:value] text-[1.25rem] font-[620] tracking-[-0.02em] main-narrow:text-lg">{summary.value}</span>}
      {summary?.badge && (
        <span className="[grid-area:meta] flex flex-wrap items-center gap-2">
          <StatusBadge tone={summary.tone || "off"}>{summary.badge}</StatusBadge>
        </span>
      )}
      <CaretRight size={16} className={TILE_CARET} aria-hidden />
    </a>
  );
}

export function SettingsDetail({ title, groupName, detailActions, section, anchor, Wrap, level, describePlace }: DetailProps) {
  const t = useT();
  const tx = useText();
  // The dialog (wide screens) has no breadcrumb, back bar, icon tile or
  // level marks: a title with its line of explanation, then the sections.
  const dialog = useSettingsDialog();
  const heading = useRef<HTMLHeadingElement>(null);
  // Levels (#294): "Trotzdem zeigen" shows this section up to a higher
  // level for now; another section starts at the person's level again.
  const [reveal, setReveal] = useState<{ section: string; level: SettingsLevel } | null>(null);
  const revealed = level && reveal?.section === section.id ? reveal.level : null;
  const viewLevel = level ? (revealed ? higherLevel(revealed, level.value) : level.value) : null;
  const lowest = sectionMinLevel(section);
  const whole = !!level && !withinLevel(lowest, level.value);
  // What the address points to, when above the person's level: the
  // setting of the anchor, else the section.
  const pointed = anchorLevel(section, anchor);
  const target = !level ? null : pointed && !withinLevel(pointed, level.value) ? higherLevel(pointed, lowest) : whole ? lowest : null;
  const showBody = !viewLevel || withinLevel(lowest, viewLevel);
  const { Component, Icon } = section;
  const destination = useMemo(() => ({ section: section.id, anchor, viewLevel }), [section.id, anchor, viewLevel]);
  useLayoutSync(() => {
    // The dialog keeps the focus where it is: the search at its start, the
    // sidebar's link after a click.
    if (!destination.anchor && !dialog) heading.current?.focus({ preventScroll: true });
  }, [destination, dialog]);
  useSubscription(() => {
    // The anchor may appear once the section has loaded its data.
    let tries = 0;
    const find = () => {
      if (!destination.anchor) return;
      const target = document.getElementById(destination.anchor);
      if (target) target.scrollIntoView({ block: "start" });
      else if (tries < 20) {
        tries += 1;
        timer = setTimeout(find, 150);
      }
    };
    let timer = destination.anchor ? setTimeout(find, 0) : undefined;
    return () => clearTimeout(timer);
  }, [destination]);
  // The step before, when it is no place of the settings (#775): the place
  // this section was opened from – the browser's back and the app's swipe
  // (modules/settings-kit/app-back.ts) go there too.
  const before = useHistorySteps().back[0];
  const from = describePlace && before && !parseSettingsHash(before.hash) ? before : null;
  const backTitle = from ? describePlace!(from.hash).title : title;
  const back = () => {
    if (from) {
      openedFromHome = false;
      goToStep(from);
    } else if (openedFromHome && history.length > 1) {
      openedFromHome = false;
      history.back();
    } else location.hash = settingsHash({ area: "settings" });
  };
  const body = viewLevel ? (
    <LevelViewProvider level={viewLevel} section={section}>
      {showBody && <Component />}
      {showBody && <LevelMore count={hiddenEntries(section, viewLevel)} onReveal={() => setReveal({ section: section.id, level: "expert" })} />}
    </LevelViewProvider>
  ) : (
    <Component />
  );
  return (
    <div className="settings-detail" data-detail={section.id}>
      {/* Phones: a sticky bar with "back" instead of the breadcrumb. */}
      {!dialog && <div className="settings-detail-bar hidden main-narrow:flex main-narrow:position-sticky main-narrow:top-0 main-narrow:z-5 main-narrow:-mx-4 main-narrow:-mt-4 main-narrow:mb-3 main-narrow:px-2 main-narrow:py-1 main-narrow:border-b main-narrow:border-b-border main-narrow:bg-background">
        <button type="button" className="settings-back main-narrow:gap-1.5 main-narrow:min-h-11 main-narrow:px-2.5 main-narrow:py-0 main-narrow:text-primary main-narrow:text-lg main-narrow:font-medium" onClick={back}>
          <ArrowLeft size={18} aria-hidden />
          <span>{backTitle}</span>
        </button>
      </div>}
      {!dialog && <nav className="settings-breadcrumb flex flex-wrap items-center gap-1.5 mb-3.5 text-muted-foreground text-md main-narrow:hidden" aria-label={t("Pfad", "Path")}>
        <a className="text-secondary-text" href={settingsHash({ area: "settings" })}>
          {title}
        </a>
        <CaretRight size={12} aria-hidden />
        <span>{groupName}</span>
        <CaretRight size={12} aria-hidden />
        <span aria-current="page">{tx(section.title)}</span>
      </nav>}
      {/* The section's siblings are in the settings' sidebar (#532). Users
          (app/admin-users.css): the table takes the width, no gap. Hooks of
          the old CSS's rules: settings-detail-layout, -main, -head, -actions
          (app/settings-screen.css, admin-users.css, globals.css's level dot
          and the refresh button). */}
      <div className={`settings-detail-layout display-grid grid-cols-[minmax(0,1fr)] [align-items:start] ${section.id === "users" ? "gap-0" : "gap-9"}`}>
        {/* Panels never widen the page: the track and its children shrink. */}
        <div className="settings-detail-main min-w-0">
          <header className="settings-detail-head flex items-center gap-3.5 mb-5.5 main-narrow:flex-wrap main-narrow:gap-3 main-narrow:mb-4">
            {!dialog && (
              <span className={HEAD_ICON} aria-hidden>
                <Icon size={22} />
              </span>
            )}
            <div className="main-narrow:flex-1 main-narrow:min-w-0">
              <h1 ref={heading} tabIndex={-1} className={dialog ? "mt-0 mx-0 mb-1 text-[1.5rem] font-medium leading-tight focus:[outline:none]" : "mt-0 mx-0 mb-0.5 text-[1.625rem] leading-[1.2] focus:[outline:none] main-narrow:text-[1.375rem]"}>
                {tx(section.title)}
              </h1>
              {level && !dialog && <LevelDot level={lowest} />}
              <p className={dialog ? "m-0 text-secondary-text text-[1rem]" : "m-0 text-secondary-text text-base"}>{tx(section.description)}</p>
            </div>
            {/* Alone, "Aktualisieren" sits in the title's row – centred on its
                first line, not on the block with the description. */}
            {detailActions && (
              <div className="settings-detail-actions ml-auto flex gap-2 has-[>.settings-refresh:only-child]:self-start main-narrow:basis-full main-narrow:ml-0 main-narrow:has-[>.settings-refresh:only-child]:basis-auto main-narrow:has-[>.settings-refresh:only-child]:ml-auto">
                {detailActions}
              </div>
            )}
          </header>
          {target && (
            <LevelNotice
              target={target}
              whole={whole}
              revealed={!!revealed && withinLevel(target, revealed)}
              onSwitch={() => level?.onChange(target)}
              onReveal={() => setReveal({ section: section.id, level: target })}
            />
          )}
          {/* Hook settings-body: the old CSS's rules for the sections' cards. */}
          <div className="settings-body display-grid grid-cols-[minmax(0,1fr)] gap-4 min-w-0 animate-fade-in-backwards">{Wrap ? <Wrap>{body}</Wrap> : body}</div>
        </div>
      </div>
    </div>
  );
}
