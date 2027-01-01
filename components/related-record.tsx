"use client";
// A record of another database opened from a relation cell (#192): it shows
// in that database's own record dialog on top of the current view, loaded
// and saved exactly as there (GET /api/pages/<id> with the viewer's
// permissions, changes through /api/command), so closing it returns to the
// view it was opened from. "In Datenbank öffnen" (or a Ctrl/⌘-click on the
// relation) goes to the record in its database instead. The overlay is an
// entry of the tab's history with the same address (lib/related-record.ts):
// Back closes it, closing it goes back to the entry before.
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "./i18n";
import { api, Modal } from "./ui";
import { useMedia } from "./use-media";
import { PHONE_MEDIA } from "@/lib/phone-media";
import { LoadState } from "./load-state";
import { ViewSkeleton } from "./skeleton";
import { loadView } from "./load-view";
import type { DatabaseData } from "./database-view";
import { pageLocationHash } from "@/lib/page-location";
import { plainClick } from "@/lib/related-record";
import type { RelatedTarget } from "./use-related-record";
import type { AiStatus } from "@/lib/ai/features";
import type { Page, Role, User } from "@/lib/types";

// The code of the record's dialog, loaded beside the record. Not with
// dynamic(): that showed nothing between the waiting dialog and the record's,
// and an Escape in that moment was lost – the record opened all the same.
type View = typeof import("./database-view").default;
let loadedView: View | null = null;
function useDatabaseView() {
  const [view, setView] = useState<View | null>(() => loadedView);
  useEffect(() => {
    if (view) return;
    let here = true;
    void loadView(() => import("./database-view")).then((m) => {
      loadedView = m.default;
      if (here) setView(() => m.default);
    });
    return () => {
      here = false;
    };
  }, [view]);
  return view;
}
const JournalLockScreen = dynamic(() => loadView(() => import("./journal-parts").then((m) => m.JournalLockScreen)), { ssr: false });
const ProtectedLockScreen = dynamic(() => loadView(() => import("./protected-lock")), { ssr: false });

export type RecordData = DatabaseData & {
  page: Page;
  role: Role;
  locked?: { journalId: string; title?: string; icon?: string; digits?: number | null; canReset?: boolean; passkey?: boolean; appUnlock?: import("./app-unlock").AppUnlockInfo; protected?: import("./protected-lock").ProtectedLockInfo };
};

export function RelatedRecord({
  target,
  onClose,
  onOpenInDatabase,
  onChanged,
  onError,
  userId,
  members,
  pages,
  ai,
  favoriteRows,
  stay,
}: {
  target: RelatedTarget;
  // Whether the record shows here once its database is loaded; otherwise it
  // opens in its database (components/record-over-host.tsx).
  stay?: (data: RecordData) => boolean;
  onClose: () => void;
  onOpenInDatabase: (full?: boolean) => void;
  // The view behind it shows titles, icons and rollups of this record.
  onChanged: () => Promise<unknown>;
  onError: (message: string) => void;
  userId: string;
  members: User[];
  pages: Page[];
  ai?: AiStatus;
  favoriteRows?: { pageId: string; rowId: string; title: string }[];
}) {
  const t = useT();
  const phone = useMedia(PHONE_MEDIA);
  const DatabaseView = useDatabaseView();
  const [data, setData] = useState<RecordData | null>(null),
    [failed, setFailed] = useState<unknown>(null);
  const pageId = target.pageId;
  const first = useRef({ stay, leave: onOpenInDatabase, done: false });
  const reload = useCallback(async () => {
    try {
      const next = await api<RecordData>(`/api/pages/${pageId}`);
      const { stay, leave, done } = first.current;
      first.current.done = true;
      if (!done && stay && !stay(next)) return leave();
      setData(next);
      setFailed(null);
    } catch (error) {
      setFailed(error);
      throw error;
    }
  }, [pageId]);
  const load = useCallback(() => {
    setData(null);
    setFailed(null);
    // The dialog says it (LoadFailed).
    reload().catch(() => {});
  }, [reload]);
  useEffect(load, [load]);
  // Changes made elsewhere meanwhile, as in the split view.
  useEffect(() => {
    if (!data?.database) return;
    const timer = setInterval(() => {
      if (navigator.onLine && document.visibilityState === "visible") void reload().catch(() => {});
    }, 10000);
    return () => clearInterval(timer);
  }, [data?.database, reload]);
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const mutate = useCallback(
    async (body: Record<string, unknown>) => {
      const result = await api("/api/command", body);
      await reload();
      void changed.current().catch(() => {});
      return result;
    },
    [reload],
  );
  const usable = !!data?.database && !data.locked && data.rows.some((r) => r.id === target.rowId);
  if (data && usable && DatabaseView)
    return (
      <DatabaseView
        key={`${data.page.id}-${target.rowId}`}
        record={{ id: target.rowId, onClose, onOpenInDatabase }}
        page={data.page}
        data={data}
        userId={userId}
        members={members}
        pages={pages}
        // As in the database itself (components/workspace-app.tsx);
        // record permissions and read-only properties apply inside.
        editable={["editor", "owner"].includes(data.role) && !data.page.locked}
        ai={ai}
        favoriteRows={favoriteRows}
        mutate={mutate}
        onRefresh={reload}
        onError={onError}
      />
    );
  const href = pageLocationHash(target);
  return (
    <Modal open onClose={onClose} title={t("Eintrag", "Record")} wide sheet={!phone} className={`record-dialog related-record-pending${phone ? " modal-full record-dialog-phone" : ""}`}>
      {!data || usable ? (
        <LoadState error={failed} onRetry={load}>
          <ViewSkeleton />
        </LoadState>
      ) : data?.locked?.protected ? (
        // A database behind its space's protection (#950).
        <ProtectedLockScreen info={data.locked.protected} onUnlocked={reload} />
      ) : data?.locked ? (
        <JournalLockScreen journalId={data.locked.journalId} title={data.locked.title} icon={data.locked.icon} digits={data.locked.digits} canReset={!!data.locked.canReset} passkey={!!data.locked.passkey} appUnlock={data.locked.appUnlock} onUnlocked={reload} />
      ) : (
        <p className="muted">
          {data.database
            ? t("Dieser Eintrag ist nicht verfügbar.", "This record is not available.")
            : t("Dieser Eintrag lässt sich nur in seiner Datenbank öffnen.", "This record can only be opened in its database.")}
        </p>
      )}
      {(failed !== null || (data && !data.locked && !usable)) && (
        <p>
          <a
            className="button"
            href={href}
            onClick={(e) => {
              if (!plainClick(e)) return;
              e.preventDefault();
              onOpenInDatabase();
            }}
          >
            {t("In Datenbank öffnen", "Open in database")}
          </a>
        </p>
      )}
    </Modal>
  );
}
