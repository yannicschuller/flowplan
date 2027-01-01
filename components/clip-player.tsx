"use client";
// A video clip (lib/clips.ts) in the chat or on a page: the video with
// 1×–2× speed and, when the instance has a local Whisper, its transcript
// below – asked for again while it is being made (GET /api/clips/<id>).
// Searchable through the page's or the chat's search.
import "@/app/clips.css";
import { useEffect, useRef, useState } from "react";
import { CLIP_SPEEDS } from "@/lib/clip-media";
import { LOCALE_TAG } from "@/lib/locale-tag";
import type { ClipView } from "@/lib/clips-shared";
import { useT } from "./i18n";

const POLL_MS = 15_000;
const POLL_FOR_MS = 30 * 60_000;

// The clip's transcript as this person may see it (null: not a clip, or
// not readable).
function useClip(fileId: string | null) {
  const [clip, setClip] = useState<ClipView | null>(null);
  useEffect(() => {
    setClip(null);
    if (!fileId) return;
    let live = true;
    let timer: number | null = null;
    const started = Date.now();
    const load = async () => {
      try {
        const response = await fetch(`/api/clips/${encodeURIComponent(fileId)}`, { cache: "no-store", credentials: "same-origin" });
        if (!response.ok) return;
        const view = (await response.json()) as ClipView;
        if (!live) return;
        setClip(view);
        if (view.transcript === "pending" && Date.now() - started < POLL_FOR_MS) timer = window.setTimeout(() => void load(), POLL_MS);
      } catch {}
    };
    void load();
    return () => {
      live = false;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [fileId]);
  return clip;
}

const fileIdOf = (src: string) => /^\/api\/files\/([0-9a-f-]{36})$/i.exec(src)?.[1] ?? null;

export function ClipPlayer({ src, name }: { src: string; name?: string }) {
  const t = useT();
  const video = useRef<HTMLVideoElement>(null);
  const [speed, setSpeed] = useState<number>(1);
  const clip = useClip(fileIdOf(src));
  useEffect(() => {
    if (video.current) video.current.playbackRate = speed;
  }, [speed]);
  const label = (s: number) => `${s.toLocaleString(LOCALE_TAG)}×`;
  return (
    <div className="clip-player" data-clip-player="">
      <video ref={video} className="clip-video" src={src} controls playsInline preload="metadata" aria-label={name || t("Clip", "Clip")} onLoadedMetadata={(e) => (e.currentTarget.playbackRate = speed)} />
      <div className="clip-speeds" role="group" aria-label={t("Geschwindigkeit", "Speed")}>
        {CLIP_SPEEDS.map((s) => (
          <button key={s} type="button" className={`clip-speed${speed === s ? " selected" : ""}`} aria-pressed={speed === s} onClick={() => setSpeed(s)}>
            {label(s)}
          </button>
        ))}
      </div>
      {clip?.transcript === "pending" && <p className="clip-transcript muted">{t("Das Transkript wird erstellt …", "The transcript is being made …")}</p>}
      {clip?.transcript === "done" && clip.text && (
        <details className="clip-transcript">
          <summary className="fold-summary">{t("Transkript", "Transcript")}</summary>
          <p>{clip.text}</p>
        </details>
      )}
    </div>
  );
}
