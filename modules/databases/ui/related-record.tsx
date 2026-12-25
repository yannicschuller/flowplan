"use client";
// A record of another database opened from a relation cell (#192): it shows
// in that database's own record dialog on top of the current view, loaded
// and saved exactly as there (GET /api/pages/<id> with the viewer's
// permissions, changes through /api/command), so closing it returns to the
// view it was opened from. "In Datenbank öffnen" (or a Ctrl/⌘-click on the
// relation) goes to the record in its database instead. The overlay is an
// entry of the tab's history with the same address (modules/ui/related-record.ts):
// Back closes it, closing it goes back to the entry before.
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { reportBackgroundError, reportDatabaseError, useLatestRequest } from "./database-action";
import dynamic from "@/modules/ui/ui/lazy-view";
import { useCallback, useRef, useState } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, ApiError, Modal } from "@/modules/ui/ui/ui";
import { useMedia } from "@/modules/ui/ui/use-media";
import { PHONE_MEDIA } from "@/modules/ui/phone-media";
import { ViewSkeleton } from "@/modules/ui/ui/skeleton";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { loadHost, type Hosts } from "@/modules/ui/host-slots";
import type { DatabaseData } from "@/modules/database-model/database-data";
import { leaveTo } from "@/modules/settings-kit/history-nav";
import { pageLocationHash } from "@/modules/ui/page-location";
import { onRelatedEntry, plainClick, pushRelatedEntry } from "@/modules/ui/related-record";
import type { AiStatus } from "@/modules/shared/features";
import type { Page, Role, MemberProfile } from "@/modules/shared/types";

const DatabaseView = dynamic(() => loadView(() => loadHost("databaseView")), { ssr: false });
const JournalLockScreen = dynamic(() => import("@/modules/page-locks/ui/journal-lock-screen").then((m) => m.JournalLockScreen), { ssr: false });
const ProtectedLockScreen = dynamic(() => import("@/modules/page-locks/ui/protected-lock"), { ssr: false });

export type RelatedTarget = { pageId: string; rowId: string };
type Open = RelatedTarget & { token: string };

// The overlay's state for one view: open(), close() (Back, the dialog's
// close button, Escape, dragging the sheet down) and openInDatabase().
export function useRelatedRecord() {
  const [target, setTarget] = useState<Open | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const currentRef = useLiveRef(target);
  useSubscription(() => {
    // Back (or forward) away from the overlay's entry closes it; a link
    // inside the record (backlinks, mentions) leads elsewhere and closes it.
    const pop = () => {
      if (target && !onRelatedEntry(history, target.token)) setTarget(null);
    };
    const leave = () => setTarget(null);
    const events = target ? window : null;
    events?.addEventListener("popstate", pop);
    events?.addEventListener("hashchange", leave);
    return () => {
      events?.removeEventListener("popstate", pop);
      events?.removeEventListener("hashchange", leave);
    };
  }, [target]);
  const open = useCallback((next: RelatedTarget, from?: HTMLElement | null) => {
    opener.current = from || null;
    const token = Math.random().toString(36).slice(2);
    // Another record from inside the overlay takes its entry.
    const previous = currentRef.current;
    pushRelatedEntry(history, token, !!previous && onRelatedEntry(history, previous.token));
    setTarget({ ...next, token });
  }, [currentRef]);
  const close = useCallback(() => {
    const open = currentRef.current;
    if (!open) return;
    setTarget(null);
    if (onRelatedEntry(history, open.token)) history.back();
    const back = opener.current;
    requestAnimationFrame(() => {
      if (back?.isConnected) back.focus();
    });
  }, [currentRef]);
  // full: as a page of its own ("Als Seite öffnen", #231).
  const openInDatabase = useCallback((full?: boolean) => {
    const open = currentRef.current;
    if (!open) return;
    setTarget(null);
    // In place of the overlay's entry: Back from the database returns to
    // the view the record was opened from.
    leaveTo(pageLocationHash({ pageId: open.pageId, rowId: open.rowId, full: full === true }), onRelatedEntry(history, open.token) ? "replace" : "push");
  }, [currentRef]);
  return { target, open, close, openInDatabase };
}

type DatabaseViewProps = Parameters<Hosts["databaseView"]["default"]>[0];
type RecordData = DatabaseData & {
  page: Page;
  role: Role;
  locked?: { journalId: string; canReset?: boolean; passkey?: boolean; appUnlock?: import("@/modules/auth/ui/app-unlock").AppUnlockInfo; protected?: import("@/modules/page-locks/ui/protected-lock").ProtectedLockInfo };
};

export function RelatedRecord(props: Parameters<typeof RelatedRecordBody>[0]) {
  return <RelatedRecordBody key={JSON.stringify([props.userId, props.target.pageId])} {...props} />;
}

function RelatedRecordBody({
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
}: {
  target: RelatedTarget;
  onClose: () => void;
  onOpenInDatabase: (full?: boolean) => void;
  // The view behind it shows titles, icons and rollups of this record.
  onChanged: DatabaseViewProps["onRefresh"];
  onError: (message: string) => void;
  userId: string;
  members: MemberProfile[];
  pages: Page[];
  ai?: AiStatus;
  favoriteRows?: { pageId: string; rowId: string; title: string }[];
}) {
  const t = useT();
  const phone = useMedia(PHONE_MEDIA);
  const [data, setData] = useState<RecordData | null>(null),
    [failed, setFailed] = useState(false);
  const pageId = target.pageId;
  const start = useLatestRequest(pageId);
  const reload = useCallback(async () => {
    const current = start();
    try {
      const next = await api<RecordData>(`/api/pages/${pageId}`);
      if (!current()) return;
      setData(next);
      setFailed(false);
    } catch (error) {
      if (!current()) return;
      if (error instanceof ApiError && [401, 403, 404, 423].includes(error.status)) setData(null);
      setFailed(true);
      throw error;
    }
  }, [pageId, start]);
  useAbortableTask(reload, { onError: reportDatabaseError });
  // Changes made elsewhere meanwhile, as in the split view.
  useSubscription(() => {
    let refreshing = false;
    const timer = data?.database ? setInterval(() => {
      if (refreshing || !navigator.onLine || document.visibilityState !== "visible") return;
      refreshing = true;
      reload().finally(() => { refreshing = false; }).catch(reportBackgroundError);
    }, 10000) : undefined;
    return () => clearInterval(timer);
  }, [data?.database, reload]);
  const parent = useRef({ rowId: target.rowId, onChanged });
  useLayoutSync(() => {
    if (parent.current.rowId === target.rowId) parent.current.onChanged = onChanged;
    else parent.current = { rowId: target.rowId, onChanged };
  }, [target.rowId, onChanged]);
  const mutate: DatabaseViewProps["mutate"] = async (body) => {
    const origin = parent.current;
    const result = await api("/api/command", body);
    await reload().catch(reportBackgroundError);
    origin.onChanged().catch(reportBackgroundError);
    return result;
  };
  const usable = !!data?.database && !data.locked && data.rows.some((r) => r.id === target.rowId);
  if (data && usable)
    return (
      <DatabaseView
        key={`${data.page.id}-${target.rowId}`}
        record={{ id: target.rowId, onClose, onOpenInDatabase }}
        page={data.page}
        data={data}
        userId={userId}
        members={members}
        pages={pages}
        // As in the database itself (modules/app-shell/ui/workspace-app.tsx);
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
    <Modal open onClose={onClose} title={t("Eintrag", "Record||database noun")} wide sheet={!phone} className={`record-dialog related-record-pending${phone ? " modal-full record-dialog-phone" : ""}`}>
      {!data && !failed ? (
        <ViewSkeleton />
      ) : data?.locked?.protected ? (
        // A database behind its space's protection (#950).
        <ProtectedLockScreen info={data.locked.protected} onUnlocked={reload} />
      ) : data?.locked ? (
        <JournalLockScreen journalId={data.locked.journalId} canReset={!!data.locked.canReset} passkey={!!data.locked.passkey} appUnlock={data.locked.appUnlock} onUnlocked={reload} />
      ) : (
        <p className="muted">
          {data?.database || failed
            ? t("Dieser Eintrag ist nicht verfügbar.", "This record is not available.")
            : t("Dieser Eintrag lässt sich nur in seiner Datenbank öffnen.", "This record can only be opened in its database.")}
        </p>
      )}
      {(failed || (data && !data.locked)) && (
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
