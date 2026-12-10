"use client";
// The time tracking button of database views (#963): "Zeiterfassung-Knopf
// zeigen" in a view's settings puts ▶️ on every record of a table, list,
// board or gallery; on the record whose timer runs for me it is ⏹️ with the
// elapsed time. It uses the record's commands (time.start / time.stop,
// lib/time-tracking.ts) with their rules: one running timer per person –
// starting one here stops the other – and only for people who may change
// the record and the time property.
//
// Which record my timer runs on comes from GET /api/time-entries/running,
// shared by all buttons on the screen. It is asked again when a timer is
// started or stopped anywhere in this tab (the record's timer, the home
// widget, these buttons: TIMER_CHANGED), when the view's data reloads and
// when the tab comes back to the front (another device).
import { useCallback, useEffect, useState } from "react";
import { Play, Stop } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { api } from "./ui";
import { clockText } from "@/lib/durations";

export type RunningTimer = { pageId: string; rowId: string; fieldId: string; start: number } | null;

export const TIMER_CHANGED = "flowplan:timer-changed";
// Started or stopped a timer: the buttons and records on screen follow.
export const timerChanged = () => window.dispatchEvent(new CustomEvent(TIMER_CHANGED));

let known: RunningTimer = null;
let pending: Promise<void> | null = null;
const listeners = new Set<(running: RunningTimer) => void>();
const publish = (running: RunningTimer) => {
  known = running;
  for (const listener of listeners) listener(running);
};
const refresh = () =>
  (pending ??= api<{ running: RunningTimer }>("/api/time-entries/running")
    .then((r) => publish(r.running))
    .catch(() => undefined)
    .finally(() => (pending = null)));

// My running timer, while `enabled` (a view with the button); `reload`
// changes when the view's data reloads.
export function useRunningTimer(enabled: boolean, reload?: unknown) {
  const [running, setRunning] = useState<RunningTimer>(known);
  useEffect(() => {
    if (!enabled) return;
    listeners.add(setRunning);
    setRunning(known);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const onChanged = () => void refresh();
    window.addEventListener(TIMER_CHANGED, onChanged);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      listeners.delete(setRunning);
      window.removeEventListener(TIMER_CHANGED, onChanged);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled]);
  useEffect(() => {
    if (enabled) void refresh();
  }, [enabled, reload]);
  return running;
}

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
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
  const now = useNow(here);
  const send = useCallback(
    async (action: "time.start" | "time.stop") => {
      setBusy(true);
      try {
        const result = await api<{ running: number | null }>("/api/command", { action, pageId, rowId, fieldId });
        publish(action === "time.start" && result.running ? { pageId, rowId, fieldId, start: result.running } : null);
        timerChanged();
        onChanged?.();
      } catch (e) {
        onError((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [pageId, rowId, fieldId, onChanged, onError],
  );
  return here && running ? (
    <button
      type="button"
      className="row-timer running"
      aria-label={t(`Zeiterfassung stoppen: ${title}`, `Stop time tracking: ${title}`)}
      disabled={busy}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        void send("time.stop");
      }}
    >
      <Stop weight="fill" aria-hidden />
      <span className="row-timer-clock" role="timer">
        {clockText((now - running.start) / 1000)}
      </span>
    </button>
  ) : (
    <button
      type="button"
      className="row-timer"
      aria-label={t(`Zeiterfassung starten: ${title}`, `Start time tracking: ${title}`)}
      disabled={busy}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        void send("time.start");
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
