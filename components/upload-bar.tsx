"use client";
// The progress of one upload. The bar's share as a custom property: no style
// attribute (CSP).
import { useEffect, useRef } from "react";

export function UploadBar({ share, label, text }: { share: number; label: string; text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => ref.current?.style.setProperty("--upload-share", String(share)), [share]);
  return (
    <span
      ref={ref}
      className="upload-placeholder-bar"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(share * 100)}
      aria-valuetext={text}
    >
      <span className="upload-placeholder-fill" />
    </span>
  );
}
