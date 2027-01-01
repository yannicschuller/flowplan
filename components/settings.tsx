"use client";
// Settings (#532): one screen for the personal settings and – for admins –
// the instance, with one sidebar (components/settings/nav.tsx): Persönlich,
// Verbindungen, Arbeitsbereich, Hilfe & Info, then "Instanz" with Personen,
// Daten, Dienste, Sicherheit, Betrieb. #settings opens the start page
// (components/settings/start.tsx), #settings/<section> a personal section,
// #settings/instance/<section> one of the instance; the old #admin/… lead
// there (lib/settings-sections.ts). docs/settings-architecture.md
import { memo, useCallback, useEffect, useMemo, useRef, useState, type FocusEvent, type PointerEvent } from "react";
import { ArrowCounterClockwise } from "@phosphor-icons/react";
import type { AdminSummary } from "@/lib/admin-summary";
import { parseSettingsHash, settingsHash, settingsWithConnectedApps, settingsWithoutDisplays, settingsWithoutDrive, type GroupMeta, type Text } from "@/lib/settings-sections";
import { sectionVisible } from "@/lib/settings-level";
import { settingsWithoutAi } from "@/lib/settings-ai";
import { useModuleShown } from "@/lib/feature-modules-client";
import { setOwnSettingsLevel, useSettingsLevel } from "@/lib/settings-level-client";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { quotaPossible } from "@/lib/limits-summary";
import { useT } from "./i18n";
import { api } from "./ui";
import { useAiQuota } from "./ai-quota";
import { SettingsDetail, useSettingsOverview, useSettingsRoute, type TileSummary } from "./settings/shell";
import { groupsOf, preloadSection, sectionDefs, type SectionDef } from "./settings/registry";
import { UserSettingsProvider, type UserSettingsProps } from "./settings/user-context";
import { AdminProvider, useAdmin, useAdminOrNull, type AdminView } from "./settings/admin-context";
import { userTiles } from "./settings/user/tiles";
import { adminTiles } from "./settings/admin/tiles";
import { SettingsNav } from "./settings/nav";
import { SettingsStart } from "./settings/start";

const USER = sectionDefs("settings");
const ADMIN = sectionDefs("admin");
const USER_GROUPS = groupsOf("settings");
const ADMIN_GROUPS = groupsOf("admin");
// Instance sections that refresh themselves (the live dashboard, the
// storage check and the push relay check have their own button): no
// second "Aktualisieren".
const OWN_REFRESH = new Set(["monitoring", "storage", "push"]);
// Instance sections that do not read /api/admin (they load their own
// data): no early request for them.
const OWN_DATA = new Set(["monitoring", "push", "messengers", "threats", "ai"]);
// The parts of /api/admin a section shows besides the base (its
// useAdminData), asked together with the address.
const SECTION_VIEWS: Record<string, AdminView[]> = { users: ["base", "people"], signin: ["base", "people"], storage: ["base", "people"], audit: ["base", "audit"] };

// Memoised: a render of the app (presence, notifications, toasts) renders
// the settings again only when one of their props changed.
export default memo(function Settings(props: UserSettingsProps) {
  const admin = !!props.boot.user.isAdmin;
  const { mutate: parentMutate } = props;
  // Every change made in the settings makes the instance's summary stale
  // (the tiles of the start page load it again when they show next).
  const mutate = useCallback(
    (b: Record<string, unknown>, options?: { refresh?: boolean }) => {
      summaryKept = null;
      return parentMutate(b, options);
    },
    [parentMutate],
  );
  const own = { ...props, mutate };
  return (
    <UserSettingsProvider {...own}>
      {admin ? (
        <AdminProvider mutate={mutate} onError={props.onError} userId={props.boot.user.id}>
          <SettingsScreen {...own} />
        </AdminProvider>
      ) : (
        <SettingsScreen {...own} />
      )}
    </UserSettingsProvider>
  );
});

// The instance's facts (/api/admin/summary) for the start page and the
// sidebar's lines; admins only. Kept while the app runs (one per
// administrator): the start page shows the last answer at once and loads
// again only when it is older than SUMMARY_FRESH_MS or a change was made
// in the settings since; "Aktualisieren" always loads.
const SUMMARY_FRESH_MS = 30_000;
let summaryKept: { userId: string; summary: AdminSummary; at: number } | null = null;
function useAdminSummary(enabled: boolean, userId: string, onHome: boolean, onError: (message: string) => void) {
  const [summary, setSummary] = useState<AdminSummary | null>(() => (summaryKept?.userId === userId ? summaryKept.summary : null));
  const errorRef = useRef(onError);
  errorRef.current = onError;
  const load = useCallback(async () => {
    try {
      const next = await api<AdminSummary>("/api/admin/summary");
      summaryKept = { userId, summary: next, at: Date.now() };
      setSummary(next);
    } catch (e) {
      errorRef.current((e as Error).message);
    }
  }, [userId]);
  useEffect(() => {
    if (!enabled || !onHome) return;
    const fresh = summaryKept?.userId === userId && Date.now() - summaryKept.at < SUMMARY_FRESH_MS;
    if (fresh) setSummary(summaryKept!.summary);
    else void load();
  }, [enabled, onHome, userId, load]);
  // Opened straight into a section: the sidebar's lines need it once.
  useEffect(() => {
    if (enabled && !onHome && summaryKept?.userId !== userId) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
  return { summary, load };
}

// A link to a section under the pointer, the finger or the focus: its code
// starts loading now (components/settings/registry.tsx preloadSection).
function preloadLink(event: PointerEvent<HTMLElement> | FocusEvent<HTMLElement>) {
  const link = (event.target as Element | null)?.closest?.("a[href^='#settings']");
  const parsed = link ? parseSettingsHash(link.getAttribute("href") || "") : null;
  if (parsed?.section) preloadSection(parsed.area, parsed.section);
}

// "Aktualisieren" in the header of an instance section: the section's data
// (/api/admin and what it loads on its own) and the summary.
function AdminRefresh({ onSummary }: { onSummary: () => void }) {
  const t = useT();
  const { refresh } = useAdmin();
  return (
    // A compact icon button in the page's header (design review): on
    // phones it stood alone, large, above the content.
    <button
      type="button"
      className="button compact settings-refresh"
      aria-label={t("Aktualisieren", "Refresh")}
      title={t("Aktualisieren", "Refresh")}
      onClick={() => {
        refresh();
        onSummary();
      }}
    >
      <ArrowCounterClockwise size={16} aria-hidden="true" />
    </button>
  );
}

function SettingsScreen(props: UserSettingsProps) {
  const { boot } = props;
  const t = useT();
  const tx = useCallback((text: Text) => t(text.de, text.en), [t]);
  const admin = !!boot.user.isAdmin;
  // The settings level (#294, lib/settings-level.ts): what the sidebar shows.
  const level = useSettingsLevel();
  const levelProp = { value: level, onChange: (next: typeof level) => void setOwnSettingsLevel(props.mutate, next).catch((e) => props.onError((e as Error).message)) };
  // Speicher & KI: the AI ring and the sidebar's line.
  const aiShown = useModuleShown("ai");
  const quota = useAiQuota(aiShown && quotaPossible(boot.ai, !!boot.user.demo));
  const route = useSettingsRoute(undefined, admin);
  // The AI switched off in Funktionen (#1374, lib/settings-ai.ts): no AI section or part.
  // Displays of one's own (#1516) only where the person can have some.
  const ownDisplays = !!boot.instance?.ownDisplays;
  // Network drives (#1663) only where the administration allows them.
  const webdav = !!boot.instance?.webdav;
  const user = useMemo(() => {
    const drive = webdav ? USER : settingsWithoutDrive(USER);
    const own = ownDisplays ? drive : settingsWithoutDisplays(drive);
    const apps = boot.connectedApps ? settingsWithConnectedApps(own) : own;
    return aiShown ? apps : settingsWithoutAi(apps);
  }, [aiShown, boot.connectedApps, ownDisplays, webdav]);
  const found: SectionDef | null = route.section ? (route.area === "admin" ? (admin ? ADMIN : []) : user).find((s) => s.id === route.section) || null : null;
  const onHome = !found;
  const { summary, load: loadSummary } = useAdminSummary(admin, boot.user.id, onHome, props.onError);
  // An instance section's data starts loading with the address, not only
  // once the section's code has arrived and mounted (it shares this request).
  const adminCtx = useAdminOrNull();
  const ensureAdmin = adminCtx?.ensure;
  const needsAdmin = !!found && found.area === "admin" && !OWN_DATA.has(found.id);
  useEffect(() => {
    if (needsAdmin && found) ensureAdmin?.(...(SECTION_VIEWS[found.id] ?? ["base"]));
  }, [needsAdmin, ensureAdmin, found?.id]);
  // The instance's addresses are for admins: everyone else gets the start page.
  const refused = route.area === "admin" && !admin;
  // #settings/instance: the instance's overview (the sidebar's "Übersicht"
  // under "Instanz", #832).
  const atInstance = onHome && route.area === "admin" && admin;
  // Phones: the start page's cards on their own (lib/settings-back.ts).
  const overview = useSettingsOverview() && onHome && !atInstance;
  useEffect(() => {
    if (refused) history.replaceState(history.state, "", `${location.pathname}${location.search}${settingsHash({ area: "settings" })}`);
  }, [refused]);
  const userSummaries = userTiles(boot, props.theme, t, quota, LOCALE_TAG, aiShown);
  const adminSummaries = useMemo(() => (summary ? adminTiles(summary, t) : {}), [summary, t]);
  const summaryOf = useCallback((s: SectionDef) => (s.area === "admin" ? adminSummaries[s.id] : userSummaries[s.id]), [adminSummaries, userSummaries]);
  const listed = useMemo(() => {
    const own = user.filter((s) => sectionVisible(s, level));
    return admin ? [...own, ...ADMIN] : own;
  }, [admin, level, user]);
  const searchable = useMemo(() => (admin ? [...user, ...ADMIN] : user), [admin, user]);
  const groups: GroupMeta[] = admin ? [...USER_GROUPS, ...ADMIN_GROUPS] : USER_GROUPS;
  const groupName = (g: GroupMeta) => (g.id === "workspace" && g.area === "settings" ? t(`Arbeitsbereich „${boot.workspace.name}“`, `Workspace “${boot.workspace.name}”`) : tx(g.title));
  const root = useRef<HTMLDivElement>(null);
  // A new page starts at the top (the app scrolls an inner container).
  useEffect(() => {
    if (!route.anchor) root.current?.scrollIntoView({ block: "start" });
  }, [route.area, route.section, route.anchor]);
  const group = found ? groups.find((g) => g.id === found.group && g.area === found.area) : undefined;
  const crumb = group ? (found?.area === "admin" ? t(`Instanz › ${tx(group.title)}`, `Instance › ${tx(group.title)}`) : groupName(group)) : "";
  return (
    <div
      ref={root}
      className={`utility-content settings-shell settings-page sv${found?.area === "admin" ? " admin-page" : ""}`}
      data-area={found?.area ?? "settings"}
      onPointerOver={preloadLink}
      onPointerDown={preloadLink}
      onFocus={preloadLink}
    >
      <div className="sv-layout" data-home={onHome && !atInstance && !overview ? "true" : "false"} data-overview={overview ? "true" : undefined}>
        <SettingsNav sections={listed} searchable={searchable} groups={groups} groupName={groupName} current={found} home={onHome ? (atInstance ? "admin" : "settings") : null} summaryOf={summaryOf} tx={tx} searchOn={!onHome || atInstance} />
        <div className="sv-main">
          {found ? (
            <SettingsDetail
              key={`${found.area}-${found.id}`}
              area={found.area}
              title={t("Einstellungen", "Settings")}
              groupName={crumb}
              section={found}
              anchor={route.anchor}
              level={found.area === "settings" ? levelProp : undefined}
              describePlace={props.describePlace}
              detailActions={found.area === "admin" && !OWN_REFRESH.has(found.id) ? <AdminRefresh onSummary={() => void loadSummary()} /> : undefined}
            />
          ) : (
            <SettingsStart
              boot={boot}
              theme={props.theme}
              quota={quota}
              searchable={searchable}
              summaryOf={summaryOf}
              level={levelProp}
              admin={admin ? { summary, tiles: adminSummaries, sections: ADMIN } : null}
              atInstance={atInstance}
              overview={overview}
              describePlace={props.describePlace}
              tx={tx}
            />
          )}
        </div>
      </div>
    </div>
  );
}

