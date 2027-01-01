"use client";
// The board's timer: the clock counts by itself, the board is only drawn
// again when the timer starts, stops or has run out.
import { useEffect, useState } from "react";
import type { WhiteboardMeta } from "@/lib/whiteboard-model";

export type BoardTimer = NonNullable<WhiteboardMeta["timer"]>;
export const timerLeft = (timer: BoardTimer) => (timer.endsAt ? Math.max(0, timer.endsAt - Date.now()) : timer.remaining);

export function useTimerRunning(timer: BoardTimer | undefined) {
  const endsAt = timer?.endsAt ?? 0;
  const [, ranOut] = useState(0);
  useEffect(() => {
    let wait: ReturnType<typeof setTimeout>;
    const look = () => {
      const left = endsAt - Date.now();
      // At least every second: a device that slept counts on with the clock.
      if (left > 0) wait = setTimeout(look, Math.min(left, 1000));
      else ranOut(endsAt);
    };
    look();
    return () => clearTimeout(wait);
  }, [endsAt]);
  return endsAt > Date.now();
}

export function TimerClock({ timer }: { timer: BoardTimer }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!timer.endsAt) return;
    const ticking = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(ticking);
  }, [timer.endsAt]);
  const s = Math.ceil(timerLeft(timer) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
