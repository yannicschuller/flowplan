"use client";
// "Links prüfen" of a bookmarks database (#1176): sends the records the
// view shows in batches of 25, one after another (POST /api/bookmarks/check,
// modules/capture/link-check.ts), with a progress line and Cancel. The
// records take their results through the normal sync; `onDone` refreshes
// the view once the run ends.
import { useRef, useState } from "react";
import { LinkBreak, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { serverMessage } from "@/modules/i18n/server-message";

const BATCH = 25;
type Run = { done: number; total: number; broken: number; running: boolean; message?: string };
const BAR = "inline-flex flex-wrap items-center gap-fixed-6 mt-fixed-4 mb-fixed-8 py-fixed-3 px-fixed-10 rounded-control bg-blue-light text-accent-strong text-md";

// Whether a database is a bookmarks database (it has the link property).
export const hasBookmarkLinks = (fields: { id: string; type: string }[]) => fields.some((f) => f.id === "bm_url" && f.type === "url");

export function useLinkCheck(pageId: string, onDone: () => void) {
  const t = useT();
  const [run, setRun] = useState<Run | null>(null);
  const cancelled = useRef(false);
  async function start(rowIds: string[]) {
    if (run?.running || !rowIds.length) return;
    cancelled.current = false;
    const total = rowIds.length;
    let done = 0,
      broken = 0;
    setRun({ done, total, broken, running: true });
    let message: string | undefined;
    for (let at = 0; at < total && !cancelled.current; at += BATCH) {
      const batch = rowIds.slice(at, at + BATCH);
      try {
        const response = await fetch("/api/bookmarks/check", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pageId, rowIds: batch }),
          cache: "no-store",
        });
        const answer: { error?: string; results?: { status: string }[]; rateLimited?: boolean } = await response.json().catch(() => ({}));
        if (!response.ok) {
          message = serverMessage(answer.error || "Die Anfrage konnte nicht verarbeitet werden.");
          break;
        }
        broken += (answer.results || []).filter((r) => r.status === "Nicht gefunden" || r.status === "Fehler").length;
        if (answer.rateLimited) {
          message = t("Zu viele Prüfungen in kurzer Zeit. Bitte später weitermachen.", "Too many checks in a short time. Please continue later.");
          done += answer.results?.length ?? 0;
          break;
        }
      } catch {
        message = t("Keine Verbindung zum Server.", "No connection to the server.");
        break;
      }
      done = Math.min(total, at + batch.length);
      setRun({ done, total, broken, running: true });
    }
    setRun({ done, total, broken, running: false, message });
    onDone();
  }
  const bar = run && (
    <div className={BAR} role="status" data-testid="link-check-status">
      <LinkBreak size={14} aria-hidden="true" />
      <span>
        {run.running
          ? t(`${run.done} / ${run.total} geprüft …`, `${run.done} / ${run.total} checked …`)
          : t(`${run.done} / ${run.total} geprüft, ${run.broken} defekt`, `${run.done} / ${run.total} checked, ${run.broken} broken`)}
      </span>
      {run.message && <span>{run.message}</span>}
      {run.running ? (
        <button className="button compact" onClick={() => (cancelled.current = true)}>
          {t("Abbrechen", "Cancel")}
        </button>
      ) : (
        <button className="icon-button" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={() => setRun(null)}>
          <X size={14} />
        </button>
      )}
    </div>
  );
  return { start, running: !!run?.running, bar };
}
