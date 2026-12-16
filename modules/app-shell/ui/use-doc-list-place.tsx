import type { Bootstrap, Page } from "@/modules/shared/types";
import type { Screen } from "./screen";
import { useWorkspaceLayout } from "./use-workspace-layout";
import { useT } from "@/modules/i18n/ui/i18n";
import { useFrameTabs } from "./frame-tabs";
import type { PageLocation } from "@/modules/ui/page-location";
import { useState, useMemo } from "react";
import { type DocPlace, parsePlace, placeKey, docListIndex, shownPlace as docListPlace } from "@/modules/app-shell/document-list";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { isPhoneLayout } from "@/modules/ui/phone-media";
import { PageIcon, SIDEBAR_EMOJI } from "@/modules/ui/ui/ui";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { SpaceIcon } from "@/modules/workspaces/ui/space-appearance";
import { openModeOf } from "@/modules/settings-kit/open-place";
import { runWorkspaceAction } from "./background-tasks";
export function useDocListPlace({ boot, mobile, screen, pageId, activePages, docList, setDocList, setMobile, phone, t, tabs, openPage }: {
  boot: Bootstrap;
  mobile: boolean;
  screen: Screen;
  pageId: string | null;
  activePages: Page[];
  docList: boolean;
  setDocList: ReturnType<typeof useWorkspaceLayout>["setDocList"];
  setMobile: ReturnType<typeof useWorkspaceLayout>["setMobile"];
  phone: boolean;
  t: ReturnType<typeof useT>;
  tabs: ReturnType<typeof useFrameTabs>;
  openPage: (id: string, target?: PageLocation, keepNav?: boolean) => Promise<void>;
}) {
  // The document list (#1010, modules/app-shell/ui/document-list.tsx): its place –
  // a space or a page with sub-pages, chosen in the tree – kept for this
  // window (sessionStorage), and on phones whether its screen shows.
  const docListKey = `flowplan.doclist-place:${boot.workspace.id}`;
  const [docPlaceChosen, setDocPlaceChosen] = useState<DocPlace | null>(null);
  useLayoutSync(() => {
    try {
      setDocPlaceChosen(parsePlace(window.sessionStorage.getItem(docListKey)));
    } catch {
      setDocPlaceChosen(null);
    }
  }, [docListKey]);
  const chooseDocPlace = (place: DocPlace) => {
    setDocPlaceChosen(place);
    try {
      sessionStorage.setItem(docListKey, placeKey(place));
    } catch {}
  };
  const [docListScreen, setDocListScreen] = useState(false);
  // The screen gives way to the drawer and to any other place opened
  // meanwhile (the tab bar, a link).
  const [docListMobile, setDocListMobile] = useState(mobile);
  if (docListMobile !== mobile) {
    setDocListMobile(mobile);
    if (mobile) setDocListScreen(false);
  }
  const [listLocation, setListLocation] = useState({ screen, pageId });
  if (listLocation.screen !== screen || listLocation.pageId !== pageId) {
    setListLocation({ screen, pageId });
    setDocListScreen(false);
  }
  const docIndex = useMemo(() => docListIndex(activePages), [activePages]);
  const docPlace = useMemo(
    () => docListPlace(docPlaceChosen, activePages, boot.spaces, activePages.find((p) => p.id === pageId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [docPlaceChosen, activePages, boot.spaces, pageId],
  );
  const toggleDocList = () => {
    // On phones the list is a screen: on, it shows at once.
    const next = !docList;
    setDocList(next);
    setDocListScreen(next && isPhoneLayout());
    if (next && isPhoneLayout()) setMobile(false);
  };
  // A click in the tree on a space or a page with sub-pages makes it the
  // list's place. On phones that shows the list instead of the page.
  // Returns true when the click is done (phones).
  const placeFromTree = (place: DocPlace): boolean => {
    if (!docList) return false;
    chooseDocPlace(place);
    if (!isPhoneLayout()) return false;
    setMobile(false);
    setDocListScreen(true);
    return true;
  };
  // Beside the page on wide windows (hidden by the stylesheet below 1024 px
  // and in focus mode); on phones only as its own screen.
  const docListShown = docList && (phone ? docListScreen : true);
  const docPlaceInfo = useMemo(() => {
    if (docPlace?.kind === "page") {
      const p = activePages.find((x) => x.id === docPlace.id);
      return { title: p?.title || t("Ohne Titel", "Untitled"), icon: <PageIcon name={shownPageIcon(p?.icon || "", p?.kind || "document")} size={17} emojiSize={SIDEBAR_EMOJI} /> };
    }
    const sp = boot.spaces.find((x) => x.id === docPlace?.id);
    return { title: sp?.name || "", icon: <SpaceIcon icon={sp?.icon || ""} color={sp?.icon_color} /> };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docPlace, activePages, boot.spaces]);
  const openFromList = (e: React.MouseEvent | React.KeyboardEvent, id: string) => {
    if ((e.metaKey || e.ctrlKey) && tabs.on) {
      e.preventDefault();
      tabs.openPlace(`page=${id}`, openModeOf(e));
      return;
    }
    setDocListScreen(false);
    if (tabs.on && tabs.openPlace(`page=${id}`, "here")) return;
    runWorkspaceAction(openPage(id));
  };
  const auxOpenFromList = (e: React.MouseEvent, id: string) => {
    if (e.button !== 1 || !tabs.on) return;
    e.preventDefault();
    tabs.openPlace(`page=${id}`, openModeOf(e));
  };
  return {
    docPlaceChosen,
    chooseDocPlace,
    setDocListScreen,
    docIndex,
    docPlace,
    toggleDocList,
    placeFromTree,
    docListShown,
    docPlaceInfo,
    openFromList,
    auxOpenFromList,
  };
}
export type DocListPlace = ReturnType<typeof useDocListPlace>;
