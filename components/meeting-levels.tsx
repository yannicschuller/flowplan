"use client";
// The level of each source of a running recording (components/meeting-block.tsx).
// It moves ten times a second for the whole meeting: the bars are moved
// themselves, without drawing anything again – the block around them has the
// transcript, the menus and the notes.
import { useEffect, useRef, useState } from "react";
import type { MeetingTrack } from "@/lib/meeting-core";
import { normalizeLevels, type Levels } from "@/lib/meeting-ui";
import type { MeetingRecorder } from "@/lib/meeting-recorder";
import { useT } from "./i18n";

export function MeetingLevels({
  recorder,
  shown,
  quiet,
  name,
}: {
  recorder: Pick<MeetingRecorder, "subscribeLevels" | "tracks">;
  // Not while the recording is paused.
  shown: boolean;
  // The source that stays silent, if one does.
  quiet: MeetingTrack | null;
  name: (track: MeetingTrack) => string;
}) {
  const t = useT();
  const levels = useRef<Levels>({});
  const bars = useRef(new Map<MeetingTrack, HTMLElement>());
  // The sources heard of so far: each has its bar.
  const [tracks, setTracks] = useState<MeetingTrack[]>([]);
  const move = (track: MeetingTrack) => {
    const bar = bars.current.get(track),
      level = levels.current[track] || 0;
    if (!bar) return;
    bar.setAttribute("aria-valuenow", String(Math.round(level * 100)));
    (bar.firstElementChild as HTMLElement).style.transform = `scaleX(${Math.max(0.02, level)})`;
  };
  useEffect(() => {
    let known = "";
    return recorder.subscribeLevels((next) => {
      Object.assign(levels.current, normalizeLevels(next));
      const heard = (Object.keys(levels.current) as MeetingTrack[]).filter((track) => recorder.tracks.includes(track));
      if (heard.join() !== known) setTracks(heard);
      known = heard.join();
      heard.forEach(move);
    });
  }, [recorder]);
  if (!shown || !tracks.length) return null;
  return (
    <span className="meeting-levels">
      {tracks.map((track) => (
        <span key={track} className={`meeting-level${quiet === track ? " silent" : ""}`}>
          {/* A single one is named by the state before it. */}
          {tracks.length > 1 && <span className="meeting-level-label">{name(track)}</span>}
          <span
            ref={(bar) => {
              if (!bar) return void bars.current.delete(track);
              bars.current.set(track, bar);
              move(track);
            }}
            className="meeting-level-bar"
            role="meter"
            aria-label={t(`Pegel ${name(track)}`, `Level ${name(track)}||audio`)}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <span />
          </span>
        </span>
      ))}
    </span>
  );
}
