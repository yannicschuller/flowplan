"use client";
// "Links prüfen" of a bookmarks database (#1176): sends the records the
// view shows in batches of 25, one after another (POST /api/bookmarks/check,
// modules/capture/link-check.ts), with a progress line and Cancel. The
// records take their results through the normal sync; `onDone` refreshes
// the view once the run ends.
import { useRef, useState } from "react";
import { z } from "zod";
import { LinkBreak, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { serverMessage } from "@/modules/i18n/server-message";

const BATCH = 25;
type Run = { done: number; total: number; broken: number; skipped: number; running: boolean; message?: string };
// The answer of POST /api/bookmarks/check; anything else counts as a failure.
const checkAnswer = z.object({
  results: z.array(z.object({ status: z.string() })),
  skipped: z.array(z.string()),
  changed: z.array(z.string()),
  rateLimited: z.boolean().optional(),
});
const failure = z.object({ error: z.string() }).partial();
const BAR = "inline-flex flex-wrap items-center gap-fixed-6 mt-fixed-4 mb-fixed-8 py-fixed-3 px-fixed-10 rounded-control bg-blue-light text-accent-strong text-md";

// Whether a database is a bookmarks database (it has the link property).
export const hasBookmarkLinks = (fields: { id: string; type: string }[]) => fields.some((f) => f.id === "bm_url" && f.type === "url");

export function useLinkCheck(pageId: string, onDone: () => void) {
  const t = useT();
  const [run, setRun] = useState<Run | null>(null);
  const active = useRef<AbortController | null>(null);
  async function start(rowIds: string[]) {
    if (run?.running || !rowIds.length) return;
    const controller = new AbortController();
    active.current = controller;
    const total = rowIds.length;
    // Checked: records the server wrote a result to; skipped: no link, no
    // right to write it, or changed meanwhile.
    let done = 0,
      broken = 0,
      skipped = 0;
    setRun({ done, total, broken, skipped, running: true });
    let message: string | undefined;
    try {
      for (let at = 0; at < total && !controller.signal.aborted; at += BATCH) {
        const batch = rowIds.slice(at, at + BATCH);
        let raw: unknown;
        let ok = false;
        try {
          const response = await fetch("/api/bookmarks/check", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ pageId, rowIds: batch }),
            cache: "no-store",
            signal: controller.signal,
          });
          ok = response.ok;
          raw = await response.json().catch((cause: Error) => {
            // A cancel while the answer is read: handled as a cancel below.
            if (controller.signal.aborted) throw cause;
            return {};
          });
        } catch {
          // Cancelled while the server worked: its batch may be written but
          // is not counted.
          message = controller.signal.aborted
            ? t("Abgebrochen. Die zuletzt gesendeten Einträge sind vielleicht schon geprüft.", "Cancelled. The last records sent may already be checked.")
            : t("Keine Verbindung zum Server.", "No connection to the server.");
          break;
        }
        const answer = ok ? checkAnswer.safeParse(raw).data : undefined;
        if (!answer) {
          message = serverMessage(failure.safeParse(raw).data?.error || "Die Anfrage konnte nicht verarbeitet werden.");
          break;
        }
        done += answer.results.length;
        skipped += answer.skipped.length + answer.changed.length;
        broken += answer.results.filter((r) => r.status === "Nicht gefunden" || r.status === "Fehler").length;
        setRun({ done, total, broken, skipped, running: true });
        if (answer.rateLimited) {
          message = t("Zu viele Prüfungen in kurzer Zeit. Bitte später weitermachen.", "Too many checks in a short time. Please continue later.");
          break;
        }
      }
    } finally {
      if (active.current === controller) active.current = null;
      setRun({ done, total, broken, skipped, running: false, message });
      onDone();
    }
  }
  const bar = run && (
    <div className={BAR} role="status" data-testid="link-check-status">
      <LinkBreak size={14} aria-hidden="true" />
      <span>
        {run.running
          ? t(`${run.done} / ${run.total} geprüft …`, `${run.done} / ${run.total} checked …`)
          : t(`${run.done} / ${run.total} geprüft, ${run.broken} defekt`, `${run.done} / ${run.total} checked, ${run.broken} broken`)}
        {run.skipped > 0 && ` · ${t(`${run.skipped} übersprungen`, `${run.skipped} skipped`)}`}
      </span>
      {run.message && <span>{run.message}</span>}
      {run.running ? (
        <button className="button compact" onClick={() => active.current?.abort()}>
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
