"use client";
// "Kalender-Sync" of a database: which of the person's Google, Microsoft
// 365 or CalDAV calendars a view with a date property is synced with
// (modules/calendar/calendar-sync.ts). Personal: everyone maps their own calendar.
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { calendarError } from "./calendar-error";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useCallback, useRef, useState } from "react";
import { CalendarCheck } from "@phosphor-icons/react";
import { providerName, type CalendarInfo, type CalendarSyncStatus, initialSyncView, mappingState, sameCalendar, syncDialogState, type CalendarSyncMapping } from "@/modules/calendar/calendar-sync-view";
import type { Field, View } from "@/modules/shared/types";
import { MappingStatus, syncedAt } from "./calendar-mapping-status";
import { ConfirmButton } from "@/modules/ui/ui/confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, api } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { CALENDAR_CHANGED_EVENT, connectCalendar } from "./calendar-wizard-event";


// Whether a database offers it: editable, with a date property.
export const calendarSyncAvailable = (fields: Field[], editable: boolean) => editable && fields.some((f) => f.type === "date");
export { CalendarCheck as CalendarSyncIcon };
// Opened from the database's "⋯" menu (#605, modules/screens/ui/database-tools.tsx).
export function CalendarSyncModal({ pageId, fields, views, open, onClose }: { pageId: string; fields: Field[]; views: View[]; open: boolean; onClose: () => void }) {
  const t = useT();
  return (
    <Modal sheet open={open} onClose={onClose} title={t("Kalender-Sync", "Calendar sync")}>
      {open && <CalendarSyncDialog key={pageId} pageId={pageId} fields={fields} views={views} />}
    </Modal>
  );
}

function CalendarSyncDialog({ pageId, fields, views }: { pageId: string; fields: Field[]; views: View[] }) {
  const t = useT();
  const [status, setStatus] = useState<CalendarSyncStatus | null>(null);
  const [viewId, setViewId] = useState("");
  const [connectionId, setConnectionId] = useState("");
  const [calendars, setCalendars] = useState<CalendarInfo[] | null>(null);
  const [calendarId, setCalendarId] = useState("");
  const [acting, setActing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const busy = acting || refreshing;
  const [message, setMessage] = useState("");
  // The calendar a synced view uses, picked once its account's calendars are in.
  const wanted = useRef("");
  const started = useRef(false);
  // All the person's syncs, not only this database's: the chosen calendar may
  // be synced with a view elsewhere (#964).
  const [reload, setReload] = useState(0);
  const load = () => setReload((n) => n + 1);
  const readStatus = useCallback(async (signal: AbortSignal) => {
    const all = await api<CalendarSyncStatus>("/api/calendar-sync/status", undefined, {}, signal);
    // Without the accounts connected for booking pages only (#1666).
    const result = { ...all, connections: all.connections.filter((c) => c.sync !== false) };
    return { result, first: initialSyncView(result, pageId, fields, views) };
  }, [pageId, fields, views]);
  useAbortableTask(readStatus, {
    reload,
    onSuccess: ({ result, first }) => {
      setRefreshing(false);
      setStatus(result);
      // The first time: start with a synced view and its calendar.
      if (started.current && result.connections.some((c) => c.id === connectionId)) return;
      started.current = true;
      const synced = result.mappings.find((m) => m.pageId === pageId && m.viewId === first);
      wanted.current = synced?.calendarId || "";
      setViewId(first);
      setConnectionId(synced?.connectionId || result.connections[0]?.id || "");
    },
    onError: (e) => {
      setRefreshing(false);
      setMessage(calendarError(e));
    },
  });
  // Back from "Kalender verbinden" (modules/calendar/ui/calendar-wizard.tsx).
  useWindowListener(CALENDAR_CHANGED_EVENT, load);
  const readCalendars = useCallback(async (signal: AbortSignal) => {
    if (connectionId) return api<{ calendars: CalendarInfo[] }>(`/api/calendar-sync/calendars?connection=${connectionId}`, undefined, {}, signal);
  }, [connectionId]);
  useAbortableTask(readCalendars, {
    onStart: () => {
      setCalendars(null);
      setCalendarId("");
    },
    onSuccess: (r) => {
      if (!r) return;
      setCalendars(r.calendars);
      const pick = r.calendars.find((c) => wanted.current && sameCalendar(c.id, wanted.current));
      wanted.current = "";
      setCalendarId(pick?.id || r.calendars.find((c) => c.primary)?.id || r.calendars[0]?.id || "");
    },
    onError: (e) => {
      setCalendars([]);
      setMessage(calendarError(e));
    },
  });
  const run = async <Result,>(fn: () => Promise<Result>, done: string) => {
    setActing(true);
    setMessage("");
    let ok = false;
    try {
      await fn();
      setMessage(done);
      ok = true;
    } catch (e) {
      setMessage(calendarError(e instanceof Error ? e : undefined));
    }
    // Also after a failed run: its error is part of the status now.
    setActing(false);
    setRefreshing(true);
    load();
    return ok;
  };
  if (!status) return <p className="muted">{message || t("Lädt …", "Loading …")}</p>;
  const { dated, here, mapping, taken } = syncDialogState({ status, pageId, fields, views, viewId, connectionId, calendarId });
  const viewName = (id: string) => views.find((v) => v.id === id)?.name || id;
  // Picking a view shows the calendar it is synced with.
  const chooseView = (id: string) => {
    setViewId(id);
    const synced = here.find((m) => m.viewId === id && !m.viewMissing);
    if (!synced) return;
    if (synced.connectionId === connectionId) {
      const pick = calendars?.find((c) => sameCalendar(c.id, synced.calendarId));
      if (pick) setCalendarId(pick.id);
      else if (!calendars) wanted.current = synced.calendarId;
    } else {
      wanted.current = synced.calendarId;
      setConnectionId(synced.connectionId);
    }
  };
  const connect = (move: boolean) =>
    run(
      async () => {
        const saved = await api<{ id: string }>("/api/command", {
          action: "calendarSync.map",
          connectionId,
          pageId,
          viewId,
          calendarId,
          calendarName: calendars?.find((c) => c.id === calendarId)?.name || "",
          ...(move && { move: true }),
        });
        await api("/api/calendar-sync/run", { id: saved.id });
      },
      t("Verbunden und synchronisiert.", "Connected and synced."),
    );
  const syncNow = (m: CalendarSyncMapping) => run(() => api("/api/calendar-sync/run", { id: m.id }), "");
  const stop = (m: CalendarSyncMapping) => run(() => api("/api/command", { action: "calendarSync.unmap", id: m.id }), t("Synchronisierung beendet.", "Sync ended."));
  const quoted = (name: string) => t(`„${name}“`, `“${name}”`);
  // Where a calendar is synced: a view here, a view that is gone, or a view of another database.
  const where = (m: CalendarSyncMapping) => {
    const named = m.viewMissing
      ? t("einer gelöschten Ansicht", "a deleted view")
      : t(`der Ansicht ${quoted(m.viewName || viewName(m.viewId))}`, `the view ${quoted(m.viewName || viewName(m.viewId))}`);
    if (m.pageId === pageId) return named;
    const database = t(`${named} der Datenbank ${quoted(m.pageTitle)}`, `${named} of the database ${quoted(m.pageTitle)}`);
    return m.pageDeleted ? `${database} (${t("im Papierkorb", "in the trash")})` : database;
  };
  // A sync whose view is gone continues with the view picked below, with its calendar.
  const connectExisting = (m: CalendarSyncMapping) =>
    run(
      async () => {
        const saved = await api<{ id: string }>("/api/command", {
          action: "calendarSync.map",
          connectionId: m.connectionId,
          pageId,
          viewId,
          calendarId: m.calendarId,
          calendarName: m.calendarName,
          move: true,
        });
        await api("/api/calendar-sync/run", { id: saved.id });
      },
      t("Verbunden und synchronisiert.", "Connected and synced."),
    );
  return (
    <div className="display-grid gap-3.5">
      <p className="muted">
        {t(
          "Termine dieser Ansicht erscheinen in deinem Kalender, und was du dort erstellst, verschiebst, umbenennst oder löschst, landet hier – alle zehn Minuten. Die Beschreibung des Termins zeigt das Dokument des Eintrags als Text; änderst du sie im Kalender, bleibt das Dokument, wie es ist. Ändern beide Seiten denselben Termin, gewinnt die spätere Änderung. Nur Einträge, die du bearbeiten darfst, werden synchronisiert.",
          "Records of this view appear in your calendar, and what you add, move, rename or delete there lands here – every ten minutes. The event description shows the record's document as text; changing it in the calendar leaves the document as it is. When both sides change the same event, the later change wins. Only records you may edit are synced.",
        )}
      </p>
      {/* Every sync of this database with its controls, whichever view is picked below (#964). */}
      {here.map((m) => (
        <div key={m.id} className="calendar-sync-current display-grid gap-1.5 rounded-[0.5rem] border border-border px-3 py-2.5" data-mapping={m.id}>
          <p className="small m-0">
            <strong>{m.viewMissing ? t("Gelöschte Ansicht", "Deleted view") : m.viewName || viewName(m.viewId)}</strong> → {m.calendarName || m.calendarId} · {m.events}{" "}
            {t("Termine", "events")} · {t("zuletzt", "last")} {syncedAt(m.lastSyncAt)}
          </p>
          <MappingStatus mapping={m} />
          <div className="calendar-subscribe-actions flex flex-wrap gap-fixed-8">
            {m.viewMissing && viewId && (
              <button className="button" disabled={busy} onClick={() => connectExisting(m)}>
                {t(`Weiter mit der Ansicht ${quoted(viewName(viewId))}`, `Continue with the view ${quoted(viewName(viewId))}`)}
              </button>
            )}
            {mappingState(m) !== "paused" && (
              <ConfirmButton className="button" disabled={busy} done={t("Synchronisiert", "Synced")} onClick={() => syncNow(m)}>
                {t("Jetzt synchronisieren", "Sync now")}
              </ConfirmButton>
            )}
            <button className="button" disabled={busy} onClick={() => stop(m)}>
              {t("Synchronisierung beenden", "Stop syncing")}
            </button>
          </div>
        </div>
      ))}
      {!status.connections.length ? (
        <>
          <p className="muted">
            {t(
              "Verbinde zuerst dein Google-, Microsoft- oder CalDAV-Konto (Nextcloud, iCloud, Fastmail …) – Schritt für Schritt, gleich mit dieser Ansicht.",
              "First connect your Google, Microsoft or CalDAV account (Nextcloud, iCloud, Fastmail …) – step by step, right away with this view.",
            )}
          </p>
          <button type="button" className="button primary" aria-haspopup="dialog" onClick={() => connectCalendar({ pageId, ...(!!viewId && { viewId }) })}>
            {t("Kalender verbinden", "Connect a calendar")}
          </button>
        </>
      ) : (
        <>
          <label className="display-grid gap-1.5 text-[0.8125rem] font-semibold">
            {t("Ansicht", "View")}
            <Select value={viewId} onChange={(e) => chooseView(e.target.value)} aria-label={t("Ansicht", "View")}>
              {dated.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </Select>
          </label>
          <label className="display-grid gap-1.5 text-[0.8125rem] font-semibold">
            {t("Konto", "Account")}
            <Select value={connectionId} onChange={(e) => { wanted.current = ""; setConnectionId(e.target.value); }} aria-label={t("Konto", "Account")}>
              {status.connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {`${providerName(c.provider)}${c.account ? ` · ${c.account}` : ""}`}
                </option>
              ))}
            </Select>
          </label>
          <label className="display-grid gap-1.5 text-[0.8125rem] font-semibold">
            {t("Kalender", "Calendar")}
            <Select value={calendarId} disabled={!calendars?.length} onChange={(e) => setCalendarId(e.target.value)} aria-label={t("Kalender", "Calendar")}>
              {(calendars || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </label>
          {taken ? (
            // Not a dead end (#964): say where the calendar is synced and offer to move it here.
            <div className="calendar-sync-current display-grid gap-1.5 rounded-[0.5rem] border border-border px-3 py-2.5" role="note">
              <p className="small m-0">
                {t(`Dieser Kalender wird schon mit ${where(taken)} synchronisiert.`, `This calendar is already synced with ${where(taken)}.`)}
              </p>
              <MappingStatus mapping={taken} />
              <div className="calendar-subscribe-actions flex flex-wrap gap-fixed-8">
                <button className="button primary" disabled={busy || !viewId} onClick={() => connect(true)}>
                  {t(`Hierher verschieben: ${quoted(viewName(viewId))}`, `Move here: ${quoted(viewName(viewId))}`)}
                </button>
                {taken.pageId !== pageId && (
                  <button className="button" disabled={busy} onClick={() => stop(taken)}>
                    {t("Dort beenden", "Stop it there")}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="calendar-subscribe-actions flex flex-wrap gap-fixed-8">
              <button className="button primary" disabled={busy || !viewId || !calendarId} onClick={() => connect(false)}>
                {mapping ? t("Speichern und synchronisieren", "Save and sync") : t("Verbinden", "Connect")}
              </button>
            </div>
          )}
        </>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
