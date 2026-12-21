"use client";
// Settings (#532): one screen for the personal settings and – for admins –
// the instance, with one sidebar (modules/settings/ui/nav.tsx): Persönlich,
// Verbindungen, Arbeitsbereich, Hilfe & Info, then "Instanz" with Personen,
// Daten, Dienste, Sicherheit, Betrieb. #settings opens the start page
// (modules/settings/ui/start.tsx), #settings/<section> a personal section,
// #settings/instance/<section> one of the instance; the old #admin/… lead
// there (modules/settings-kit/settings-sections.ts). docs/settings-architecture.md
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { useCallback, useRef } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { ArrowCounterClockwise } from "@phosphor-icons/react";
import type { AdminSummary } from "@/modules/admin/admin-summary";
import { OVERVIEW_HASH, OVERVIEW_SEGMENT, settingsHash, type GroupMeta, type Text } from "@/modules/settings-kit/settings-sections";
import { useSettingsDialog } from "@/modules/settings-kit/ui/settings-frame";
import { sectionVisible } from "@/modules/settings-kit/settings-level";
import { settingsWithoutAi } from "@/modules/settings-kit/settings-ai";
import { useModuleShown } from "@/modules/feature-modules/feature-modules-client";
import { setOwnSettingsLevel, useSettingsLevel } from "@/modules/settings-kit/settings-level-client";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { quotaPossible } from "@/modules/admin/limits-summary";
import { useT } from "@/modules/i18n/ui/i18n";
import { errorMessage } from "@/modules/platform/error-message";
import { api } from "@/modules/ui/ui/ui";
import { useAiQuota } from "@/modules/admin/ui/ai-quota";
import { SettingsDetail, useSettingsRoute, type TileSummary } from "./shell";
import { groupsOf, sectionDefs, type SectionDef } from "./registry";
import { UserSettingsProvider, type UserSettingsProps } from "./user-context";
import { AdminProvider, useAdmin } from "./admin-context";
import { userTiles } from "./user/tiles";
import { adminTiles } from "./admin/tiles";
import { SettingsNav } from "./nav";
import { SettingsDialogNav } from "./nav-dialog";
import { SettingsStart } from "./start";

const USER = sectionDefs("settings");
const ADMIN = sectionDefs("admin");
const USER_GROUPS = groupsOf("settings");
const ADMIN_GROUPS = groupsOf("admin");
// Instance sections that refresh themselves (the live dashboard, the
// storage check and the push relay check have their own button): no
// second "Aktualisieren".
const OWN_REFRESH = new Set(["monitoring", "storage", "push"]);

export default function Settings(props: UserSettingsProps) {
  const admin = !!props.boot.user.isAdmin;
  return (
    <UserSettingsProvider {...props}>
      {admin ? (
        <AdminProvider mutate={props.mutate} onError={props.onError}>
          <SettingsScreen {...props} />
        </AdminProvider>
      ) : (
        <SettingsScreen {...props} />
      )}
    </UserSettingsProvider>
  );
}

// The instance's facts (/api/admin/summary) for the start page and the
// sidebar's lines; admins only. Loaded again whenever the start page shows
// (after changes in a section) and with "Aktualisieren".
function useAdminSummary(enabled: boolean, onHome: boolean, onError: (message: string) => void) {
  const { data, isError, refetch } = usePanelQuery(["admin-summary"], async (signal) => {
    try {
      return await api<AdminSummary>("/api/admin/summary", undefined, {}, signal);
    } catch (error) {
      if (!signal.aborted) onError(error instanceof Error ? error.message : String(error));
      throw error;
    }
  }, enabled);
  const wasHome = useRef(onHome);
  const refreshHome = useCallback(async () => {
    const entered = onHome && !wasHome.current;
    wasHome.current = onHome;
    if (enabled && entered) await refetch();
  }, [enabled, onHome, refetch]);
  useAbortableTask(refreshHome, { onError: (error) => onError(error.message) });
  return { summary: enabled && !isError ? data ?? null : null, load: refetch };
}

// "Aktualisieren" in the header of an instance section: the section's data
// (/api/admin) and the summary.
function AdminRefresh({ onSummary }: { onSummary: () => void }) {
  const t = useT();
  const { data, ensure } = useAdmin();
  return (
    // A compact icon button in the page's header (design review): on
    // phones it stood alone, large, above the content.
    <button
      type="button"
      className="button compact settings-refresh"
      aria-label={t("Aktualisieren", "Refresh")}
      title={t("Aktualisieren", "Refresh")}
      onClick={() => {
        if (data) ensure();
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
  const tx = (text: Text) => t(text.de, text.en);
  const admin = !!boot.user.isAdmin;
  // The settings level (#294, modules/settings-kit/settings-level.ts): what the sidebar shows.
  const level = useSettingsLevel();
  const levelProp = {
    value: level,
    onChange: (next: typeof level) => {
      setOwnSettingsLevel(props.mutate, next).catch((e) => props.onError(errorMessage(e) ?? ""));
    },
  };
  // Speicher & KI: the AI ring and the sidebar's line.
  const aiShown = useModuleShown("ai");
  const quota = useAiQuota(aiShown && quotaPossible(boot.ai, !!boot.user.demo));
  const route = useSettingsRoute();
  // The AI switched off in Funktionen (#1374, modules/settings-kit/settings-ai.ts): no AI section or part.
  const user = aiShown ? USER : settingsWithoutAi(USER);
  // The dialog (wide screens) opens on "Darstellung & Sprache", not on the
  // overview: the overview is one item of its sidebar (#settings/overview).
  const dialog = useSettingsDialog();
  const overview = route.area === "settings" && !route.section && route.anchor === OVERVIEW_SEGMENT;
  const landing = dialog && route.area === "settings" && !route.section && !overview ? user.find((s) => s.id === "appearance") || null : null;
  const found: SectionDef | null = route.section ? (route.area === "admin" ? (admin ? ADMIN : []) : user).find((s) => s.id === route.section) || null : landing;
  const onHome = !found;
  const { summary, load: loadSummary } = useAdminSummary(admin, onHome, props.onError);
  // The instance's addresses are for admins: everyone else gets the start page.
  const refused = route.area === "admin" && !admin;
  // #settings/instance: the instance's overview (the sidebar's "Übersicht"
  // under "Instanz", #832).
  const atInstance = onHome && route.area === "admin" && admin;
  useLayoutSync(() => {
    // In the dialog the start page is the "Übersicht" item, so that is where they stay.
    if (refused) window.history.replaceState(window.history.state, "", `${location.pathname}${location.search}${dialog ? OVERVIEW_HASH : settingsHash({ area: "settings" })}`);
  }, [refused, dialog]);
  const userSummaries: Record<string, TileSummary> = userTiles(boot, props.theme, t, quota, LOCALE_TAG, aiShown);
  const adminSummaries: Record<string, TileSummary> = summary ? adminTiles(summary, t) : {};
  const summaryOf = (s: SectionDef) => (s.area === "admin" ? adminSummaries[s.id] : userSummaries[s.id]);
  const listed = (() => {
    const own = user.filter((s) => sectionVisible(s, level));
    return admin ? [...own, ...ADMIN] : own;
  })();
  const searchable = admin ? [...user, ...ADMIN] : user;
  const groups: GroupMeta[] = admin ? [...USER_GROUPS, ...ADMIN_GROUPS] : USER_GROUPS;
  const groupName = (g: GroupMeta) => (g.id === "workspace" && g.area === "settings" ? t(`Arbeitsbereich „${boot.workspace.name}“`, `Workspace “${boot.workspace.name}”`) : tx(g.title));
  const root = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  // A new page starts at the top (the app scrolls an inner container; the
  // dialog's page scrolls by itself).
  useLayoutSync(() => {
    if (dialog) {
      if (pane.current && (!route.anchor || overview)) pane.current.scrollTop = 0;
    } else if (!route.anchor) root.current?.scrollIntoView({ block: "start" });
  }, [route, dialog, overview]);
  const group = found ? groups.find((g) => g.id === found.group && g.area === found.area) : undefined;
  const crumb = group ? (found?.area === "admin" ? t(`Instanz › ${tx(group.title)}`, `Instance › ${tx(group.title)}`) : groupName(group)) : "";
  const content = (
    <>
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
          detailActions={found.area === "admin" && !OWN_REFRESH.has(found.id) ? <AdminRefresh onSummary={() => { loadSummary().catch((e) => props.onError(errorMessage(e) ?? "")); }} /> : undefined}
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
          tx={tx}
        />
      )}
    </>
  );
  if (dialog)
    return (
      <div ref={root} className={`settings-dialog-body sv flex h-full min-h-0 w-full${found?.area === "admin" ? " admin-page" : ""}`} data-area={found?.area ?? "settings"} data-home={onHome ? "true" : "false"}>
        <SettingsDialogNav sections={listed} searchable={searchable} current={found} home={overview ? "overview" : atInstance ? "admin" : null} summaryOf={summaryOf} tx={tx} user={{ id: boot.user.id, name: boot.user.name }} />
        <div ref={pane} className="settings-dialog-pane min-w-0 flex-1 overflow-y-auto">
          <div className={`sv-main mx-auto w-full px-8 pt-10 pb-20 ${found?.area === "admin" || atInstance ? "max-w-[80rem]" : "max-w-[54rem]"}`}>{content}</div>
        </div>
      </div>
    );
  return (
    // The screen's grid (Tailwind; the old CSS is app/settings-screen.css): the
    // sidebar (nav.tsx) and the page up to 1760px wide, next to the workspace
    // sidebar; on phones the page first and the sidebar's list under it.
    // .sv (its width, the readable width of forms) stays in
    // app/settings-screen.css with the rules that read it.
    <div
      ref={root}
      className={`utility-content settings-shell scroll-mt-fixed-80 settings-page sv${found?.area === "admin" ? " admin-page" : ""}`}
      data-area={found?.area ?? "settings"}
    >
      <div className="display-grid grid-cols-[16.5rem_minmax(0,1fr)] gap-x-8 [align-items:start] [grid-template-areas:'side_main'] main-narrow:flex main-narrow:flex-col main-narrow:items-stretch" data-home={onHome ? "true" : "false"}>
        <SettingsNav sections={listed} searchable={searchable} groups={groups} groupName={groupName} current={found} home={onHome ? (atInstance ? "admin" : "settings") : null} summaryOf={summaryOf} tx={tx} searchOn={!onHome || atInstance} />
        <div className="sv-main min-w-0 [grid-area:main] main-narrow:order-1">
          {content}
        </div>
      </div>
    </div>
  );
}

