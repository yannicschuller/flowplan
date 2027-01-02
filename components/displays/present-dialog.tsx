"use client";
// "Show on a display" (#1479): the workspace's displays that are on and
// opened for presenting. One where somebody presents already is taken over
// only after a question that names them, and a presentation of one's own that
// runs already, here or elsewhere, ends only after one that names its display.
import { useCallback, useEffect, useState } from "react";
import { Monitor } from "@phosphor-icons/react";
import type { PresentTarget } from "@/lib/displays/present";
import { confirmAsk } from "../confirm-dialog";
import { useT } from "../i18n";
import { LoadState } from "../load-state";
import { api, ApiError, Modal, reportError } from "../ui";
import type { ShowRequest } from "./show-on-display";
import "@/app/present-remote.css";

export function PresentDialog({ request, onStart, onClose }: { request: ShowRequest; onStart: (id: string) => void; onClose: () => void }) {
  const t = useT();
  const [displays, setDisplays] = useState<PresentTarget[] | null>(null),
    [failed, setFailed] = useState<unknown>(null),
    [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    setFailed(null);
    try {
      setDisplays((await api<{ displays: PresentTarget[] }>(`/api/displays/present?page=${encodeURIComponent(request.pageId)}`)).displays);
    } catch (e) {
      setFailed(e);
    }
  }, [request.pageId]);
  useEffect(() => void load(), [load]);
  const start = async (display: PresentTarget) => {
    setBusy(display.id);
    let running: { id: string; by: string } | null = display.running?.mine ? null : display.running;
    // What was asked about and may end.
    let takeover: string | undefined;
    const ends: string[] = [];
    try {
      for (;;) {
        if (running) {
          if (!(await confirmAsk(t(`${running.by} präsentiert gerade auf „${display.name}“. Möchtest du übernehmen?`, `${running.by} is presenting on “${display.name}” right now. Do you want to take over?`), t("Übernehmen", "Take over")))) return;
          takeover = running.id;
          running = null;
        }
        try {
          const { id } = await api<{ id: string }>("/api/displays/present", { displayId: display.id, pageId: request.pageId, index: request.index ?? 0, takeover, ends });
          return onStart(id);
        } catch (e) {
          const other = e instanceof ApiError && e.status === 409 ? (e.data?.running as { id: string; by?: string; display?: string } | undefined) : undefined;
          // One's own, maybe from another device: only the server knows.
          if (other?.display) {
            if (!(await confirmAsk(t(`Auf „${other.display}“ läuft schon deine Präsentation. Beenden und hier zeigen?`, `You are already presenting on “${other.display}”. End it and show this here?`), t("Beenden und hier zeigen", "End it and show here")))) return;
            ends.push(other.id);
          }
          // Somebody began in the meantime: asked again, with their name.
          else if (other?.by) running = { id: other.id, by: other.by };
          else throw e;
        }
      }
    } catch (e) {
      reportError(e);
      void load();
    } finally {
      setBusy("");
    }
  };
  return (
    <Modal open onClose={onClose} title={t("Auf Bildschirm zeigen", "Show on a display")} className="present-dialog">
      {!displays || failed !== null ? (
        <LoadState size="sm" error={failed} onRetry={() => void load()}>
          <p role="status">{t("Wird geladen …", "Loading …")}</p>
        </LoadState>
      ) : !displays.length ? (
        <p>{t("Gerade ist kein Display an, auf dem du präsentieren darfst. Schalte deines ein und versuch es noch einmal.", "No display you may present on is on right now. Switch yours on and try again.")}</p>
      ) : (
        <ul className="present-dialog-list">
          {displays.map((display) => (
            <li key={display.id}>
              <button type="button" onClick={() => void start(display)} disabled={!!busy}>
                <Monitor size={20} aria-hidden="true" />
                <span>
                  <strong>{display.name}</strong>
                  <small>
                    {[display.room !== display.name && display.room, display.running && (display.running.mine ? t("Hier präsentierst du gerade", "You are presenting here") : t(`${display.running.by} präsentiert gerade`, `${display.running.by} is presenting`))].filter(Boolean).join(" · ")}
                  </small>
                </span>
              </button>
              {display.running?.mine && (
                <button type="button" className="button compact" onClick={() => onStart(display.running!.id)} disabled={!!busy}>
                  {t("Weiter steuern", "Go on controlling")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="muted present-dialog-note">{t("Alle im Raum sehen die Seite, solange du präsentierst. Sprechernotizen siehst nur du.", "Everyone in the room sees the page while you present. Only you see the speaker notes.")}</p>
    </Modal>
  );
}
