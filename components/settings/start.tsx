"use client";
// The start page of the settings (#settings, #532): the search over every
// area on top, then the person's own state – "Konto & Sicherheit" (the
// signed-in address, the kind of account, the way to the sign-in methods
// and the security check), a compact "Dein Setup" (appearance with a small
// preview, notifications, devices) and storage and AI as rings – and
// "Arbeitsbereich auf einen Blick" (#832): one tile each for the workspace
// and the person's role, members, spaces and import & export, all from the
// bootstrap, each only up to the person's settings level. Admins also see
// one compact card of the instance's state (problems and notices of the
// sections, version and uptime from /api/admin/summary) that leads to
// "Instanz auf einen Blick" (#settings/instance, the sidebar's "Übersicht"
// under "Instanz"): on top the state of the instance and the live panels
// (admin/live-panels.tsx: people, requests, AI, storage, errors, server,
// accounts, sign-ins, backups, background work – charts of real data, each
// linked to its section), then one tile each for accounts, storage and
// backup, monitoring, failed sign-ins, features and the version. Every
// tile is a link into its section; numbers are live (/api/admin/summary,
// the panels' /api/admin/monitoring?view=live), a trend only where a
// history exists. Phones start with the search and the list of all sections
// (components/settings/nav.tsx); the cards are its "Übersicht", a page of
// its own (#settings/overview).
import { clockOptions } from "@/lib/clock";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { loadView } from "../view-fallback";
import dynamic from "next/dynamic";
import {
  ArrowsClockwise,
  Bell,
  CaretRight,
  CheckCircle,
  DeviceMobile,
  GearSix,
  HardDrives,
  MagnifyingGlass,
  Palette,
  Pulse,
  ShieldCheck,
  ShieldWarning,
  SquaresFour,
  UsersThree,
  WarningCircle,
  XCircle,
  type Icon,
} from "@phosphor-icons/react";
import type { AdminSummary } from "@/lib/admin-summary";
import { FEATURE_MODULES } from "@/lib/feature-modules";
import { moduleLabels } from "@/lib/feature-block-texts";
import { useFeatureModules } from "@/lib/feature-modules-client";
import { LANGUAGES } from "@/lib/i18n";
import { aiSummary, storageSummary } from "@/lib/limits-summary";
import { LOCALE_TAG } from "@/lib/locale-tag";
import type { QuotaStatus } from "@/lib/ai/quota-shared";
import { settingsHash, type Text } from "@/lib/settings-sections";
import { searchSettings, type SettingsSearchResult } from "@/lib/settings-search";
import { useModuleShown } from "@/lib/feature-modules-client";
import { openDesktopSettings, useDesktopSettings } from "@/lib/desktop-settings";
import { openMobileSettings, useMobileSettings } from "@/lib/native-app";
import { sectionVisible, withinLevel, type SettingsLevel } from "@/lib/settings-level";
import type { ThemeChoice } from "@/lib/theme";
import type { Bootstrap } from "@/lib/types";
import { useT } from "../i18n";
import { useMedia } from "../use-media";
import { PHONE_MEDIA } from "@/lib/phone-media";
import { LevelSwitch, useLevelName } from "../settings-level";
import { StatusBadge, type Tone } from "../settings-ui";
import { Sparkline } from "../sparkline";
import { instanceState, InstanceLive, type StripItem } from "./admin/live-panels";
import { num, uptime } from "./admin/monitoring-format";
import { PagePreview, Ring, ringText, sizeText, StorageStack } from "./previews";
import { BackBar, Tile, type TileSummary } from "./shell";
import type { SectionDef } from "./registry";
import { useAdmin } from "./admin-context";

// The hint on a newer release (lib/update-check.ts), loaded only when there is one.
const UpdateHintCard = dynamic(() => loadView(() => import("./admin/update-hint"), { quiet: true }), { ssr: false });

type StartProps = {
  boot: Bootstrap;
  theme: ThemeChoice;
  quota: QuotaStatus | null;
  // Every section the search finds (the instance's for admins).
  searchable: SectionDef[];
  summaryOf: (s: SectionDef) => TileSummary | undefined;
  level: { value: SettingsLevel; onChange: (level: SettingsLevel) => void };
  // Admins: the summary of the instance (null while it loads).
  admin: { summary: AdminSummary | null; tiles: Record<string, TileSummary>; sections: SectionDef[] } | null;
  // #settings/instance: the instance's overview instead of the start page.
  atInstance: boolean;
  // #settings/overview: the cards as a page of their own on phones, where
  // #settings is the search and the list of sections. Wide: the same page.
  overview: boolean;
  describePlace: (hash: string) => { title: string };
  tx: (text: Text) => string;
};

const time = (at: number) => {
  const d = new Date(at);
  return Date.now() - at < 86_400_000 ? d.toLocaleTimeString(LOCALE_TAG, clockOptions({ hour: "2-digit", minute: "2-digit" })) : d.toLocaleDateString(LOCALE_TAG, { day: "numeric", month: "short" });
};

export function SettingsStart({ boot, theme, quota, searchable, summaryOf, level, admin, atInstance, overview, describePlace, tx }: StartProps) {
  const t = useT();
  const [query, setQuery] = useState("");
  const levelName = useLevelName();
  const desktop = useDesktopSettings();
  const mobile = useMobileSettings();
  // The longer hint is cut off on a phone.
  const phone = useMedia(PHONE_MEDIA);
  const results = useMemo(() => (query.trim() ? searchSettings(searchable, query, tx, { desktop, mobile }) : null), [query, searchable, tx, desktop, mobile]);
  // #settings/instance (the old #admin): the instance's overview, a page of
  // its own (the sidebar's "Übersicht" under "Instanz", #832).
  if (atInstance && admin)
    return (
      <div className="settings-home sv-start">
        <BackBar describePlace={describePlace} />
        <header className="settings-home-head">
          <span className="settings-head-icon" aria-hidden>
            <ShieldCheck size={26} />
          </span>
          <div>
            <h1 id="settings-start-instance">{t("Instanz auf einen Blick", "Instance at a glance")}</h1>
            <p>{`${t("Instanz", "Instance")} · ${t("nur für Admins", "admins only")}`}</p>
          </div>
        </header>
        <section className="sv-start-block sv-start-instance" id="instance-overview" aria-labelledby="settings-start-instance">
          <InstanceOverview {...admin} />
        </section>
      </div>
    );
  // A personal section, if the settings level shows it.
  const shown = (id: string) => searchable.find((s) => s.area === "settings" && s.id === id && sectionVisible(s, level.value));
  const above = (l: SettingsLevel | undefined) => (l && !withinLevel(l, level.value) ? l : undefined);
  const resultSummary = (r: SettingsSearchResult<SectionDef>): TileSummary | undefined => {
    // A setting of the desktop app itself (flowplan#1191): opens its own settings window.
    if (r.entry?.desktop) return { line: t("Desktop-App", "Desktop app") };
    if (r.entry?.mobile) return { line: t("App-Einstellungen", "App settings") };
    if (r.section.area === "admin")
      return { line: r.entry ? t(`Instanz › ${tx(r.section.title)}`, `Instance › ${tx(r.section.title)}`) : t("Instanz", "Instance"), badge: t("Instanz", "Instance"), tone: "off" };
    const high = above(r.level);
    if (high)
      return {
        line: r.entry ? t(`in ${tx(r.section.title)} · Stufe ${levelName(high)}`, `in ${tx(r.section.title)} · ${levelName(high)} level`) : t(`Stufe ${levelName(high)}`, `${levelName(high)} level`),
      };
    return r.entry ? { line: t(`in ${tx(r.section.title)}`, `in ${tx(r.section.title)}`) } : summaryOf(r.section);
  };
  return (
    <div className="settings-home sv-start">
      {overview && <BackBar describePlace={describePlace} />}
      <header className="settings-home-head">
        <span className="settings-head-icon" aria-hidden>
          <GearSix size={26} />
        </span>
        <div>
          <h1>{overview ? t("Übersicht", "Overview") : t("Einstellungen", "Settings")}</h1>
          <p>{t(`${boot.user.name} · Arbeitsbereich „${boot.workspace.name}“`, `${boot.user.name} · workspace “${boot.workspace.name}”`)}</p>
        </div>
      </header>
      <div className="settings-search sv-start-search" role="search">
        <MagnifyingGlass size={17} aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={admin && !phone ? t("Einstellung suchen – auch in der Instanz …", "Search settings – the instance too …") : t("Einstellung suchen …", "Search settings …")}
          aria-label={t("Einstellung suchen", "Search settings")}
          onKeyDown={(e) => {
            if (e.key === "Enter" && results?.[0]) {
              if (results[0].entry?.desktop && openDesktopSettings(results[0].entry.desktop)) return;
              if (results[0].entry?.mobile && openMobileSettings()) return;
              location.hash = settingsHash({ area: results[0].section.area, section: results[0].section.id, anchor: results[0].anchor });
            }
          }}
        />
      </div>
      {results ? (
        <section className="settings-results" aria-label={t("Suchergebnisse", "Search results")}>
          <p className="settings-results-count" role="status">
            {results.length === 1 ? t("1 Treffer", "1 result") : results.length ? t(`${results.length} Treffer`, `${results.length} results`) : t("Nichts gefunden. Versuche ein anderes Wort.", "Nothing found. Try another word.")}
          </p>
          <ul className="settings-tiles list">
            {results.map((r, i) => (
              <li key={`${r.section.area}-${r.section.id}-${i}`}>
                <Tile
                  section={r.section}
                  summary={resultSummary(r)}
                  title={r.entry ? tx(r.entry.title) : tx(r.section.title)}
                  anchor={r.anchor}
                  level={r.section.area === "settings" ? above(r.level) : undefined}
                  onOpen={r.entry?.desktop ? (e) => openDesktopSettings(r.entry?.desktop) && e.preventDefault() : r.entry?.mobile ? (e) => openMobileSettings() && e.preventDefault() : undefined}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <>
          <LevelSwitch value={level.value} onChange={level.onChange} />
          <section className="sv-start-block" aria-labelledby="settings-start-you">
            <h2 id="settings-start-you">{t("Für dich", "For you")}</h2>
            <div className="sv-start-you">
              <AccountCard boot={boot} shown={shown} />
              <SetupCard boot={boot} theme={theme} summaryOf={summaryOf} searchable={searchable} />
              <UsageCard boot={boot} quota={quota} />
            </div>
          </section>
          <WorkspaceGlance boot={boot} shown={shown} summaryOf={summaryOf} />
          {admin && <InstanceCard {...admin} />}
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------- for everyone

function UsageCard({ boot, quota }: { boot: Bootstrap; quota: QuotaStatus | null }) {
  const t = useT();
  const storage = boot.myLimits ? storageSummary(boot.myLimits, t, LOCALE_TAG) : null;
  // The AI switched off in Funktionen (#1374): no AI ring.
  const aiShown = useModuleShown("ai");
  const ai = boot.user.demo || !aiShown ? null : aiSummary(boot.ai, quota, t, LOCALE_TAG);
  const showAi = !!ai && ai.state !== "none";
  if (!storage && !showAi) return null;
  return (
    <div className="sv-start-card sv-start-usage">
      <h3>{showAi ? t("Speicher & KI", "Storage & AI") : t("Speicher", "Storage")}</h3>
      <div className="sv-start-rings">
        {storage && (
          <a className="sv-start-ring" href={settingsHash({ area: "settings", section: "usage", anchor: "storage" })}>
            <Ring share={storage.share} center={ringText(storage.share)} label={t("Speicher", "Storage")} size={84} />
            <span>
              <strong>{t("Speicher", "Storage")}</strong>
              <small>{storage.text}</small>
            </span>
          </a>
        )}
        {showAi && ai && (
          <a className="sv-start-ring" href={settingsHash({ area: "settings", section: "usage", anchor: "ai" })}>
            <Ring share={ai.share} tone={2} center={ringText(ai.share, ai.state === "off")} label={t("KI-Kontingent", "AI quota")} size={84} />
            <span>
              <strong>{t("KI-Kontingent", "AI quota")}</strong>
              <small>{ai.text}</small>
            </span>
          </a>
        )}
      </div>
    </div>
  );
}

type StartTile = { id: string; section: string; anchor?: string; Icon: Icon; title: string; value?: string; line: string; tone?: Tone; badge?: string; visual?: ReactNode };

// Tiles with a figure, each a link into its section.
function StartTiles({ area, list }: { area: "settings" | "admin"; list: StartTile[] }) {
  return (
    <ul className="sv-start-tiles">
      {list.map((tile) => (
        <li key={tile.id}>
          <a className={`sv-start-tile${tile.tone === "error" ? " alert" : ""}`} href={settingsHash({ area, section: tile.section, anchor: tile.anchor })} data-tile={tile.id}>
            <span className="sv-start-tile-head">
              <span className="sv-start-icon" aria-hidden>
                <tile.Icon size={18} />
              </span>
              <strong>{tile.title}</strong>
              {tile.tone === "ok" ? (
                <CheckCircle size={16} weight="fill" className="sv-start-ok" aria-hidden />
              ) : tile.tone === "warn" || tile.tone === "error" ? (
                <WarningCircle size={16} weight="fill" className={`sv-start-warn tone-${tile.tone}`} aria-hidden />
              ) : null}
              <CaretRight size={14} className="sv-start-caret" aria-hidden />
            </span>
            {tile.value && <span className="sv-start-value">{tile.value}</span>}
            <small className="sv-start-line">{tile.line}</small>
            {tile.badge && <StatusBadge tone={tile.tone && tile.tone !== "ok" ? tile.tone : "info"}>{tile.badge}</StatusBadge>}
            {tile.visual && <span className="sv-start-visual">{tile.visual}</span>}
          </a>
        </li>
      ))}
    </ul>
  );
}

type StartRow = { id: string; anchor?: string; Icon: Icon; title: string; line: string; visual?: ReactNode };

// A card of rows, each a link into a personal section ("Dein Setup",
// "Konto & Sicherheit").
function StartRows({ className, title, rows }: { className: string; title: string; rows: StartRow[] }) {
  return (
    <div className={`sv-start-card sv-start-setup ${className}`}>
      <h3>{title}</h3>
      <ul>
        {rows.map((r) => (
          <li key={`${r.id}-${r.anchor ?? ""}`}>
            <a href={settingsHash({ area: "settings", section: r.id, anchor: r.anchor })}>
              {r.visual ? <span className="sv-start-thumb">{r.visual}</span> : (
                <span className="sv-start-icon" aria-hidden>
                  <r.Icon size={18} />
                </span>
              )}
              <span className="sv-side-text">
                <span>{r.title}</span>
                <small>{r.line}</small>
              </span>
              <CaretRight size={14} aria-hidden />
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Offline use on this device (components/offline.ts), loaded on demand.
function useOfflineState(userId: string) {
  const [state, setState] = useState<"on" | "off" | "unsupported" | null>(null);
  useEffect(() => {
    let live = true;
    void import("../offline")
      .then(async (m) => {
        if (!m.offlineSupported()) return "unsupported" as const;
        const marker = await m.offlineMarker();
        return marker?.user === userId ? ("on" as const) : ("off" as const);
      })
      .then((s) => live && setState(s))
      .catch(() => live && setState(null));
    return () => {
      live = false;
    };
  }, [userId]);
  return state;
}

function SetupCard({ boot, theme, summaryOf, searchable }: { boot: Bootstrap; theme: ThemeChoice; summaryOf: (s: SectionDef) => TileSummary | undefined; searchable: SectionDef[] }) {
  const t = useT();
  const offline = useOfflineState(boot.user.id);
  const section = (id: string) => searchable.find((s) => s.area === "settings" && s.id === id);
  const notifications = section("notifications");
  const themeName = theme === "dark" ? t("Dunkel", "Dark") : theme === "light" ? t("Hell", "Light") : t("Design wie das Gerät", "Theme follows device");
  const language = boot.language ? LANGUAGES[boot.language].name : t("Sprache automatisch", "Language automatic");
  const rows: StartRow[] = [
    { id: "appearance", Icon: Palette, title: t("Design", "Theme"), line: `${themeName} · ${language}`, visual: <PagePreview small /> },
    ...(notifications ? [{ id: "notifications", Icon: Bell, title: t("Benachrichtigungen", "Notifications"), line: summaryOf(notifications)?.line || "" }] : []),
    {
      id: "devices",
      Icon: DeviceMobile,
      title: t("Dieses Gerät", "This device"),
      line:
        offline === "on"
          ? t("Offline-Kopie an", "Offline copy on")
          : offline === "off"
            ? t("Offline-Kopie aus", "Offline copy off")
            : offline === "unsupported"
              ? t("Offline hier nicht möglich", "Offline not possible here")
              : " ",
    },
  ];
  return <StartRows className="sv-start-own" title={t("Dein Setup", "Your setup")} rows={rows} />;
}

type Shown = (id: string) => SectionDef | undefined;

// Konto & Sicherheit (#832): who is signed in and how, the way to the
// sign-in methods and – from "Normal" on – the security check.
function AccountCard({ boot, shown }: { boot: Bootstrap; shown: Shown }) {
  const t = useT();
  const account = shown("account");
  const check = shown("security");
  const kind = boot.ldapAccount ? "LDAP" : boot.localAccount ? (boot.ssoLinked ? t("E-Mail-Konto · SSO verbunden", "E-mail account · SSO linked") : t("E-Mail-Konto", "E-mail account")) : "SSO";
  const rows: StartRow[] = [];
  if (account)
    rows.push(
      { id: "account", Icon: account.Icon, title: boot.user.email || boot.user.name, line: kind },
      { id: "account", anchor: "sessions", Icon: DeviceMobile, title: t("Anmeldung & Geräte", "Sign-in & devices"), line: t("Passkeys, Zwei-Faktor, angemeldete Geräte", "Passkeys, two-factor, signed-in devices") },
    );
  if (check) rows.push({ id: "security", Icon: check.Icon, title: t(check.title.de, check.title.en), line: t(check.description.de, check.description.en) });
  if (!rows.length) return null;
  return <StartRows className="sv-start-account" title={t("Konto & Sicherheit", "Account & security")} rows={rows} />;
}

// Arbeitsbereich auf einen Blick (#832): what the bootstrap says about the
// workspace, one tile per section the settings level shows.
function WorkspaceGlance({ boot, shown, summaryOf }: { boot: Bootstrap; shown: Shown; summaryOf: (s: SectionDef) => TileSummary | undefined }) {
  const t = useT();
  const guests = boot.members.filter((m) => m.guest).length;
  const workspace = shown("workspace");
  const role = (workspace && summaryOf(workspace)?.badge) || "";
  const pages = boot.pageCounts?.pages ?? boot.pages.length;
  const tile = (id: string, title: string, value: string | undefined, line?: string): StartTile[] => {
    const s = shown(id);
    return s ? [{ id, section: id, Icon: s.Icon, title, value, line: line ?? summaryOf(s)?.line ?? t(s.description.de, s.description.en) }] : [];
  };
  const list = [
    ...tile("workspace", t("Arbeitsbereich", "Workspace"), role, t(`Deine Rolle in „${boot.workspace.name}“`, `Your role in “${boot.workspace.name}”`)),
    ...tile("members", t("Mitglieder", "Members"), num(boot.members.length), guests ? (guests === 1 ? t("davon 1 Gast", "1 of them a guest") : t(`davon ${guests} Gäste`, `${guests} of them guests`)) : t("Keine Gäste", "No guests")),
    ...tile("spaces", t("Bereiche", "Spaces"), num(boot.spaces.length)),
    ...tile("data", t("Import & Export", "Import & export"), pages === 1 ? t("1 Seite", "1 page") : t(`${num(pages)} Seiten`, `${num(pages)} pages`)),
  ];
  if (!list.length) return null;
  return (
    <section className="sv-start-block sv-start-workspace" aria-labelledby="settings-start-workspace">
      <h2 id="settings-start-workspace">{t("Arbeitsbereich auf einen Blick", "Workspace at a glance")}</h2>
      <StartTiles area="settings" list={list} />
    </section>
  );
}

// ------------------------------------------------------------------ admins

// The state line's problems and notices: the tiles' errors and warnings.
function stripItems(sections: SectionDef[], tiles: Record<string, TileSummary>, t: (de: string, en: string) => string) {
  const listed = (tone: string): StripItem[] =>
    sections.filter((s) => tiles[s.id]?.tone === tone).map((s) => ({ id: s.id, title: t(s.title.de, s.title.en), badge: tiles[s.id].badge }));
  return { problems: listed("error"), notices: listed("warn") };
}

// The start page's compact card of the instance (#832): its state, the
// most severe problem or notice, version and uptime – the live panels and
// tiles are on "Instanz auf einen Blick" (#settings/instance).
function InstanceCard({ summary, tiles, sections }: { summary: AdminSummary | null; tiles: Record<string, TileSummary>; sections: SectionDef[] }) {
  const t = useT();
  const { problems, notices } = stripItems(sections, tiles, t);
  const { tone, StateIcon, headline } = instanceState(problems, notices, !!summary, t);
  const first = problems[0] ?? notices[0];
  const g = summary?.general;
  return (
    <section className="sv-start-block" aria-labelledby="settings-start-instance-state">
      <h2 id="settings-start-instance-state">{t("Instanz", "Instance")}</h2>
      <div className="sv-start-card sv-start-state">
        <div className={`live-strip-head ${tone}`}>
          <span className="live-strip-icon" aria-hidden>
            <StateIcon size={20} weight="bold" />
          </span>
          <div>
            <strong role="status">{headline}</strong>
            {first && (
              <ul className="live-strip-items">
                <li>
                  <a href={settingsHash({ area: "admin", section: first.id })}>
                    {first.badge ? `${first.title}: ${first.badge}` : first.title}
                  </a>
                </li>
              </ul>
            )}
            <small className="muted">
              {g
                ? [`v${g.version}`, t(`läuft seit ${uptime(g.uptimeSeconds, t)}`, `running for ${uptime(g.uptimeSeconds, t)}`), summary.monitoring.errorsHour === 1 ? t("1 Fehler in der letzten Stunde", "1 error in the last hour") : t(`${num(summary.monitoring.errorsHour)} Fehler in der letzten Stunde`, `${num(summary.monitoring.errorsHour)} errors in the last hour`), g.update && t(`Update auf ${g.update} verfügbar`, `Update to ${g.update} available`)].filter(Boolean).join(" · ")
                : " "}
            </small>
          </div>
        </div>
        <a className="button sv-start-state-link" href={settingsHash({ area: "admin" })}>
          {t("Zur Instanz-Übersicht", "To the instance overview")}
          <CaretRight size={14} aria-hidden />
        </a>
      </div>
    </section>
  );
}

function InstanceOverview({ summary, tiles, sections }: { summary: AdminSummary | null; tiles: Record<string, TileSummary>; sections: SectionDef[] }) {
  const t = useT();
  const { mutate, onError } = useAdmin();
  const [laterHere, setLaterHere] = useState("");
  const { off } = useFeatureModules();
  const labels = moduleLabels(t);
  const { problems, notices } = stripItems(sections, tiles, t);
  // On top: a newer release, unless this administrator put it off
  // ("Später"), then the state and the live panels; the tiles below.
  const hint = summary?.general.updateHint;
  const update = hint && !hint.later && hint.latest !== laterHere ? (
    <UpdateHintCard
      hint={hint}
      installMethod={summary?.general.installMethod}
      onLater={() => {
        setLaterHere(hint.latest);
        void mutate({ action: "admin.updateLater", version: hint.latest }).catch((e) => onError((e as Error).message));
      }}
    />
  ) : null;
  const live = (
    <>
      {update}
      <InstanceLive problems={problems} notices={notices} version={summary?.general.version} uptimeSeconds={summary?.general.uptimeSeconds} loaded={!!summary} />
    </>
  );
  if (!summary)
    return (
      <>
        {live}
        <div className="sv-start-tiles placeholder" aria-hidden />
      </>
    );
  const s = summary;
  // The same count as the state line's headline (the sections' problems
  // and notices) plus the monitoring's own alerts and failing workers.
  const warnings = problems.length + notices.length + s.monitoring.alerts.length + s.monitoring.failingWorkers.length;
  const on = FEATURE_MODULES.filter((m) => !off.includes(m));
  const backupLine = s.storage.restorePending
    ? t("Wiederherstellung wartet auf Neustart", "Restore waits for a restart")
    : !s.storage.backup.enabled
      ? t("Geplante Sicherung aus", "Scheduled backup off")
      : s.storage.backup.lastAt
        ? t(`Letzte Sicherung ${time(s.storage.backup.lastAt)}`, `Last backup ${time(s.storage.backup.lastAt)}`)
        : t("Noch keine Sicherung", "No backup yet");
  const list: StartTile[] = [
    {
      id: "accounts",
      section: "users",
      Icon: UsersThree,
      title: t("Konten & Sitzungen", "Accounts & sessions"),
      value: num(s.users.total),
      line: [
        s.users.sessions === 1 ? t("1 aktive Sitzung", "1 active session") : t(`${num(s.users.sessions)} aktive Sitzungen`, `${num(s.users.sessions)} active sessions`),
        t(`${num(s.users.activeNow)} gerade aktiv`, `${num(s.users.activeNow)} active now`),
      ].join(" · "),
      visual:
        s.charts.active24h.filter((v) => typeof v === "number").length >= 2 ? (
          <Sparkline values={s.charts.active24h} label={t("Aktive Personen je Stunde, letzte 24 Stunden", "Active people per hour, last 24 hours")} height={30} />
        ) : undefined,
    },
    {
      id: "storage",
      section: "storage",
      Icon: HardDrives,
      title: t("Speicher & Sicherung", "Storage & backup"),
      value: sizeText(s.storage.bytes),
      line: backupLine,
      tone: s.storage.backup.failed ? "error" : !s.storage.backup.enabled || s.storage.restorePending ? "warn" : undefined,
      badge: s.storage.backup.failed ? t("Sicherung fehlgeschlagen", "Backup failed") : s.storage.s3?.failing ? t("S3 meldet Fehler", "S3 reports errors") : undefined,
      visual: <StorageStack databaseBytes={s.storage.databaseBytes} uploadBytes={s.storage.uploadBytes} />,
    },
    {
      id: "monitoring",
      section: "monitoring",
      Icon: Pulse,
      title: t("Überwachung", "Monitoring"),
      value: warnings ? (warnings === 1 ? t("1 Warnung", "1 warning") : t(`${warnings} Warnungen`, `${warnings} warnings`)) : t("In Ordnung", "OK"),
      line: [
        s.monitoring.errorsHour === 1 ? t("1 Fehler in der letzten Stunde", "1 error in the last hour") : t(`${num(s.monitoring.errorsHour)} Fehler in der letzten Stunde`, `${num(s.monitoring.errorsHour)} errors in the last hour`),
        s.monitoring.failingWorkers.length > 0 && (s.monitoring.failingWorkers.length === 1 ? t("1 Hintergrunddienst mit Fehler", "1 background service failing") : t(`${s.monitoring.failingWorkers.length} Hintergrunddienste mit Fehler`, `${s.monitoring.failingWorkers.length} background services failing`)),
      ]
        .filter(Boolean)
        .join(" · "),
      tone: problems.length ? "error" : warnings ? "warn" : "ok",
    },
    {
      id: "signins",
      section: "threats",
      anchor: "addresses",
      Icon: ShieldWarning,
      title: t("Fehlgeschlagene Anmeldungen", "Failed sign-ins"),
      value: num(s.securityCenter.failedDay),
      line: [
        t("letzte 24 Stunden", "last 24 hours"),
        s.securityCenter.open > 0 && (s.securityCenter.open === 1 ? t("1 offener Vorfall", "1 open incident") : t(`${s.securityCenter.open} offene Vorfälle`, `${s.securityCenter.open} open incidents`)),
        s.securityCenter.blocks > 0 && (s.securityCenter.blocks === 1 ? t("1 Sperre", "1 block||ip") : t(`${s.securityCenter.blocks} Sperren`, `${s.securityCenter.blocks} blocks||ip`)),
      ]
        .filter(Boolean)
        .join(" · "),
      tone: s.securityCenter.critical ? "error" : s.securityCenter.open ? "warn" : undefined,
    },
    {
      id: "features",
      section: "general",
      anchor: "modules-off",
      Icon: SquaresFour,
      title: t("Funktionen", "Features"),
      value: t(`${on.length} von ${FEATURE_MODULES.length} an`, `${on.length} of ${FEATURE_MODULES.length} on`),
      line: off.length ? t(`Aus: ${off.map((m) => labels[m]).join(", ")}`, `Off: ${off.map((m) => labels[m]).join(", ")}`) : t("Alle eingeschaltet", "All switched on"),
      visual: (
        <span className="sv-start-modules" aria-hidden>
          {FEATURE_MODULES.map((m) => (
            <i key={m} className={off.includes(m) ? "off" : "on"} />
          ))}
        </span>
      ),
    },
    {
      id: "version",
      section: "general",
      anchor: "version",
      Icon: ArrowsClockwise,
      title: t("Version", "Version"),
      value: `v${s.general.version}`,
      line: [s.general.update ? t(`Update auf ${s.general.update} verfügbar`, `Update to ${s.general.update} available`) : t("Aktuell", "Up to date"), t(`läuft seit ${uptime(s.general.uptimeSeconds, t)}`, `running for ${uptime(s.general.uptimeSeconds, t)}`)].join(" · "),
      tone: s.general.update ? "info" : undefined,
      badge: s.general.update ? t("Update", "Update") : undefined,
    },
  ];
  return (
    <>
      {live}
      <StartTiles area="admin" list={list} />
    </>
  );
}
