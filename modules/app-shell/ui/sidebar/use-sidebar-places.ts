import { pageLocationHash } from "@/modules/ui/page-location";
import { openModeOf } from "@/modules/settings-kit/open-place";
import { useMemo } from "react";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { useActivityReport } from "@/modules/chat/ui/activity-report";
import { PLAN_MEETING_EVENT, type PlanMeeting } from "@/modules/scheduling/ui/schedule-button";
import { CONNECT_CALENDAR_EVENT, type ConnectCalendar } from "@/modules/calendar/ui/calendar-wizard-event";
import type { ChatContext } from "@/modules/chat/ui/chat-view";
import type { MailContext } from "@/modules/mail/ui/use-mail";
import { setMailAvailable, setMailClient } from "@/modules/mail/mail-known";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { isPhoneLayout } from "@/modules/ui/phone-media";
import type { Space } from "@/modules/shared/types";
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
  const { phone } = env;
  const { setMobile, tabs } = frames;
  const { go } = navigation;
  const { setInboxPanel } = dialogs;
  const { setConnectingCalendar, setPlanning } = places;
  const { featureShown } = prefs;
  const { chatShown, mailShown } = sidebarTabState;
  const { activePages, titledPages, writableSpaces } = view;
  const { dark } = prefs;
  const { notifyError } = core;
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
    // For a new database (#1752): the own private space first.
    const own = (s: Space) => Number(s.visibility === "private" && s.owner_id === boot.user.id && !s.parent_id);
    const spaces = boot.spaces
      .filter((s) => !s.deleted_at && !s.encrypted && boot.workspace.role !== "viewer" && (!writableSpaces || writableSpaces.has(s.id)))
      .sort((a, b) => own(b) - own(a));
    return { journals: list("journal"), databases: list("database"), spaces };
  }, [activePages, writableSpaces, boot.workspace.role, boot.spaces, boot.user.id, t]);
  // What the mail client gets from the workspace (modules/mail/ui/use-mail.ts):
  // who is signed in, the people for address suggestions, where a mail can
  // become a page, task or record, and how to go somewhere.
  const mailBoot = boot.instance?.mailClient ?? null;
  // Mail cards in pages offer "Mail öffnen" only to people with the mail
  // client; serial mail on a database view reaches its runtime (#1441).
  const mailUser = boot.user.id;
  useSubscription(() => {
    setMailClient(mailShown && mailBoot ? { boot: mailBoot, userId: mailUser } : null);
    setMailAvailable(mailShown);
    return () => {
      setMailClient(null);
      setMailAvailable(false);
    };
  }, [mailShown, mailBoot, mailUser]);
  const mailPagesRef = useLiveRef(titledPages);
  const mailCtx = useMemo<MailContext | null>(
    () =>
      mailBoot && mailShown
        ? {
            boot: mailBoot,
            userId: boot.user.id,
            userName: boot.user.name,
            workspaceId: boot.workspace.id,
            members: boot.members.filter((m) => !m.disabled).map((m) => ({ name: m.name, email: m.email })),
            spaces: boot.workspace.role === "viewer" ? [] : boot.spaces.filter((sp) => !sp.deleted_at && (!writableSpaces || writableSpaces.has(sp.id))).map((sp) => ({ id: sp.id, name: sp.name })),
            databases: calendarTargets.databases,
            // Documents a mail card can go into (docs/specs/mail.md "Mail cards").
            // Read when the dialog opens, so page changes do not rebuild this context.
            pages: () =>
              boot.workspace.role === "viewer"
                ? []
                : (mailPagesRef.current ?? [])
                    .filter((p) => p.kind === "document" && !p.deleted_at && !p.locked && (!writableSpaces || writableSpaces.has(p.space_id)))
                    .slice(0, 2000)
                    .map((p) => ({ id: p.id, title: p.title, spaceId: p.space_id })),
            phone,
            dark,
            navigate: (hash: string) => {
              setMobile(false);
              location.hash = hash;
            },
            openPage: (pageId: string, rowId?: string | null) => {
              location.hash = pageLocationHash(rowId ? { pageId, rowId } : { pageId });
            },
            notifyError,
          }
        : null,
    [mailBoot, mailShown, boot.user.id, boot.user.name, boot.workspace.id, boot.workspace.role, boot.members, boot.spaces, writableSpaces, calendarTargets, phone, dark, mailPagesRef, setMobile, notifyError],
  );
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
  return { chatCtx, mailCtx, meetingCtx, meetingDatabases, calendarTargets, inboxAction, toggleInbox, openChatPlace };
}
export type SidebarPlaces = ReturnType<typeof useSidebarPlaces>;

declare global {
  interface WindowEventMap {
    [PLAN_MEETING_EVENT]: CustomEvent<PlanMeeting>;
    [CONNECT_CALENDAR_EVENT]: CustomEvent<ConnectCalendar>;
  }
}
