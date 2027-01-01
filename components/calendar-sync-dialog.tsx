"use client";
// "Kalender-Sync" of a database: which of the person's Google, Microsoft
// 365 or CalDAV calendars a view with a date property is synced with
// (lib/calendar-sync.ts). Personal: everyone maps their own calendar.
import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarCheck } from "@phosphor-icons/react";
import { initialSyncView, mappingState, sameCalendar, syncDialogState, type CalendarSyncMapping } from "@/lib/calendar-sync-view";
import { serverMessage } from "@/lib/server-message";
import type { Field, View } from "@/lib/types";
import { ConfirmButton } from "./confirm-button";
import { MappingStatus, providerName, syncedAt, useSyncFollow, type CalendarSyncStatus, type SyncBefore } from "./calendar-sync-status";
import { useT } from "./i18n";
import { LoadFailed, LoadState } from "./load-state";
import { Modal, api } from "./ui";
import { confirmAsk } from "./confirm-dialog";
import { Select } from "./select";
import { CALENDAR_CHANGED_EVENT, connectCalendar } from "./calendar-wizard-event";

type ExternalCalendar = { id: string; name: string; primary: boolean };

// Whether a database offers it: editable, with a date property.
export const calendarSyncAvailable = (fields: Field[], editable: boolean) => editable && fields.some((f) => f.type === "date");
export { CalendarCheck as CalendarSyncIcon };
// Opened from the database's "⋯" menu (#605, components/database-tools.tsx).
export function CalendarSyncModal({ pageId, fields, views, open, onClose }: { pageId: string; fields: Field[]; views: View[]; open: boolean; onClose: () => void }) {
  const t = useT();
  return (
    <Modal sheet open={open} onClose={onClose} title={t("Kalender-Sync", "Calendar sync")}>
      {open && <CalendarSyncDialog pageId={pageId} fields={fields} views={views} />}
    </Modal>
  );
}

function CalendarSyncDialog({ pageId, fields, views }: { pageId: string; fields: Field[]; views: View[] }) {
  const t = useT();
  const [status, setStatus] = useState<CalendarSyncStatus | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [viewId, setViewId] = useState("");
  const [connectionId, setConnectionId] = useState("");
  const [calendars, setCalendars] = useState<ExternalCalendar[] | null>(null);
  const [calendarsFailed, setCalendarsFailed] = useState<unknown>(null);
  const [round, setRound] = useState(0);
  const [calendarId, setCalendarId] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  // The calendar a synced view uses, picked once its account's calendars are in.
  const wanted = useRef("");
  const started = useRef(false);
  // All the person's syncs, not only this database's: the chosen calendar may
  // be synced with a view elsewhere (#964).
  const load = useCallback(
    () =>
      api<CalendarSyncStatus>("/api/calendar-sync/status")
        .then((all) => {
          const s = { ...all, connections: all.connections.filter((c) => c.sync !== false) };
          setStatus(s);
          setFailed(null);
          // The first time: start with a synced view and its calendar.
          if (started.current) return s;
          started.current = true;
          const first = initialSyncView(s, pageId, fields, views);
          const synced = s.mappings.find((m) => m.pageId === pageId && m.viewId === first);
          if (synced) wanted.current = synced.calendarId;
          setViewId(first);
          setConnectionId(synced?.connectionId || s.connections[0]?.id || "");
          return s;
        })
        .catch((e) => {
          setFailed(e);
          if (started.current) setMessage((e as Error).message);
          return null;
        }),
    [pageId, fields, views],
  );
  useEffect(() => {
    void load();
    // Back from "Kalender verbinden" (components/calendar-wizard.tsx).
    const again = () => void load();
    window.addEventListener(CALENDAR_CHANGED_EVENT, again);
    return () => window.removeEventListener(CALENDAR_CHANGED_EVENT, again);
  }, [load]);
  useEffect(() => {
    if (!connectionId) return;
    let current = true;
    setCalendars(null);
    setCalendarsFailed(null);
    api<{ calendars: ExternalCalendar[] }>(`/api/calendar-sync/calendars?connection=${connectionId}`)
      .then((r) => {
        if (!current) return;
        setCalendars(r.calendars);
        const pick = r.calendars.find((c) => wanted.current && sameCalendar(c.id, wanted.current));
        wanted.current = "";
        setCalendarId((current) => pick?.id || (r.calendars.some((c) => c.id === current) ? current : r.calendars.find((c) => c.primary)?.id || r.calendars[0]?.id || ""));
      })
      .catch((e) => current && setCalendarsFailed(e));
    return () => {
      current = false;
    };
  }, [connectionId, round]);
  const follow = useSyncFollow(status, load);
  // Runs on the server, also when the dialog is closed: only its start keeps
  // the controls waiting.
  const sync = async (start: () => Promise<{ id: string }>, done: string) => {
    setBusy(true);
    setMessage("");
    try {
      const { id } = await start();
      const end = await follow(id, await api<SyncBefore>("/api/calendar-sync/run", { id }), () => setBusy(false));
      if (end?.end === "done") setMessage(done);
      if (end?.end === "failed" && end.error) setMessage(serverMessage(end.error));
      return end?.end === "done";
    } catch (e) {
      setMessage((e as Error).message);
      await load();
      setBusy(false);
      return false;
    }
  };
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setMessage("");
    try {
      await fn();
      setMessage(done);
      return true;
    } catch (e) {
      setMessage((e as Error).message);
      return false;
    } finally {
      // Also after a failed run: its error is part of the status now.
      await load();
      setBusy(false);
    }
  };
  if (!status)
    return (
      <LoadState
        error={failed}
        onRetry={() => {
          setFailed(null);
          void load();
        }}
        size="sm"
      >
        <p className="muted">{t("Lädt …", "Loading …")}</p>
      </LoadState>
    );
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
    } else {
      wanted.current = synced.calendarId;
      setConnectionId(synced.connectionId);
    }
  };
  const connect = (move: boolean) =>
    sync(
      () =>
        api<{ id: string }>("/api/command", {
          action: "calendarSync.map",
          connectionId,
          pageId,
          viewId,
          calendarId,
          calendarName: calendars?.find((c) => c.id === calendarId)?.name || "",
          ...(move ? { move: true } : {}),
        }),
      t("Verbunden und synchronisiert.", "Connected and synced."),
    );
  const syncNow = (m: CalendarSyncMapping) => sync(async () => m, "");
  const stop = async (m: CalendarSyncMapping) => (await confirmAsk(t("Synchronisierung beenden? Ansicht und Kalender gleichen sich nicht mehr ab; was schon da ist, bleibt auf beiden Seiten.", "Stop syncing? The view and the calendar are no longer kept in step; what is already there stays on both sides."), t("Synchronisierung beenden", "Stop syncing"))) && run(() => api("/api/command", { action: "calendarSync.unmap", id: m.id }), t("Synchronisierung beendet.", "Sync ended."));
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
    sync(
      () =>
        api<{ id: string }>("/api/command", {
          action: "calendarSync.map",
          connectionId: m.connectionId,
          pageId,
          viewId,
          calendarId: m.calendarId,
          calendarName: m.calendarName,
          move: true,
        }),
      t("Verbunden und synchronisiert.", "Connected and synced."),
    );
  return (
    <div className="calendar-subscribe">
      <p className="muted">
        {t(
          "Termine dieser Ansicht erscheinen in deinem Kalender, und was du dort erstellst, verschiebst, umbenennst oder löschst, landet hier – alle zehn Minuten. Die Beschreibung des Termins zeigt das Dokument des Eintrags als Text; änderst du sie im Kalender, bleibt das Dokument, wie es ist. Ändern beide Seiten denselben Termin, gewinnt die spätere Änderung. Nur Einträge, die du bearbeiten darfst, werden synchronisiert.",
          "Records of this view appear in your calendar, and what you add, move, rename or delete there lands here – every ten minutes. The event description shows the record's document as text; changing it in the calendar leaves the document as it is. When both sides change the same event, the later change wins. Only records you may edit are synced.",
        )}
      </p>
      {/* Every sync of this database with its controls, whichever view is picked below (#964). */}
      {here.map((m) => (
        <div key={m.id} className="calendar-sync-current" data-mapping={m.id}>
          <p className="small">
            <strong>{m.viewMissing ? t("Gelöschte Ansicht", "Deleted view") : m.viewName || viewName(m.viewId)}</strong> → {m.calendarName || m.calendarId} · {m.events}{" "}
            {t("Termine", "events")} · {t("zuletzt", "last")} {syncedAt(m.lastSyncAt)}
          </p>
          <MappingStatus mapping={m} />
          <div className="calendar-subscribe-actions">
            {m.viewMissing && viewId && (
              <button className="button" disabled={busy} onClick={() => void connectExisting(m)}>
                {t(`Weiter mit der Ansicht ${quoted(viewName(viewId))}`, `Continue with the view ${quoted(viewName(viewId))}`)}
              </button>
            )}
            {mappingState(m) !== "paused" && (
              <ConfirmButton className="button" disabled={busy || !!m.syncing} done={t("Synchronisiert", "Synced")} onClick={() => syncNow(m)}>
                {t("Jetzt synchronisieren", "Sync now")}
              </ConfirmButton>
            )}
            <button className="button" disabled={busy} onClick={() => void stop(m)}>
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
          <button type="button" className="button primary" aria-haspopup="dialog" onClick={() => connectCalendar({ pageId, ...(viewId ? { viewId } : {}) })}>
            {t("Kalender verbinden", "Connect a calendar")}
          </button>
        </>
      ) : (
        <>
          <label>
            {t("Ansicht", "View")}
            <Select value={viewId} onChange={(e) => chooseView(e.target.value)} aria-label={t("Ansicht", "View")}>
              {dated.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </Select>
          </label>
          <label>
            {t("Konto", "Account")}
            <Select value={connectionId} onChange={(e) => setConnectionId(e.target.value)} aria-label={t("Konto", "Account")}>
              {status.connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {`${providerName(c.provider)}${c.account ? ` · ${c.account}` : ""}`}
                </option>
              ))}
            </Select>
          </label>
          <label>
            {t("Kalender", "Calendar")}
            <Select value={calendarId} disabled={!calendars?.length} onChange={(e) => setCalendarId(e.target.value)} aria-label={t("Kalender", "Calendar")}>
              {(calendars || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </label>
          {calendarsFailed !== null && <LoadFailed error={calendarsFailed} onRetry={() => setRound((n) => n + 1)} size="sm" />}
          {taken ? (
            // Not a dead end (#964): say where the calendar is synced and offer to move it here.
            <div className="calendar-sync-current" role="note">
              <p className="small">
                {t(`Dieser Kalender wird schon mit ${where(taken)} synchronisiert.`, `This calendar is already synced with ${where(taken)}.`)}
              </p>
              <MappingStatus mapping={taken} />
              <div className="calendar-subscribe-actions">
                <button className="button primary" disabled={busy || !!taken.syncing || !viewId} onClick={() => void connect(true)}>
                  {t(`Hierher verschieben: ${quoted(viewName(viewId))}`, `Move here: ${quoted(viewName(viewId))}`)}
                </button>
                {taken.pageId !== pageId && (
                  <button className="button" disabled={busy} onClick={() => void stop(taken)}>
                    {t("Dort beenden", "Stop it there")}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="calendar-subscribe-actions">
              <button className="button primary" disabled={busy || !!mapping?.syncing || !viewId || !calendarId || !calendars} onClick={() => void connect(false)}>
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
