import { pageLocationHash } from "@/modules/ui/page-location";
import { openModeOf } from "@/modules/settings-kit/open-place";
import { useMemo } from "react";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { useActivityReport } from "@/modules/chat/ui/activity-report";
import { PLAN_MEETING_EVENT, type PlanMeeting } from "@/modules/scheduling/ui/schedule-button";
import { CONNECT_CALENDAR_EVENT, type ConnectCalendar } from "@/modules/calendar/ui/calendar-wizard-event";
import type { ChatContext } from "@/modules/chat/ui/chat-view";
import { isPhoneLayout } from "@/modules/ui/phone-media";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellDialogs } from "../dialogs/use-shell-dialogs";
import type { ShellEnvironment } from "../use-shell-environment";
import type { ShellFrames } from "../frames/use-shell-frames";
import type { Navigation } from "../navigation/use-navigation";
import type { Places } from "../navigation/use-places";
import type { ShellPreferences } from "../preferences/use-shell-preferences";
import type { SidebarTabsState } from "./use-sidebar-tabs";
import type { WorkspaceView } from "../shell-data/use-workspace-view";
export function useSidebarPlaces({ core, dialogs, env, frames, navigation, places, prefs, sidebarTabState, view }: { core: PageDataState; dialogs: ShellDialogs; env: ShellEnvironment; frames: ShellFrames; navigation: Navigation; places: Places; prefs: ShellPreferences; sidebarTabState: SidebarTabsState; view: WorkspaceView }) {
  "use no memo";
  const { boot } = core;
  const { t } = env;
  const { setMobile, tabs } = frames;
  const { go } = navigation;
  const { setInboxPanel } = dialogs;
  const { setConnectingCalendar, setPlanning } = places;
  const { featureShown } = prefs;
  const { chatShown } = sidebarTabState;
  const { activePages, writableSpaces } = view;
  // Working here – in a document, the pages, the calendar, whichever tab
  // the sidebar shows – makes one "online" in the chat (#1103), not only
  // while the chat's list is on screen.
  useActivityReport(chatShown ? boot.workspace.id : null);
  const chatPages = useMemo(
    () => activePages.map((p) => ({ id: p.id, title: p.title, icon: shownPageIcon(p.icon, p.kind), kind: p.kind, space_id: p.space_id })),
    [activePages],
  );
  const chatCtx = useMemo<ChatContext>(
    () => ({
      workspaceId: boot.workspace.id,
      me: { id: boot.user.id, name: boot.user.name },
      members: boot.members,
      spaces: boot.spaces,
      writableSpaces: boot.workspace.role === "viewer" ? new Set<string>() : writableSpaces,
      pages: chatPages,
      onOpenPage: (pageId, rowId) => {
        location.hash = pageLocationHash({ pageId, rowId: rowId ?? undefined });
      },
      navigate: (hash) => {
        location.hash = hash;
      },
    }),
    [boot.workspace.id, boot.workspace.role, boot.user.id, boot.user.name, boot.members, boot.spaces, writableSpaces, chatPages],
  );
  const callsShown = featureShown("calls");
  const guestLinksShown = featureShown("guestlinks") && callsShown;
  const meetingCtx = useMemo(
    () => ({
      workspaceId: boot.workspace.id,
      me: { id: boot.user.id, name: boot.user.name },
      members: boot.members,
      spaces: boot.spaces.filter((sp) => !sp.deleted_at && (!writableSpaces || writableSpaces.has(sp.id)) && boot.workspace.role !== "viewer").map((sp) => ({ id: sp.id, name: sp.name })),
      guestLinks: guestLinksShown,
      mail: !!boot.instance?.mail,
      calls: callsShown,
      recording: !!boot.myLimits?.mediaServer,
    }),
    [boot.workspace.id, boot.workspace.role, boot.user.id, boot.user.name, boot.members, boot.spaces, writableSpaces, boot.instance?.mail, boot.myLimits?.mediaServer, guestLinksShown, callsShown],
  );
  const meetingDatabases = useMemo(() => activePages.filter((p) => p.kind === "database").map((p) => ({ id: p.id, title: p.title || t("Ohne Titel", "Untitled") })), [activePages, t]);
  useWindowListener(PLAN_MEETING_EVENT, (event) => setPlanning(event.detail ?? {}));
  useWindowListener(CONNECT_CALENDAR_EVENT, (event) => setConnectingCalendar(event.detail ?? {}));
  // "Kalender verbinden": the journals and databases one may change here.
  const calendarTargets = useMemo(() => {
    const writable = (p: (typeof activePages)[number]) => boot.workspace.role !== "viewer" && (!writableSpaces || writableSpaces.has(p.space_id));
    const list = (kind: string) => activePages.filter((p) => p.kind === kind && writable(p)).map((p) => ({ id: p.id, title: p.title || t("Ohne Titel", "Untitled") }));
    return { journals: list("journal"), databases: list("database") };
  }, [activePages, writableSpaces, boot.workspace.role, t]);
  // The inbox is a panel beside the sidebar (the phone: its own screen).
  const toggleInbox = () => {
    if (isPhoneLayout()) go("inbox");
    else setInboxPanel((open) => !open);
  };
  const inboxAction = {
    onClick: () => toggleInbox(),
  };
  const openChatPlace = (place: string, e?: React.MouseEvent) => {
    if (e && tabs.on && openModeOf(e) !== "here" && tabs.openPlace(place, openModeOf(e))) return;
    setMobile(false);
    location.hash = place;
  };
  return { chatCtx, meetingCtx, meetingDatabases, calendarTargets, inboxAction, toggleInbox, openChatPlace };
}
export type SidebarPlaces = ReturnType<typeof useSidebarPlaces>;

declare global {
  interface WindowEventMap {
    [PLAN_MEETING_EVENT]: CustomEvent<PlanMeeting>;
    [CONNECT_CALENDAR_EVENT]: CustomEvent<ConnectCalendar>;
  }
}
