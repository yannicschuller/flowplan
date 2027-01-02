"use client";
// What moves while a notebook records or plays (notebook-audio.tsx): the
// time, the level and the slider, each drawn by itself – the sheets one
// writes on stay as they are.
import { formatClock, type Playback } from "@/lib/ink/audio-sync";
import { useT } from "../i18n";
import { useLive, type LiveValue } from "../live-value";

export const RecordedTime = ({ elapsed }: { elapsed: LiveValue<number> }) => useLive(elapsed, formatClock);
export const PlayedTime = ({ playback }: { playback: LiveValue<Playback> }) => useLive(playback, (p) => formatClock(p?.t ?? 0));

export function LevelMeter({ level: live }: { level: LiveValue<number> }) {
  const t = useT();
  const level = useLive(live);
  return (
    <span className="notebook-audio-meter" role="meter" aria-label={t("Pegel", "Level||audio")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
      <span style={{ transform: `scaleX(${level})` }} />
    </span>
  );
}

export function PlayerSlider({ playback, durationMs, seek }: { playback: LiveValue<Playback>; durationMs: number; seek: (ms: number) => void }) {
  const t = useT();
  const time = useLive(playback, (p) => p?.t ?? 0);
  return (
    <input
      type="range"
      className="notebook-audio-scrub"
      min={0}
      max={Math.max(1, durationMs)}
      step={100}
      value={Math.min(time, durationMs)}
      aria-label={t("Position", "Position")}
      aria-valuetext={`${formatClock(time)} / ${formatClock(durationMs)}`}
      onChange={(e) => seek(Number(e.target.value))}
    />
  );
}
