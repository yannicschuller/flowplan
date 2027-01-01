"use client";
// The parts of the settings screen (components/settings.tsx,
// docs/settings-architecture.md): a tile (search results), and the page of
// a section with breadcrumb, title, one line of description and the
// section's content. The address is the hash (#settings/<section>[/<anchor>],
// #settings/instance/<section>[/<anchor>]), so reload, back and forward work
// and every section can be linked.
import { useEffect, useRef, useState, type ComponentType, type MouseEvent, type ReactNode } from "react";
import { ArrowLeft, CaretRight } from "@phosphor-icons/react";
import { parseSettingsHash, settingsHash, settingsRouteFor, type SettingsArea, type SettingsRoute, type Text } from "@/lib/settings-sections";
import { anchorLevel, hiddenEntries, higherLevel, sectionMinLevel, withinLevel, type SettingsLevel } from "@/lib/settings-level";
import { LevelDot, LevelMore, LevelNotice, LevelViewProvider } from "../settings-level";
import { LoadState } from "../load-state";
import { SettingsSkeleton } from "../skeleton";
import { opensKeyboard } from "../dialog-focus";
import { firstField, focusOn } from "../focus-after";
import { useT } from "../i18n";
import { StatusBadge, type Tone } from "../settings-ui";
import { Sparkline } from "../sparkline";
import type { SectionDef } from "./registry";
import { useAdmin } from "./admin-context";
import { useSettingsBack } from "../settings-back";
import { isSettingsOverview } from "@/lib/settings-back";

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

// The route in the address: of one area, or (no area) of the settings
// screen – personal or instance. Old addresses (#admin/…, old tab ids,
// unknown sections) are corrected in place, without a history step; so is
// the instance's section of displays for whoever is no administrator.
export function useSettingsRoute(area?: SettingsArea, admin = true): SettingsRoute {
  const read = (): SettingsRoute => {
    const parsed = typeof location === "undefined" ? null : settingsRouteFor(parseSettingsHash(location.hash), admin);
    return parsed && (!area || parsed.area === area) ? { area: parsed.area, section: parsed.section, anchor: parsed.anchor } : { area: area ?? "settings", section: null, anchor: null };
  };
  const [route, setRoute] = useState<SettingsRoute>(read);
  useEffect(() => {
    const sync = () => {
      const parsed = settingsRouteFor(parseSettingsHash(location.hash), admin);
      if (!parsed || (area && parsed.area !== area)) return;
      if (parsed.redirected && !isSettingsOverview(location.hash)) history.replaceState(history.state, "", `${location.pathname}${location.search}${settingsHash(parsed)}`);
      setRoute((r) => (r.area === parsed.area && r.section === parsed.section && r.anchor === parsed.anchor ? r : { area: parsed.area, section: parsed.section, anchor: parsed.anchor }));
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [area, admin]);
  return route;
}

// #settings/overview (lib/settings-back.ts): no section, a start page of its own on phones.
export function useSettingsOverview() {
  const read = () => typeof location !== "undefined" && isSettingsOverview(location.hash);
  const [overview, setOverview] = useState(read);
  useEffect(() => {
    const sync = () => setOverview(read());
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  return overview;
}

// A section loads: its outline (heading, groups of settings).
export function AdminLoading() {
  return (
    <div className="settings-loading">
      <SettingsSkeleton />
    </div>
  );
}

// An instance section until the parts of /api/admin it shows are there.
export function AdminPending() {
  const { failed, refresh } = useAdmin();
  return (
    <LoadState error={failed} onRetry={refresh}>
      <AdminLoading />
    </LoadState>
  );
}

type DetailProps = {
  area: SettingsArea;
  // The screen's name ("Einstellungen") in the breadcrumb.
  title: string;
  // The section's group in the breadcrumb ("Personen", after "Instanz").
  groupName: string;
  section: SectionDef;
  anchor: string | null;
  // Buttons next to a section's title (e.g. "Aktualisieren").
  detailActions?: ReactNode;
  // Wraps the section content (providers that only sections need).
  Wrap?: ComponentType<{ children: ReactNode }>;
  // How a place of the history reads (components/workspace-app.tsx
  // describeStep), for the back button.
  describePlace: (hash: string) => { title: string };
  // Settings levels (#294, lib/settings-level.ts), only for the personal
  // settings: the person's level and how to change it. A section opened
  // above it says so.
  level?: { value: SettingsLevel; onChange: (level: SettingsLevel) => void };
};

function useText() {
  const t = useT();
  return (text: Text) => t(text.de, text.en);
}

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
  const open = onOpen;
  const visual =
    summary?.spark && summary.spark.filter((v) => typeof v === "number").length >= 2 ? (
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
      <a className="settings-tile rich bars" href={settingsHash({ area, section: section.id, anchor })} data-section={section.id} onClick={open}>
        <span className="settings-tile-icon" aria-hidden>
          <Icon size={20} />
        </span>
        <span className="settings-tile-text">
          <strong>
            {title}
            {level && <LevelDot level={level} decorative />}
          </strong>
          <small>{summary.line || tx(section.description)}</small>
        </span>
        <CaretRight size={16} className="settings-tile-caret" aria-hidden />
        <span className="settings-tile-bars">
          {summary.bars.map((b) => (
            <span key={b.label} className={`settings-tile-bar${b.share === null ? "" : b.share >= 1 ? " full" : b.share >= 0.8 ? " high" : ""}`}>
              <span className="settings-tile-bar-text">
                <span>{b.label}</span>
                <strong>{b.text}</strong>
              </span>
              {b.share !== null && <progress max={1000} value={Math.round(Math.min(1, b.share) * 1000)} aria-label={`${b.label}: ${b.text}`} />}
            </span>
          ))}
        </span>
      </a>
    );
  if (visual || summary?.valueLabel)
    return (
      <a className={`settings-tile rich${tone === "error" ? " alert" : ""}`} href={settingsHash({ area, section: section.id, anchor })} data-section={section.id} onClick={open}>
        <span className="settings-tile-icon" aria-hidden>
          <Icon size={20} />
        </span>
        <span className="settings-tile-text">
          <strong>{title}</strong>
          <small>{summary?.line || tx(section.description)}</small>
        </span>
        <CaretRight size={16} className="settings-tile-caret" aria-hidden />
        <span className="settings-tile-foot">
          {(summary?.value || summary?.badge) && (
            <span className="settings-tile-figure">
              {summary.value && <strong>{summary.value}</strong>}
              {summary.value && summary.valueLabel && <small>{summary.valueLabel}</small>}
              {summary.badge && <StatusBadge tone={summary.tone || "off"}>{summary.badge}</StatusBadge>}
            </span>
          )}
          {visual && <span className="settings-tile-visual">{visual}</span>}
        </span>
      </a>
    );
  return (
    <a
      className={`settings-tile${tone === "error" ? " alert" : ""}`}
      href={settingsHash({ area, section: section.id, anchor })}
      data-section={section.id}
      onClick={open}
    >
      <span className="settings-tile-icon" aria-hidden>
        <Icon size={20} />
      </span>
      <span className="settings-tile-text">
        <strong>
          {title}
          {level && <LevelDot level={level} decorative />}
        </strong>
        <small>{summary?.line || tx(section.description)}</small>
      </span>
      {summary?.value && <span className="settings-tile-value">{summary.value}</span>}
      {summary?.badge && (
        <span className="settings-tile-meta">
          <StatusBadge tone={summary.tone || "off"}>{summary.badge}</StatusBadge>
        </span>
      )}
      <CaretRight size={16} className="settings-tile-caret" aria-hidden />
    </a>
  );
}

// The way back above a page of the settings where they are narrow but the
// top bar is not a phone's, which has it itself (components/settings-back.tsx).
export function BackBar({ describePlace }: { describePlace: (hash: string) => { title: string } }) {
  const { title, go } = useSettingsBack(describePlace);
  return (
    <div className="settings-detail-bar">
      <button type="button" className="settings-back" onClick={go}>
        <ArrowLeft size={18} aria-hidden />
        <span>{title}</span>
      </button>
    </div>
  );
}

export function SettingsDetail({ area, title, groupName, detailActions, section, anchor, Wrap, level, describePlace }: DetailProps) {
  const t = useT();
  const tx = useText();
  const heading = useRef<HTMLHeadingElement>(null);
  const detail = useRef<HTMLDivElement>(null);
  const shownPlace = useRef("");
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
  useEffect(() => {
    if (!anchor) {
      heading.current?.focus({ preventScroll: true });
      return;
    }
    // Not from what was focused on the way (the section's tabs set the
    // address too), and not again when only the level changed.
    const from = document.activeElement;
    const here = shownPlace.current === `${section.id}/${anchor}`;
    shownPlace.current = `${section.id}/${anchor}`;
    const focus = (el: HTMLElement | null) => {
      const now = document.activeElement;
      const free = !now || now === document.body || (!here && now === from && (!detail.current?.contains(now) || now.matches("a[href]")));
      if (free && el) focusOn(el, { preventScroll: true });
    };
    // The anchor may appear once the section has loaded its data.
    let tries = 0;
    const find = () => {
      const target = document.getElementById(anchor);
      if (target) {
        target.scrollIntoView({ block: "start" });
        // The title of a group, the control of a row.
        const control = firstField(target);
        focus(document.getElementById(`${anchor}-title`) ?? (control && !opensKeyboard(control) ? control : target));
      } else if (tries++ < 20) timer = setTimeout(find, 150);
      else focus(heading.current);
    };
    let timer = setTimeout(find, 0);
    return () => clearTimeout(timer);
  }, [section.id, anchor, viewLevel]);
  const body = viewLevel ? (
    <LevelViewProvider level={viewLevel} section={section}>
      {showBody && <Component />}
      {showBody && <LevelMore count={hiddenEntries(section, viewLevel)} onReveal={() => setReveal({ section: section.id, level: "expert" })} />}
    </LevelViewProvider>
  ) : (
    <Component />
  );
  return (
    <div ref={detail} className="settings-detail" data-detail={section.id}>
      <BackBar describePlace={describePlace} />
      <nav className="settings-breadcrumb" aria-label={t("Pfad", "Path")}>
        <a href={settingsHash({ area: "settings" })}>{title}</a>
        <CaretRight size={12} aria-hidden />
        {area === "admin" && (
          <>
            <span>{t("Instanz", "Instance")}</span>
            <CaretRight size={12} aria-hidden />
          </>
        )}
        <span>{groupName}</span>
        <CaretRight size={12} aria-hidden />
        <span aria-current="page">{tx(section.title)}</span>
      </nav>
      <div className="settings-detail-layout">
        <div className="settings-detail-main">
          <header className="settings-detail-head">
            <span className="settings-head-icon" aria-hidden>
              <Icon size={22} />
            </span>
            <div>
              <h1 ref={heading} tabIndex={-1}>
                {tx(section.title)}
              </h1>
              {level && <LevelDot level={lowest} />}
              <p>{tx(section.description)}</p>
            </div>
            {detailActions && <div className="settings-detail-actions">{detailActions}</div>}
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
          <div className="settings-body">{Wrap ? <Wrap>{body}</Wrap> : body}</div>
        </div>
      </div>
    </div>
  );
}
