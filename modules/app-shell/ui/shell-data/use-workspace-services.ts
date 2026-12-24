import { tr } from "@/modules/i18n/locale-tag";
import { STUDY_PENDING, studyPendingFlag } from "@/modules/study/study-pending-flag";
import { joinRefusalText } from "@/modules/workspaces/ui/join-refusal";
import { useCallback, useEffectEvent } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { showToast } from "@/modules/ui/ui/toast";
import { appCache, bootKey, DOCUMENT_PERSIST_BYTES, pageCachePolicy, pageKey, type PolicyData } from "@/modules/shared/swr-cache";
import { workspaceCookie } from "@/modules/workspaces/last-workspace";
import { configurePrefetch, installPrefetch } from "../prefetch";
import { endedSession, heldBySession, setErrorToaster, deviceOffline } from "@/modules/ui/ui/ui";
import { loadEditor, loadDatabaseView, loadFolderView, loadWhiteboard } from "../lazy-views";
import { backgroundFailure, preloadFailed } from "../background-tasks";
import type { PageDataState } from "./use-page-data";
import type { ShellEnvironment } from "../use-shell-environment";
import type { WorkspaceAppProps } from "../workspace-app-props";
export function useWorkspaceServices({ core, env, props }: { core: PageDataState; env: ShellEnvironment; props: WorkspaceAppProps }) {
  "use no memo";
  const { boot, bootRef, bootState, currentId, dataState, notify } = core;
  const { t } = env;
  const { inviteResult, joinResult } = props;
  // Every failure goes through showError()/reportError() in modules/ui/ui/ui.tsx:
  // friendly copy per kind, inline in an open dialog, otherwise this toast.
  useSubscription(
    () =>
      setErrorToaster((view) => {
        const retry = view.retry;
        showToast({
          text: view.title,
          detail: view.detail,
          tone: "error",
          // Errors stay a little longer; one with a retry until it is used.
          duration: retry ? 12000 : 8000,
          ...(!!retry && { action: { label: tr("Erneut versuchen", "Retry"), run: retry } }),
        });
      }),
    [],
  );
  // Flashcard ratings made offline (modules/study/ui/sync.ts): sent once
  // the connection is back. The sending is loaded only while some wait on
  // this device and the device is online (modules/study/study-pending-flag.ts).
  useSubscription(() => {
    const userId = boot.user.id;
    const run = () => {
      if (!studyPendingFlag() || deviceOffline()) return;
      import("@/modules/study/ui/sync").then((m) => m.syncStudyReviews(userId)).catch(backgroundFailure("study sync"));
    };
    run();
    window.addEventListener(STUDY_PENDING, run);
    window.addEventListener("online", run);
    const timer = setInterval(run, 30_000);
    return () => {
      window.removeEventListener(STUDY_PENDING, run);
      window.removeEventListener("online", run);
      clearInterval(timer);
    };
  }, [boot.user.id]);
  // How a page may be kept: never for journals (a PIN may guard them), only
  // in memory for end-to-end encrypted spaces (modules/shared/swr-cache.ts).
  const cachePolicy = useCallback(
    (value: PolicyData) =>
      pageCachePolicy(
        value,
        bootRef.current.pages,
        bootRef.current.spaces.filter((s) => s.encrypted).map((s) => s.id),
      ),
    [bootRef],
  );
  // Every state of the open page the server sent (opening, the reload after
  // a change, live refreshes) is the kept copy for the next visit.
  useLayoutSync(() => {
    if (!dataState || dataState.page.id !== currentId.current) return;
    const cache = appCache();
    cache.set(pageKey(dataState.page.id), dataState, {
      version: dataState.page.updated_at,
      policy: cachePolicy(dataState),
      ...(dataState.page.kind === "document" && { maxBytes: DOCUMENT_PERSIST_BYTES }),
    });
    // Records that are gone leave the cache too.
    if (dataState.page.kind === "database") {
      const rows = new Set(dataState.rows?.map((r) => r.id));
      cache.invalidate((key) => key.startsWith(`row:${dataState.page.id}:`) && !rows.has(key.split(":")[2]));
    }
  }, [dataState, cachePolicy, currentId]);
  // Pages that are gone (trash, permissions) leave the cache; the current
  // workspace's bootstrap is kept for switching back to it.
  useLayoutSync(() => {
    if (bootRef.current.workspace.id !== bootState.workspace.id) return;
    const cache = appCache();
    const live = new Set(bootState.pages.filter((p) => !p.deleted_at).map((p) => p.id));
    cache.invalidate((key) => {
      const [kind, id] = key.split(":");
      return (kind === "page" || kind === "row") && !live.has(id);
    });
    cache.set(bootKey(bootState.workspace.id), bootState, { policy: "memory" });
  }, [bootState, bootRef]);
  // A reload, a new tab or the next visit opens this workspace again (#188,
  // modules/workspaces/last-workspace.ts).
  useLayoutSync(() => {
    const cookie = workspaceCookie(bootState.workspace.id);
    if (cookie) document.cookie = cookie;
  }, [bootState.workspace.id]);
  // Loading ahead on hover, touch and focus (modules/app-shell/ui/prefetch.ts).
  useSubscription(() => {
    configurePrefetch({
      policy: cachePolicy,
      page: (id) => {
        const page = bootRef.current.pages.find((p) => p.id === id && !p.deleted_at);
        return page ? { version: page.updated_at, kind: page.kind } : null;
      },
      // The code of the view loads ahead too (the chunks lazyView loads).
      preload: (kind) => {
        const load =
          kind === "whiteboard"
            ? loadWhiteboard
            : kind === "dashboard"
              ? () => import("@/modules/home/ui/dashboard-view")
              : kind === "workflow"
                ? () => import("@/modules/workflows/ui/workflow-view")
                : kind === "document"
                  ? loadEditor
                  : kind === "database"
                    ? loadDatabaseView
                    : kind === "folder"
                      ? loadFolderView
                      : null;
        load?.().catch(preloadFailed);
      },
    });
    const stop = installPrefetch();
    return () => {
      stop();
      configurePrefetch(null);
    };
  }, [cachePolicy, bootRef]);
  // Requests that do not go through api() (uploads, exports …) notice an
  // ended session too.
  useSubscription(() => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const url = input instanceof URL ? input.href : input instanceof Request ? input.url : input;
      // Signed out: answered here, without knocking at the server again.
      if (heldBySession(url)) return new Response(JSON.stringify({ error: "Bitte melde dich an." }), { status: 401, headers: { "Content-Type": "application/json" } });
      const response = await original(input, init);
      endedSession(url, response.status);
      return response;
    };
    return () => {
      window.fetch = original;
    };
  }, []);
  // An invitation link: say what happened and drop it from the address.
  const announceInvite = useEffectEvent(() => {
    if (!inviteResult) return false;
    notify(
      inviteResult === "accepted"
        ? t(`Einladung angenommen – willkommen in „${boot.workspace.name}“.`, `Invitation accepted – welcome to “${boot.workspace.name}”.`)
        : t("Dieser Einladungslink ist ungültig oder wurde schon verwendet.", "This invitation link is invalid or was already used."),
    );
    return true;
  });
  useLayoutSync(() => {
    if (!announceInvite()) return;
    const url = new URL(location.href);
    url.searchParams.delete("invite");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, []);
  const announceJoin = useEffectEvent(() => {
    if (!joinResult) return false;
    notify(
      joinResult === "joined" || joinResult === "member"
        ? t(`Willkommen in „${boot.workspace.name}“.`, `Welcome to “${boot.workspace.name}”.`)
        : joinRefusalText(joinResult, t),
    );
    return true;
  });
  useLayoutSync(() => {
    if (!announceJoin()) return;
    const url = new URL(location.href);
    url.searchParams.delete("join");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, []);
  return { cachePolicy };
}
export type WorkspaceServices = ReturnType<typeof useWorkspaceServices>;
