"use client";
// A video clip (modules/calls/clips.ts) in the chat or on a page: the video with
// 1×–2× speed and, when the instance has a local Whisper, its transcript
// below – asked for again while it is being made (GET /api/clips/<id>).
// Searchable through the page's or the chat's search.
import "@/modules/files/ui/clips.css";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useCallback, useRef, useState } from "react";
import { CLIP_SPEEDS } from "@/modules/files/clip-media";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import type { ClipView } from "@/modules/files/clips-shared";
import { useT } from "@/modules/i18n/ui/i18n";

const POLL_MS = 15_000;
const POLL_FOR_MS = 30 * 60_000;

// The clip's transcript as this person may see it (null: not a clip, or
// not readable).
function useClip(fileId: string | null) {
  const [clip, setClip] = useState<ClipView | null>(null);
  const [previous, setPrevious] = useState(fileId);
  if (previous !== fileId) {
    setPrevious(fileId);
    setClip(null);
  }
  const poll = useCallback(async (signal: AbortSignal) => {
    if (!fileId) return;
    const started = Date.now();
    let timer: number | null = null;
    signal.addEventListener("abort", () => {
      if (timer !== null) window.clearTimeout(timer);
    }, { once: true });
    const load = async () => {
      try {
        const response = await fetch(`/api/clips/${encodeURIComponent(fileId)}`, { cache: "no-store", credentials: "same-origin", signal });
        if (!response.ok) return;
        const view: ClipView = await response.json();
        if (signal.aborted) return;
        setClip(view);
        if (view.transcript === "pending" && Date.now() - started < POLL_FOR_MS) timer = window.setTimeout(() => load().catch(console.error), POLL_MS);
      } catch {
        return;
      }
    };
    await load();
  }, [fileId]);
  useAbortableTask(poll, { onError: console.error });
  return clip;
}

const fileIdOf = (src: string) => /^\/api\/files\/([0-9a-f-]{36})$/i.exec(src)?.[1] ?? null;

export function ClipPlayer({ src, name }: { src: string; name?: string }) {
  const t = useT();
  const video = useRef<HTMLVideoElement>(null);
  const [speed, setSpeed] = useState<number>(1);
  const clip = useClip(fileIdOf(src));
  const changeSpeed = (next: number) => {
    if (speed === next) return;
    if (video.current) video.current.playbackRate = next;
    setSpeed(next);
  };
  const label = (s: number) => `${s.toLocaleString(LOCALE_TAG)}×`;
  return (
    <div className="clip-player" data-clip-player="">
      <video ref={video} className="clip-video block w-full max-h-fixed-480 rounded-fixed-8 bg-black" src={src} controls playsInline preload="metadata" aria-label={name || t("Clip", "Clip")} onLoadedMetadata={(e) => (e.currentTarget.playbackRate = speed)} />
      <div className="clip-speeds flex flex-wrap gap-fixed-4" role="group" aria-label={t("Geschwindigkeit", "Speed")}>
        {CLIP_SPEEDS.map((s) => (
          <button key={s} type="button" className={`clip-speed min-w-fixed-44 p-[theme(--spacing-fixed-2)_theme(--spacing-fixed-8)]${speed === s ? " selected" : ""}`} aria-pressed={speed === s} onClick={() => changeSpeed(s)}>
            {label(s)}
          </button>
        ))}
      </div>
      {clip?.transcript === "pending" && <p className="clip-transcript muted">{t("Das Transkript wird erstellt …", "The transcript is being made …")}</p>}
      {clip?.transcript === "done" && clip.text && (
        <details className="clip-transcript">
          <summary>{t("Transkript", "Transcript")}</summary>
          <p>{clip.text}</p>
        </details>
      )}
    </div>
  );
}
