"use client";
// The time tracking button of database views (#963): "Zeiterfassung-Knopf
// zeigen" in a view's settings puts ▶️ on every record of a table, list,
// board or gallery; on the record whose timer runs for me it is ⏹️ with the
// elapsed time. It uses the record's commands (time.start / time.stop,
// modules/timetracking/time-tracking.ts) with their rules: one running timer per person –
// starting one here stops the other – and only for people who may change
// the record and the time property.
//
// Which record my timer runs on comes from GET /api/time-entries/running,
// shared by all buttons on the screen. It is asked again when a timer is
// started or stopped anywhere in this tab (the record's timer, the home
// widget, these buttons: TIMER_CHANGED), when the view's data reloads and
// when the tab comes back to the front (another device).
//
// #1030: starting a timer – here or in the record (modules/timetracking/ui/record-time.tsx)
// – shows "Timer gestartet: … · Rückgängig" (offerUndoStart).
import { errorMessage } from "@/modules/platform/error-message";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useInterval } from "@/modules/ui/ui/browser-effects";
import { useCallback, useState } from "react";
import { useAbortableTask } from "./use-abortable-task";
import { Play, Stop } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "./ui";
import { showToast, showUndo } from "./toast";
import { clockText } from "@/modules/shared/durations";

export type RunningTimer = { pageId: string; rowId: string; fieldId: string; start: number } | null;

export const TIMER_CHANGED = "flowplan:timer-changed";
// Started or stopped a timer: the buttons and records on screen follow.
export const timerChanged = () => window.dispatchEvent(new CustomEvent(TIMER_CHANGED));

// #1030: "Timer gestartet: <title> · Rückgängig" after starting a timer – the
// app's undo toast (modules/ui/ui/toast.tsx: a few seconds, ⌘Z / Ctrl+Z while it
// shows, not while typing in a field). Undo is time.undoStart
// (modules/timetracking/time-tracking.ts): the timer stops, the entry it created goes, and the
// timer that starting it stopped runs on as before. The server refuses after
// two minutes, once the timer was stopped, or for anyone else.
export function offerUndoStart(
  t: ReturnType<typeof useT>,
  // text: the notice when the caller words it itself (the start page's
  // "Zeit läuft auf …", #1107).
  started: { pageId: string; entryId?: string; title: string; text?: string },
  after?: () => void,
) {
  const { pageId, entryId, title, text } = started;
  if (!entryId) return;
  showUndo(text || t(`Timer gestartet: ${title}`, `Timer started: ${title}`), async () => {
    try {
      const result = await api<{ resumed: RunningTimer }>("/api/command", { action: "time.undoStart", pageId, entryId });
      publish(result.resumed ?? null);
      timerChanged();
      after?.();
    } catch (e) {
      showToast({ text: (errorMessage(e) ?? ""), tone: "error" });
    }
  });
}

let known: RunningTimer = null;
let pending: Promise<void> | null = null;
const listeners = new Set<(running: RunningTimer) => void>();
const publish = (running: RunningTimer) => {
  known = running;
  for (const listener of listeners) listener(running);
};
const refresh = () => {
  const clearPending = () => { pending = null; };
  return (pending ??= api<{ running: RunningTimer }>("/api/time-entries/running")
    .then((r) => publish(r.running))
    .then(clearPending, clearPending));
};

// My running timer, while `enabled` (a view with the button); `reload`
// changes when the view's data reloads.
export function useRunningTimer<Reload>(enabled: boolean, reload?: Reload) {
  const [running, setRunning] = useState<RunningTimer>(known);
  useSubscription(() => {
    if (!enabled) return () => {};
    listeners.add(setRunning);
    setRunning(known);
    const onVisible = async () => {
      if (document.visibilityState === "visible") await refresh();
    };
    const onChanged = async () => { await refresh(); };
    window.addEventListener(TIMER_CHANGED, onChanged);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      listeners.delete(setRunning);
      window.removeEventListener(TIMER_CHANGED, onChanged);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled]);
  const refreshRunning = useCallback(async () => {
    if (enabled) await refresh();
  }, [enabled]);
  const [reloadRound, setReloadRound] = useState({ reload, round: 0 });
  if (reloadRound.reload !== reload) setReloadRound({ reload, round: reloadRound.round + 1 });
  useAbortableTask(refreshRunning, { reload: reloadRound.round, onError: console.error });
  return running;
}

function RowClock({ start }: { start: number }) {
  const [now, setNow] = useState(() => Date.now());
  useInterval(() => setNow(Date.now()), 1000);
  return <span className="row-timer-clock" role="timer">{clockText((now - start) / 1000)}</span>;
}

export function RowTimerButton({
  pageId,
  rowId,
  fieldId,
  title,
  running,
  onChanged,
  onError,
}: {
  pageId: string;
  rowId: string;
  fieldId: string;
  title: string;
  running: RunningTimer;
  onChanged?: () => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const here = !!running && running.pageId === pageId && running.rowId === rowId && running.fieldId === fieldId;
  const send = async (action: "time.start" | "time.stop") => {
    setBusy(true);
    try {
      const result = await api<{ running: number | null; entryId?: string }>("/api/command", { action, pageId, rowId, fieldId });
      publish(action === "time.start" && result.running ? { pageId, rowId, fieldId, start: result.running } : null);
      timerChanged();
      onChanged?.();
      if (action === "time.start") offerUndoStart(t, { pageId, entryId: result.entryId, title }, onChanged);
    } catch (e) {
      onError(errorMessage(e) ?? "");
    }
    setBusy(false);
  };
  return here && running ? (
    <button
      type="button"
      className="row-timer running"
      aria-label={t(`Zeiterfassung stoppen: ${title}`, `Stop time tracking: ${title}`)}
      disabled={busy}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={async (e) => {
        e.stopPropagation();
        await send("time.stop");
      }}
    >
      <Stop weight="fill" aria-hidden />
      <RowClock start={running.start} />
    </button>
  ) : (
    <button
      type="button"
      className="row-timer"
      aria-label={t(`Zeiterfassung starten: ${title}`, `Start time tracking: ${title}`)}
      disabled={busy}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={async (e) => {
        e.stopPropagation();
        await send("time.start");
      }}
    >
      <Play weight="fill" aria-hidden />
    </button>
  );
}

// #1039: the drag previews of a card copy only its face (.record-card); the
// timer button sits beside it in .record-card-wrap (a button cannot sit in
// the card's button). So the copy of the face gets a copy of the button at
// the same place (CSS custom properties, app/globals.css), and its clock
// follows the original's while the preview is shown. The original is hidden
// in the placeholder left behind, so the button travels with the card.
export function addTimerCopy(wrap: HTMLElement, face: HTMLElement) {
  const pill = wrap.querySelector<HTMLElement>(":scope > .row-timer");
  const card = wrap.querySelector<HTMLElement>(":scope > .record-card");
  if (!pill || !card) return;
  const copy = document.createElement("span");
  copy.className = `${pill.className} row-timer-copy`;
  copy.setAttribute("aria-hidden", "true");
  for (const node of pill.childNodes) copy.appendChild(node.cloneNode(true));
  const from = card.getBoundingClientRect(),
    at = pill.getBoundingClientRect();
  copy.style.setProperty("--timer-right", `${from.right - at.right}px`);
  copy.style.setProperty("--timer-bottom", `${from.bottom - at.bottom}px`);
  face.appendChild(copy);
  const clock = copy.querySelector(".row-timer-clock");
  if (!clock) return;
  const tick = setInterval(() => {
    if (!copy.isConnected) return clearInterval(tick);
    const now = wrap.querySelector(":scope > .row-timer .row-timer-clock");
    if (now && now.textContent !== clock.textContent) clock.textContent = now.textContent;
  }, 250);
}
