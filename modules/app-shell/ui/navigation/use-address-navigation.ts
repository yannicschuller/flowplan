import { z } from "zod";
import { elementOf } from "@/modules/ui/dom-target";
import { applyTheme, themeChoice, watchTheme } from "@/modules/appearance/theme";
import { parseSettingsHash, redirectedSettingsHash } from "@/modules/settings-kit/settings-sections";
import { firstRun } from "@/modules/mobile/app-shortcuts";
import { clearPlaceholders } from "@/modules/files/ui/image-placeholder";
import { transitionView, withoutViewTransition } from "@/modules/app-shell/view-transition";
import { editorDigit, familyShortcut, ownDigitShortcut } from "@/modules/app-shell/workspace-shortcuts";
import { parsePageLocation, pageLocationHash } from "@/modules/ui/page-location";
import { validPlaceIn } from "../frame-tabs";
import { activeKeymap, cancelPendingSequence, isMacPlatform, matchKey, shortcutLetter, SEQUENCE_TIMEOUT_MS } from "@/modules/ui/keymap";
import { LIBRARY_HOME, parseLibraryHash } from "@/modules/document-model/library";
import { parseBrowseHash } from "@/modules/ui/browse-location";
import { appCopyUnreachable } from "@/modules/ui/offline-store";
import { useState, useEffectEvent, useCallback, useRef } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { currentToast, dismissToast, showToast } from "@/modules/ui/ui/toast";
import { appCache, bootKey, clearAppCache } from "@/modules/shared/swr-cache";
import { routePendingDone, ROUTE_PENDING_ATTRIBUTE, WORKSPACE_READY } from "@/modules/app-shell/route-pending";
import { byBlockId, jumpTo } from "@/modules/app-shell/jump";
import { installTaskFeedback } from "@/modules/ui/motion";
import type { Bootstrap } from "@/modules/shared/types";
import { api, SIGNED_OUT_EVENT } from "@/modules/ui/ui/ui";
import { parseSubspaceHash } from "@/modules/workspaces/subspace-tree";
import { loadCatalog } from "@/modules/templates/template-catalog-client";
import { parseChatHash } from "@/modules/chat/chat-client";
import { parseMailHash, samePlace } from "@/modules/shared/mail-app-route";
import { parseOfficeHash } from "@/modules/files/office-edit";
import { parseMeetingHash, parseMeetingJoinHash } from "@/modules/shared/meeting-rules";
import { CATALOG_LOCALE } from "../lazy-views";
import { runWorkspaceAction } from "../background-tasks";
import { isPhoneLayout } from "@/modules/ui/phone-media";
import { openQuickCapture } from "../open-quick-capture";
import { isTyping, inKeyWidget } from "../shortcuts/key-targets";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellDialogs } from "../dialogs/use-shell-dialogs";
import type { ShellEnvironment } from "../use-shell-environment";
import type { ShellFrames } from "../frames/use-shell-frames";
import type { Navigation } from "./use-navigation";
import type { NewPageDraft } from "../new-page/use-new-page-draft";
import type { NewPageFlow } from "../new-page/use-new-page-flow";
import type { PageOpening } from "./use-open-page";
import type { PaletteHandleState } from "../use-palette-handle";
import type { Places } from "./use-places";
import type { ShellPreferences } from "../preferences/use-shell-preferences";
import type { WorkspaceAppProps } from "../workspace-app-props";
import type { ShortcutState } from "../shortcuts/use-shortcut-state";
import type { SidebarTabsState } from "../sidebar/use-sidebar-tabs";
export function useAddressNavigation({ core, dialogs, env, frames, navigation, newPageDraft, newPageFlow, pageOpening, paletteHandle, places, prefs, props, shortcutState, sidebarTabState }: { core: PageDataState; dialogs: ShellDialogs; env: ShellEnvironment; frames: ShellFrames; navigation: Navigation; newPageDraft: NewPageDraft; newPageFlow: NewPageFlow; pageOpening: PageOpening; paletteHandle: PaletteHandleState; places: Places; prefs: ShellPreferences; props: WorkspaceAppProps; shortcutState: ShortcutState; sidebarTabState: SidebarTabsState }) {
  "use no memo";
  const { boot, bootRef, currentId, currentWorkspace, dataRef, keepNavOnce, mutate, navigationPending, navigationVersion, notifyError, refreshInBackground, screen, screenRef, setBoot, setData, setOnline, setPageId, setRouteSettled, setScreen, setSignedOut } = core;
  const { setCapture, setInboxPanel, setSetupCode, setShare } = dialogs;
  const { hydrated, t } = env;
  const { presentingRef, setMobile } = frames;
  const { go, tabsRef } = navigation;
  const { setCreate, setSpaceId } = newPageDraft;
  const { newPageFromTemplate } = newPageFlow;
  const { openPage } = pageOpening;
  const { openSearch } = paletteHandle;
  const { setChatPlace, setCollectionId, setLibraryPlace, setMailPlace, setMeetingId, setOfficeFile, setSubspaceId } = places;
  const { setDark, setTheme } = prefs;
  const { useTemplate } = props;
  const { favoriteOpenersRef, printOpenPageRef, sequenceHint, shortcutRef } = shortcutState;
  const sidebarTabKey = useEffectEvent((e: KeyboardEvent) => sidebarTabState.sidebarTabKey(e));
  // The shell stays inert until the other workspace has loaded, so settings,
  // exports and new pages cannot act on the one being left.
  const [switching, setSwitching] = useState(false);
  const latestSwitch = useRef(0);
  // The place the address named before "#inbox" (a panel over it).
  const lastPlace = useRef("");
  // The first place of a workspace switched to: its tabs' active one
  // (#279), else the start page.
  // The open page went to the trash (#553): on to its parent page – the
  // nearest one that is still there – or the start page, instead of the
  // trash. The undo note says where it went and takes it back.
  function leaveDeleted(id: string | null) {
    const pages = bootRef.current.pages;
    let parent = id ? pages.find((p) => p.id === id)?.parent_id : null;
    while (parent) {
      const page = pages.find((p) => p.id === parent);
      if (page && !page.deleted_at) {
        runWorkspaceAction(openPage(page.id));
        return;
      }
      parent = page?.parent_id ?? null;
    }
    currentId.current = null;
    setPageId(null);
    go("home");
  }
  function goStart(b: Bootstrap, keepNav: boolean) {
    const place = tabsRef.current.switchTo(b.workspace.id, validPlaceIn(b.pages, !!b.user.isAdmin));
    if (!place || place === "home") return go("home", keepNav);
    if (location.hash !== `#${place}`) {
      if (keepNav) keepNavOnce.current = true;
      location.hash = place;
    }
  }
  // The own order of the workspaces (#991): shown at once, saved for the
  // person on every device.
  function reorderWorkspaces(ids: string[]) {
    mutate({ action: "profile.workspaceOrder", workspaceIds: ids }).catch((e) => notifyError(e));
  }
  // `fromSidebar`: switched in the sidebar's workspace menu (or a workspace
  // created there). On phones the drawer then stays open, showing the new
  // workspace's pages to pick one; a switch from elsewhere (a notification,
  // a link, Settings, a moved page) closes it as any navigation does.
  async function switchWorkspace(id: string, { fromSidebar = false } = {}) {
    const version = ++navigationVersion.current;
    latestSwitch.current = version;
    navigationPending.current = true;
    setSwitching(true);
    // Been there in this tab: its sidebar and start page show at once (the
    // shell stays inert until the fresh state is there).
    const previous = bootRef.current;
    const kept = appCache().get<Bootstrap>(bootKey(id))?.value;
    if (kept && kept.user.id === previous.user.id) {
      setBoot(kept);
      setPageId(null);
      currentId.current = null;
      setData(null);
      goStart(kept, fromSidebar);
    }
    try {
      const b = await api<Bootstrap>(`/api/bootstrap?workspace=${id}`);
      if (version !== navigationVersion.current) return;
      currentWorkspace.current = b.workspace.id;
      setBoot(b);
      setPageId(null);
      currentId.current = null;
      setData(null);
      goStart(b, fromSidebar);
      setSpaceId(b.spaces[0]?.id || "");
    } catch (e) {
      if (kept && version === navigationVersion.current) setBoot(previous);
      if (version === navigationVersion.current) notifyError(e, () => runWorkspaceAction(switchWorkspace(id, { fromSidebar })));
    } finally {
      if (version === navigationVersion.current)
        navigationPending.current = false;
      if (version === latestSwitch.current) setSwitching(false);
    }
  }
  const navigationReady = useRef(false);
  const announceReady = useEffectEvent(() => {
    if (hydrated) window.dispatchEvent(new Event(WORKSPACE_READY));
  });
  const switchFromNavigation = useEffectEvent(switchWorkspace);
  useSubscription(() => {
    installTaskFeedback();
    const choice = themeChoice();
    setTheme(choice);
    setDark(applyTheme(choice));
    const stopTheme = watchTheme((isDark, choice) => {
      setDark(isDark);
      setTheme(choice);
    });
    let opening = true;
    const navigate = () => {
      // The plain address is the start page's too: back to it from a page
      // shows it (as the app opens, it is on the screen already).
      const fragment = location.hash.slice(1) || (opening ? "" : "home");
      // The address changed by a workspace switch in the sidebar: the
      // drawer on phones stays open (go, goStart).
      const keepNav = keepNavOnce.current;
      keepNavOnce.current = false;
      if (fragment && !/^(inbox|search|new|capture|setup|workspace=)/.test(fragment) && !fragment.startsWith("search=")) lastPlace.current = fragment;
      if (fragment.startsWith("page=")) {
        const target = parsePageLocation(location.hash);
        if (!target) {
          notifyError(t("Dieser Seitenlink ist ungültig.", "This page link is invalid."));
          return;
        }
        // "Teilen-Dialog öffnen" (#1232, Settings → Freigaben): the page,
        // then its share dialog; the parameter leaves the address.
        if (target.share) {
          const plain = { pageId: target.pageId };
          window.history.replaceState(window.history.state, "", `${location.pathname}${location.search}${pageLocationHash(plain)}`);
          const opened = currentId.current !== target.pageId || screenRef.current !== "page" ? openPage(target.pageId, plain, keepNav) : Promise.resolve();
          runWorkspaceAction(opened.then(() => setShare(true)));
          return;
        }
        if (currentId.current !== target.pageId || screenRef.current !== "page")
          runWorkspaceAction(openPage(target.pageId, target, keepNav));
        // A block link (#88): scroll to the block, which flashes; the block
        // then leaves the address, so the same link works again.
        if (target.blockId) {
          const blockId = target.blockId;
          jumpTo(target, byBlockId(blockId), 8000, {
            onMissing: () =>
              showToast({
                text: t(
                  "Diesen Block gibt es nicht mehr – die Seite ist geöffnet.",
                  "This block no longer exists – the page is open.",
                ),
              }),
            onDone: () => {
              const here = parsePageLocation(location.hash);
              if (here?.blockId === blockId)
                window.history.replaceState(null, "", `${location.pathname}${location.search}${pageLocationHash({ ...here, blockId: undefined })}`);
            },
          });
        }
      } else if (parseMeetingJoinHash(fragment)) {
        // A meeting to join at once (desktop 1.5.0): the meeting stays in
        // the address without "join", so back or a reload does not join again.
        const id = parseMeetingJoinHash(fragment)!;
        window.history.replaceState(window.history.state, "", `${location.pathname}${location.search}#meeting/${id}`);
        navigate();
        const me = bootRef.current.user;
        import("@/modules/calls/ui/call-store")
          .then(({ joinCall }) => joinCall({ kind: "meeting", id }, { id: me.id, name: me.name }, undefined, undefined, { check: true }))
          .catch(notifyError);
      } else if (fragment === "journal/today") {
        // Today's journal page (desktop 1.5.0), like "Journal: Heute".
        const back =
          screenRef.current === "page" && currentId.current ? `page=${currentId.current}` : screenRef.current || "home";
        window.history.replaceState(null, "", `${location.pathname}${location.search}#${back}`);
        shortcutRef.current("journalToday");
      } else if (parseMeetingHash(fragment)) {
        setMeetingId(parseMeetingHash(fragment)!.id);
        if (screenRef.current !== "meetings") {
          screenRef.current = "meetings";
          transitionView(
            () => {
              setScreen("meetings");
              if (!keepNav) setMobile(false);
            },
            { kind: "page" },
          );
        } else if (!keepNav) setMobile(false);
      } else if (parseOfficeHash(fragment)) {
        setOfficeFile(parseOfficeHash(fragment));
        if (screenRef.current !== "office") {
          screenRef.current = "office";
          transitionView(
            () => {
              setScreen("office");
              if (!keepNav) setMobile(false);
            },
            { kind: "page" },
          );
        } else if (!keepNav) setMobile(false);
      } else if (parseMailHash(fragment)) {
        const next = parseMailHash(fragment);
        setMailPlace((before) => (samePlace(before, next) ? before : next));
        if (screenRef.current !== "mail") {
          screenRef.current = "mail";
          transitionView(
            () => {
              setScreen("mail");
              if (!keepNav) setMobile(false);
            },
            { kind: "page" },
          );
        } else if (!keepNav) setMobile(false);
      } else if (parseChatHash(fragment)) {
        setChatPlace(parseChatHash(fragment));
        if (screenRef.current !== "chat") {
          screenRef.current = "chat";
          transitionView(
            () => {
              setScreen("chat");
              if (!keepNav) setMobile(false);
            },
            { kind: "page" },
          );
        } else if (!keepNav) setMobile(false);
      } else if (parseSubspaceHash(fragment)) {
        setSubspaceId(parseSubspaceHash(fragment));
        if (screenRef.current !== "subspace") {
          screenRef.current = "subspace";
          transitionView(
            () => {
              setScreen("subspace");
              if (!keepNav) setMobile(false);
            },
            { kind: "page" },
          );
        } else if (!keepNav) setMobile(false);
      } else if (parseBrowseHash(fragment)) {
        // The page browser reads its tab and space from the address itself.
        if (screenRef.current !== "browse") {
          screenRef.current = "browse";
          transitionView(
            () => {
              setScreen("browse");
              if (!keepNav) setMobile(false);
            },
            { kind: "page" },
          );
        } else if (!keepNav) setMobile(false);
      } else if (fragment === LIBRARY_HOME || parseLibraryHash(fragment)) {
        setLibraryPlace(parseLibraryHash(fragment));
        if (screenRef.current !== "library") {
          screenRef.current = "library";
          transitionView(
            () => {
              setScreen("library");
              if (!keepNav) setMobile(false);
            },
            { kind: "page" },
          );
        } else if (!keepNav) setMobile(false);
      } else if (fragment === "inbox" && !isPhoneLayout()) {
        // The inbox is a panel over the place the person was at: the address
        // goes back to that place (as the quick actions below do).
        setInboxPanel(true);
        location.replace(`#${lastPlace.current || "home"}`);
        if (!keepNav) setMobile(false);
      } else if (
        ["home", "inbox", "tasks", "graph", "trash", "media", "settings", "tags", "study", "calendars"].includes(
          fragment,
        ) ||
        /^tags\/[0-9a-f-]{36}$/.test(fragment) ||
        /^collection\/[0-9a-f-]{36}$/.test(fragment) ||
        // A section of the settings or the administration: #settings/account
        // (modules/settings/ui/shell.tsx reads the rest).
        parseSettingsHash(fragment)
      ) {
        // The administration's old addresses (#admin/…, #532) are the
        // instance's part of the settings now: replaced, no new step.
        const moved = redirectedSettingsHash(fragment);
        if (moved && fragment.startsWith("admin")) window.history.replaceState(window.history.state, "", `${location.pathname}${location.search}${moved}`);
        const base = z.enum(["collection", "home", "inbox", "tasks", "graph", "trash", "media", "settings", "tags", "study", "calendars"]).parse(parseSettingsHash(fragment) ? "settings" : fragment.split("/")[0]);
        if (base === "collection") setCollectionId(fragment.split("/")[1]);
        if (screenRef.current !== base) {
          screenRef.current = base;
          transitionView(
            () => {
              setScreen(base);
              if (!keepNav) setMobile(false);
            },
            { kind: "page" },
          );
        } else if (!keepNav) setMobile(false);
        // The start page shows recently opened and edited pages: current.
        if (fragment === "home") refreshInBackground();
      } else if (fragment === "search" || fragment === "new" || fragment === "capture") {
        // Quick actions of the mobile app and the home screen icon (long press).
        if (fragment === "search") openSearch();
        else if (fragment === "capture") openQuickCapture(setCapture);
        else setCreate(true);
        const back =
          screenRef.current === "page" && currentId.current ? `page=${currentId.current}` : screenRef.current || "home";
        window.history.replaceState(null, "", `${location.pathname}#${back}`);
      } else if (fragment === "setup" || fragment.startsWith("setup?")) {
        // A setup link (#839): read once, then out of the address so it is
        // neither bookmarked nor shared by accident; the dialog checks it
        // (modules/admin/ui/setup-link-dialog.tsx).
        const code = new URLSearchParams(fragment.slice("setup?".length)).get("config") ?? "";
        const back =
          screenRef.current === "page" && currentId.current ? `page=${currentId.current}` : screenRef.current || "home";
        window.history.replaceState(null, "", `${location.pathname}${location.search}#${back}`);
        setSetupCode(code);
      } else if (fragment.startsWith("workspace=") || fragment.startsWith("search=")) {
        // From the mobile app (Focus filters, Siri "Search Flowplan"): the
        // workspace to switch to, or the search with its text.
        const params = new URLSearchParams(fragment);
        const workspace = params.get("workspace");
        const text = params.get("search");
        const back =
          screenRef.current === "page" && currentId.current ? `page=${currentId.current}` : screenRef.current || "home";
        window.history.replaceState(null, "", `${location.pathname}#${back}`);
        if (workspace && /^[0-9a-f-]{36}$/i.test(workspace) && workspace !== currentWorkspace.current)
          runWorkspaceAction(switchFromNavigation(workspace));
        if (text !== null) openSearch({ query: text.slice(0, 200) });
      }
    };
    // What the app opens with comes without a transition.
    withoutViewTransition(navigate);
    opening = false;
    // The address names no other place (or one that does not open): the
    // start page is the right one. Otherwise the layout effect below ends
    // the wait with the commit that draws the place.
    if (screenRef.current === "home") {
      routePendingDone();
      setRouteSettled(true);
    }
    window.addEventListener("hashchange", navigate);
    // The global shortcuts, as the keymap says (modules/ui/keymap.ts; own
    // combinations in the shortcut overlay). Combinations without Ctrl, ⌘ or
    // Alt ("?") do not count while typing.
    const key = (e: KeyboardEvent) => {
      // The navigation drawer on small screens closes like a dialog – unless
      // the Escape closed a dialog or menu above it ("Mehr", #185), which
      // Radix marks handled.
      if (e.key === "Escape" && !e.defaultPrevented) setMobile(false);
      if (e.isComposing || presentingRef.current) return;
      // Ctrl/⌘+P on an open page: the print options first (#215), Enter
      // prints. Elsewhere (and with Shift or Alt) the browser's own.
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && shortcutLetter(e) === "p" && screenRef.current === "page" && dataRef.current && !dataRef.current.encrypted && document.querySelector(".page-content")) {
        e.preventDefault();
        if (!document.querySelector(".print-dialog")) printOpenPageRef.current();
        return;
      }
      // The digit chords (#991, modules/app-shell/workspace-shortcuts.ts): Ctrl/⌘ + Shift
      // + 1 … 9 the 1st … 9th workspace in the person's order, ⌥ ⌘ / Ctrl +
      // Alt + 1 … 9 the 1st … 9th favourite as the sidebar shows them – or
      // the chords the person chose. In the editor its own digits stay its
      // own (lists, headings); not under a dialog; an own shortcut on the
      // same combination comes first.
      const mac = isMacPlatform(),
        keymap = activeKeymap();
      const digitAllowed = () =>
        !(editorDigit(e, mac) && elementOf(e.target)?.closest('[contenteditable="true"]')) &&
        !document.querySelector('[role="dialog"][aria-modal="true"]') &&
        !ownDigitShortcut(e, keymap, mac);
      const nth = e.defaultPrevented ? null : familyShortcut(e, "workspaces", mac, keymap);
      if (nth && digitAllowed()) {
        const target = bootRef.current.workspaces[nth - 1];
        if (target) {
          e.preventDefault();
          cancelPendingSequence();
          if (target.id !== currentWorkspace.current) runWorkspaceAction(switchFromNavigation(target.id));
          return;
        }
      }
      const favorite = e.defaultPrevented || nth ? null : familyShortcut(e, "favorites", mac, keymap);
      if (favorite && digitAllowed()) {
        const open = favoriteOpenersRef.current[favorite - 1];
        if (open) {
          e.preventDefault();
          cancelPendingSequence();
          open();
          return;
        }
      }
      // The sidebar's tabs (#1082, modules/chat/sidebar-tabs.ts): Alt + 1 / 2 / 3,
      // not under a dialog, an own shortcut on it comes first.
      if (!e.defaultPrevented && !document.querySelector('[role="dialog"][aria-modal="true"]') && !ownDigitShortcut(e, keymap, mac) && sidebarTabKey(e)) {
        e.preventDefault();
        cancelPendingSequence();
        return;
      }
      const { action, waiting } = matchKey(e, isTyping(e.target) || inKeyWidget(e.target));
      // The first key of a sequence ("G", then T, #967): a small hint while
      // the second is awaited – unless an undo offer is showing.
      if (waiting) {
        if (currentToast()?.tone !== "undo") {
          const shown = showToast({ text: `${waiting} …`, duration: SEQUENCE_TIMEOUT_MS });
          sequenceHint.current = shown;
        }
        return;
      }
      if (sequenceHint.current !== null) {
        dismissToast(sequenceHint.current);
        sequenceHint.current = null;
      }
      if (!action) return;
      // A whiteboard has its own search for ⌘F (it marks the event handled).
      if (action === "find" && e.defaultPrevented) return;
      e.preventDefault();
      // Once, also when the app reports the same key (modules/mobile/app-shortcuts.ts).
      if (firstRun(action)) shortcutRef.current(action);
    };
    // The app's stored copy of a server it cannot reach counts as offline.
    const network = () => setOnline(navigator.onLine && !appCopyUnreachable());
    network();
    // A 401 while working: the banner instead of a reload (modules/ui/ui/ui.tsx).
    const signedOut = (e: Event) => {
      e.preventDefault();
      // Nothing of this person stays in the tab's cache.
      clearAppCache();
      clearPlaceholders();
      setSignedOut(true);
    };
    window.addEventListener("keydown", key);
    window.addEventListener("online", network);
    window.addEventListener("offline", network);
    window.addEventListener(SIGNED_OUT_EVENT, signedOut);
    if (!navigationReady.current) {
      navigationReady.current = true;
      announceReady();
    }
    return () => {
      stopTheme();
      window.removeEventListener("hashchange", navigate);
      window.removeEventListener("keydown", key);
      window.removeEventListener("online", network);
      window.removeEventListener("offline", network);
      window.removeEventListener(SIGNED_OUT_EVENT, signedOut);
    };
  }, [openPage, openSearch, refreshInBackground, setMobile, notifyError, t, setOnline, currentId, keepNavOnce, bootRef, dataRef, setSignedOut, setRouteSettled, currentWorkspace, setScreen, screenRef, printOpenPageRef, setCreate, favoriteOpenersRef, setLibraryPlace, sequenceHint, setDark, setMeetingId, setTheme, presentingRef, setCapture, setSetupCode, setShare, setInboxPanel, setCollectionId, setChatPlace, setMailPlace, setOfficeFile, shortcutRef, setSubspaceId]);
  useLayoutSync(() => {
    if (hydrated && navigationReady.current) window.dispatchEvent(new Event(WORKSPACE_READY));
  }, [hydrated]);
  useLayoutSync(() => {
    if (screen === "home") return;
    if (document.documentElement.hasAttribute(ROUTE_PENDING_ATTRIBUTE)) routePendingDone();
    setRouteSettled(true);
  }, [screen, setRouteSettled]);
  const templateUsed = useRef(false);
  const applyTemplateFromUrl = useEffectEvent(async (useTemplate: string) => {
    const applyTemplate = async () => {
      const space = boot.spaces.find((s) =>
        ["owner", "editor"].includes(("role" in s && z.string().safeParse(s.role).data) || "editor"),
      );
      // The "New page" dialog with the template chosen: the name first,
      // the template's as a start (#213).
      const sid = space?.id || boot.spaces[0]?.id || "";
      // A template that comes with Flowplan (public gallery).
      if (useTemplate.startsWith("starter:")) {
        const key = useTemplate.slice(8);
        const builtIn = (await loadCatalog(CATALOG_LOCALE))[key];
        if (!builtIn) throw new Error(t("Diese Vorlage ist nicht mehr verfügbar.", "This template is no longer available."));
        newPageFromTemplate({ starter: key, name: builtIn.name, kind: builtIn.kind }, sid, null, false);
        return;
      }
      const list = await api<{ id: string; name: string; kind: string }[]>(
        `/api/templates?workspace=${boot.workspace.id}`,
      );
      const template = list.find((t) => t.id === useTemplate);
      if (!template)
        throw new Error(t("Diese Vorlage ist nicht mehr verfügbar.", "This template is no longer available."));
      newPageFromTemplate({ saved: template.id, name: template.name, kind: template.kind }, sid, null, false);
    };
    await applyTemplate().catch(notifyError);
  });
  const applyUrlTemplate = useCallback(async () => {
    if (!useTemplate || templateUsed.current) return;
    templateUsed.current = true;
    window.history.replaceState(null, "", location.pathname + location.hash);
    await applyTemplateFromUrl(useTemplate);
  }, [useTemplate]);
  useAbortableTask(applyUrlTemplate, { onError: notifyError });
  return { switching, leaveDeleted, reorderWorkspaces, switchWorkspace };
}
export type AddressNavigation = ReturnType<typeof useAddressNavigation>;
