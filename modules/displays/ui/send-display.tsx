"use client";
// "Send to a display" (#1518): the rooms that are free now with a display
// that is on, the person's own displays, and where the call is already. One
// click books the room and the display joins by itself; loaded when opened
// (modules/calls/ui/call-panel.tsx).
import { useCallback, useState } from "react";
import { Door, Monitor } from "@phosphor-icons/react";
import type { SendTargets } from "@/modules/displays/send";
import { clockOptions } from "@/modules/ui/clock";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { errorText } from "@/modules/platform/error-message";
import { api, Modal, reportError } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { hint } from "@/modules/calls/ui/call-parts";
import type { CallSession, SessionView } from "@/modules/calls/ui/call-session";
import "@/modules/displays/ui/present-remote.css";

export default function SendDisplay({ view, session, onClose }: { view: SessionView; session: CallSession; onClose: () => void }) {
  const t = useT();
  const call = view.call?.id;
  const [list, setList] = useState<SendTargets | null>(null),
    [busy, setBusy] = useState(""),
    [error, setError] = useState("");
  // Read again when a display comes into the call or leaves it.
  const there = (view.call?.people ?? [])
    .filter((p) => p.kind)
    .map((p) => p.id)
    .join();
  const load = useCallback(async (): Promise<SendTargets | null> => (call ? await api<SendTargets>(`/api/displays/send?call=${encodeURIComponent(call)}&client=${encodeURIComponent(session.client)}`) : null), [call, session.client]);
  const show = (found: SendTargets | null) => (found ? setList(found) : onClose());
  const failed = (e: Error) => {
    reportError(e);
    onClose();
  };
  const look = useCallback(async () => ({ there, found: await load() }), [load, there]);
  useAbortableTask(look, { onSuccess: ({ found }) => show(found), onError: failed });
  const run = async (id: string, path: string, more: { display?: string } = {}) => {
    setBusy(id);
    setError("");
    try {
      await api(`/api/displays/${path}`, { call, client: session.client, ...more });
    } catch (e) {
      setError(errorText(e));
    }
    await load().then(show, failed);
    setBusy("");
  };
  const time = (at: number) => new Date(at).toLocaleTimeString(LOCALE_TAG, clockOptions({ timeStyle: "short" }));
  const target = (id: string, name: string, room: boolean, details: (string | null | false)[]) => (
    <li key={id}>
      <button type="button" onClick={() => run(id, "send", { display: id })} disabled={!!busy}>
        {room ? <Door size={20} aria-hidden="true" /> : <Monitor size={20} aria-hidden="true" />}
        <span>
          <strong>{name}</strong>
          <small>{details.filter(Boolean).join(" · ")}</small>
        </span>
      </button>
    </li>
  );
  return (
    <Modal open onClose={onClose} title={t("An Display senden", "Send to a display")} className="present-dialog send-display">
      {error && (
        <p className={hint("warn")} role="alert">
          {error}
        </p>
      )}
      {!list ? (
        <p role="status">{t("Lädt …", "Loading …")}</p>
      ) : (
        <>
          {list.sent.length > 0 && (
            <section aria-label={t("Schon gesendet", "Already sent")}>
              <h3>{t("Schon gesendet", "Already sent")}</h3>
              <ul className="present-dialog-list">
                {list.sent.map((s) => (
                  <li key={s.id} className="send-display-sent">
                    {s.own ? <Monitor size={20} aria-hidden="true" /> : <Door size={20} aria-hidden="true" />}
                    <span>
                      <strong>{s.name}</strong>
                      <small>{[s.joined ? t("Im Anruf", "In the call") : t("Kommt gleich dazu …", "Joining in a moment …"), s.by && t(`gesendet von ${s.by}`, `sent by ${s.by}`)].filter(Boolean).join(" · ")}</small>
                    </span>
                    {s.mayEnd && (
                      <button type="button" className="button compact" aria-label={t(`${s.name} aus dem Anruf nehmen`, `Take ${s.name} out of the call`)} onClick={() => run(s.id, `send/${s.id}/end`)} disabled={!!busy}>
                        {t("Beenden", "End||stop showing")}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {list.rooms.length > 0 && (
            <section aria-label={t("Freie Räume", "Free rooms")}>
              <h3>{t("Freie Räume", "Free rooms")}</h3>
              <ul className="present-dialog-list">
                {list.rooms.map((r) => target(r.id, r.name, true, [r.display, r.capacity ? t(`${r.capacity} Plätze`, `${r.capacity} seats`) : null, r.until ? t(`frei bis ${time(r.until)}`, `free until ${time(r.until)}`) : null]))}
              </ul>
              <p className="muted present-dialog-note">{t("Ein Klick bucht den Raum bis zum Ende des Meetings, höchstens bis zur nächsten Buchung. Mikrofon und Kamera bleiben aus, bis sie jemand im Raum einschaltet.", "One click books the room until the meeting ends, at most until the next booking. The microphone and the camera stay off until somebody in the room switches them on.")}</p>
            </section>
          )}
          {list.own.length > 0 && (
            <section aria-label={t("Deine Displays", "Your displays")}>
              <h3>{t("Deine Displays", "Your displays")}</h3>
              <ul className="present-dialog-list">{list.own.map((d) => target(d.id, d.name, false, [t("schaut und hört nur zu", "only watches and listens")]))}</ul>
            </section>
          )}
          {!list.rooms.length && !list.own.length && <p>{list.sent.length ? t("Sonst ist gerade kein Raum mit Display frei.", "No other room with a display is free right now.") : t("Gerade ist kein Raum mit Display frei, und keines deiner Displays ist an.", "No room with a display is free right now, and none of your displays is on.")}</p>}
        </>
      )}
    </Modal>
  );
}
