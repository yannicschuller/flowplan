// The layout's "recents" section (P4): the pages the person opened last
// in this workspace, newest first (GET /api/navigation/section, name
// "recents": only pages they may still read). Each is drawn from the
// sidebar's own list of pages – titles of encrypted spaces decrypted
// there, as the tree shows them – and opens like a favourite. Asked again
// when an opened page has loaded (its visit is recorded then) and on the
// workspace's live signal.
import { useCallback, useState } from "react";
import { Key, Lock } from "@phosphor-icons/react";
import { api, reportError, PageIcon, SIDEBAR_LIST_ICON } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { openModeOf } from "@/modules/settings-kit/open-place";
import { shownLimit, sectionDefaultLimit, SIDEBAR_LAYOUT_MAX, type SidebarSection } from "@/modules/shared/sidebar-layout";
import { runWorkspaceAction } from "../background-tasks";
import type { ShellModel } from "../shell-model";
import { browseHash } from "@/modules/ui/browse-location";
import { SectionEmpty, SectionFrame } from "./section-parts";
import { SidebarSectionPreview } from "./sidebar-section-preview";
import { useSectionReload } from "./use-section-reload";

const LIVE_EVENTS = ["flowplan:workspace-changed", "flowplan:pages-changed"];

export function RecentsSection({ shell, section, label }: { shell: ShellModel; section: SidebarSection; label: string }) {
  "use no memo";
  const { core, env, frames, pageOpening, treeDrag, treeUi, view } = shell;
  const { boot, data, pageId, screen } = core;
  const { t } = env;
  const { tabs } = frames;
  const { openPage } = pageOpening;
  const { pressMenu } = treeDrag;
  const { setPageMenu } = treeUi;
  const { setMobile } = frames;
  const limit = shownLimit(section.limit, sectionDefaultLimit("recents"));
  const [ids, setIds] = useState<string[] | null>(null);
  const workspaceId = boot.workspace.id;
  // The page whose data has loaded: its visit is recorded by then.
  const loadedPage = data?.page.id ?? null;
  const [pageSeen, setPageSeen] = useState(loadedPage);
  const [opened, setOpened] = useState(0);
  if (pageSeen !== loadedPage) {
    setPageSeen(loadedPage);
    setOpened((n) => n + 1);
  }
  const live = useSectionReload(LIVE_EVENTS);
  const load = useCallback(
    async (signal: AbortSignal) => {
      const q = new URLSearchParams({ workspace: workspaceId, name: "recents", limit: String(SIDEBAR_LAYOUT_MAX.limit) });
      const answer = await api<{ items: { id: string }[] }>(`/api/navigation/section?${q}`, undefined, {}, signal);
      return answer.items.map((item) => item.id);
    },
    [workspaceId],
  );
  useAbortableTask(load, { reload: live + opened, onSuccess: setIds, onError: reportError });
  const byId = new Map(view.activePages.map((p) => [p.id, p]));
  const pages = (ids ?? []).flatMap((id) => {
    const page = byId.get(id);
    return page ? [page] : [];
  });
  return (
    <SectionFrame
      label={label}
      kind="recents"
      onOpen={() => {
        setMobile(false);
        location.hash = browseHash({ tab: "recents" });
      }}
    >
      {ids && !pages.length && <SectionEmpty>{t("Keine zuletzt geöffneten Seiten", "No recent pages")}</SectionEmpty>}
      <SidebarSectionPreview
        items={pages}
        limit={limit}
        // The open page is the newest; listed past the limit all the same.
        keep={(p) => screen === "page" && pageId === p.id}
        itemKey={(p) => p.id}
        onViewAll={() => {
          setMobile(false);
          location.hash = browseHash({ tab: "recents" });
        }}
        renderItem={(p) => (
        <button
          type="button"
          className={`favorite-nav flex justify-start ${pageId === p.id && screen === "page" ? "selected" : ""}`}
          data-prefetch-page={p.id}
          data-open-place=""
          data-recent-page={p.id}
          onClick={(e) => {
            if (tabs.on && tabs.openPlace(`page=${p.id}`, openModeOf(e))) return;
            runWorkspaceAction(openPage(p.id));
          }}
          onAuxClick={(e) => {
            if (e.button !== 1 || !tabs.on) return;
            e.preventDefault();
            tabs.openPlace(`page=${p.id}`, openModeOf(e));
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setPageMenu({ page: p, x: e.clientX, y: e.clientY });
          }}
          {...pressMenu(p)}
        >
          <PageIcon name={shownPageIcon(p.icon, p.kind)} size={SIDEBAR_LIST_ICON} />
          <span>{p.title || t("Ohne Titel", "Untitled")}</span>
          {p.locked === 1 && <Lock className="favorite-mark" size={12} role="img" aria-label={t("Schreibgeschützt", "Read-only")} />}
          {!!p.protected_at && (
            <span className="favorite-mark tree-protected inline-flex" title={t("Mit Passwort geschützt", "Protected with password")}>
              <Key size={12} weight="fill" aria-hidden />
              <span className="sr-only">{t("Mit Passwort geschützt", "Protected with password")}</span>
            </span>
          )}
        </button>
        )}
      />
    </SectionFrame>
  );
}
