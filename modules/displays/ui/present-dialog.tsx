"use client";
// "Show on a display" (#1479): the workspace's displays that are on and
// opened for presenting. One where somebody presents already is taken over
// only after a question that names them.
import { useCallback, useState } from "react";
import { z } from "zod";
import { Monitor } from "@phosphor-icons/react";
import type { PresentTarget } from "@/modules/displays/present";
import { confirmAsk } from "@/modules/ui/ui/confirm-dialog";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, ApiError, Modal, reportError } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import type { ShowRequest } from "@/modules/ui/ui/show-on-display";
import "@/modules/displays/ui/present-remote.css";

// The refusal of a display where somebody presents names them.
const taken = z.object({ running: z.object({ id: z.string(), by: z.string() }) });

export function PresentDialog({ request, onStart, onClose }: { request: ShowRequest; onStart: (id: string) => void; onClose: () => void }) {
  const t = useT();
  const [displays, setDisplays] = useState<PresentTarget[] | null>(null),
    [reload, setReload] = useState(0),
    [busy, setBusy] = useState("");
  const load = useCallback((signal: AbortSignal) => api<{ displays: PresentTarget[] }>(`/api/displays/present?page=${encodeURIComponent(request.pageId)}`, undefined, {}, signal), [request.pageId]);
  useAbortableTask(load, {
    reload,
    onSuccess: (found) => setDisplays(found.displays),
    onError: (e) => {
      reportError(e);
      onClose();
    },
  });
  const start = async (display: PresentTarget) => {
    setBusy(display.id);
    let running = display.running?.mine ? null : display.running;
    try {
      for (;;) {
        if (running && !(await confirmAsk(t(`${running.by} präsentiert gerade auf „${display.name}“. Möchtest du übernehmen?`, `${running.by} is presenting on “${display.name}” right now. Do you want to take over?`), t("Übernehmen", "Take over")))) return;
        try {
          const { id } = await api<{ id: string }>("/api/displays/present", { displayId: display.id, pageId: request.pageId, index: request.index ?? 0, ...(running && { takeover: running.id }) });
          return onStart(id);
        } catch (e) {
          // Somebody began in the meantime: asked again, with their name.
          const other = e instanceof ApiError && e.status === 409 ? taken.safeParse(e.data).data : undefined;
          if (!other) throw e;
          running = { ...other.running, mine: false };
        }
      }
    } catch (e) {
      reportError(e);
      setReload((n) => n + 1);
    } finally {
      setBusy("");
    }
  };
  return (
    <Modal open onClose={onClose} title={t("Auf Bildschirm zeigen", "Show on a display")} className="present-dialog">
      {!displays ? (
        <p role="status">{t("Lädt …", "Loading …")}</p>
      ) : !displays.length ? (
        <p>{t("Gerade ist kein Display an, auf dem du präsentieren darfst. Schalte deines ein und versuch es noch einmal.", "No display you may present on is on right now. Switch yours on and try again.")}</p>
      ) : (
        <ul className="present-dialog-list">
          {displays.map((display) => (
            <li key={display.id}>
              <button type="button" onClick={() => start(display)} disabled={!!busy}>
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
