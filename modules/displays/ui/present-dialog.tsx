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
import { api, ApiError, reportError } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import type { ShowRequest } from "@/modules/ui/ui/show-on-display";
import { DisplayPanel } from "./display-panel";

// The page's "…" button, while it shows.
const pageMenu = () => [...document.querySelectorAll<HTMLElement>('.page-top-actions .icon-button[aria-haspopup="menu"]')].filter((button) => button.getClientRects().length > 0).at(-1) ?? null;

// The refusal of a display where somebody presents names them.
const taken = z.object({ running: z.object({ id: z.string(), by: z.string() }) });

export function PresentDialog({ request, onStart, onClose }: { request: ShowRequest; onStart: (id: string) => void; onClose: () => void }) {
  const t = useT();
  const [displays, setDisplays] = useState<PresentTarget[] | null>(null),
    [reload, setReload] = useState(0),
    [busy, setBusy] = useState(""),
    [anchor] = useState(() => (request.menu ? pageMenu() : null));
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
    <DisplayPanel anchor={anchor} onClose={onClose} title={t("Auf Bildschirm zeigen", "Show on a display")}>
      {!displays ? (
        <p className="muted" role="status">{t("Lädt …", "Loading …")}</p>
      ) : !displays.length ? (
        <p className="muted">{t("Gerade ist kein Display an, auf dem du präsentieren darfst. Schalte deines ein und versuch es noch einmal.", "No display you may present on is on right now. Switch yours on and try again.")}</p>
      ) : (
        <ul className="present-dialog-list">
          {displays.map((display) => (
            <li key={display.id}>
              <button type="button" onClick={() => start(display)} disabled={!!busy}>
                <Monitor size={18} aria-hidden="true" />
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
      <p className="muted present-dialog-note">{t("Alle im Raum sehen die Seite, die Notizen nur du.", "Everyone in the room sees the page, only you see the notes.")}</p>
    </DisplayPanel>
  );
}
