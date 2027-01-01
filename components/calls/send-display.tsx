"use client";
// "Send to a display" (#1518): the rooms that are free now with a display
// that is on, the person's own displays, and where the call is already. One
// click books the room and the display joins by itself; loaded when opened
// (components/calls/call-panel.tsx).
import { useCallback, useEffect, useState } from "react";
import { Door, Monitor } from "@phosphor-icons/react";
import type { SendTargets } from "@/lib/displays/send";
import { clockOptions } from "@/lib/clock";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useT } from "../i18n";
import { LoadState } from "../load-state";
import { api, Modal } from "../ui";
import type { CallSession, SessionView } from "./call-session";
import "@/app/present-remote.css";

export default function SendDisplay({ view, session, onClose }: { view: SessionView; session: CallSession; onClose: () => void }) {
  const t = useT();
  const call = view.call?.id;
  const [list, setList] = useState<SendTargets | null>(null),
    [failed, setFailed] = useState<unknown>(null),
    [busy, setBusy] = useState(""),
    [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!call) return onClose();
    setFailed(null);
    try {
      setList(await api<SendTargets>(`/api/displays/send?call=${encodeURIComponent(call)}&client=${encodeURIComponent(session.client)}`));
    } catch (e) {
      setFailed(e);
    }
  }, [call, session.client, onClose]);
  // Read again when a display comes into the call or leaves it.
  const there = (view.call?.people ?? [])
    .filter((p) => p.kind)
    .map((p) => p.id)
    .join();
  useEffect(() => void load(), [load, there]);
  const run = async (id: string, path: string, more: Record<string, unknown> = {}) => {
    setBusy(id);
    setError("");
    try {
      await api(`/api/displays/${path}`, { call, client: session.client, ...more });
    } catch (e) {
      setError((e as Error).message);
    }
    await load();
    setBusy("");
  };
  const time = (at: number) => new Date(at).toLocaleTimeString(LOCALE_TAG, clockOptions({ timeStyle: "short" }));
  const target = (id: string, name: string, room: boolean, details: (string | null | false)[]) => (
    <li key={id}>
      <button type="button" onClick={() => void run(id, "send", { display: id })} disabled={!!busy}>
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
        <p className="call-hint warn" role="alert">
          {error}
        </p>
      )}
      {!list || failed !== null ? (
        <LoadState size="sm" error={failed} onRetry={() => void load()}>
          <p role="status">{t("Wird geladen …", "Loading …")}</p>
        </LoadState>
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
                      <button type="button" className="button compact" aria-label={`${t("Beenden", "End||stop showing")}: ${t(`${s.name} aus dem Anruf nehmen`, `Take ${s.name} out of the call`)}`} onClick={() => void run(s.id, `send/${s.id}/end`)} disabled={!!busy}>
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
