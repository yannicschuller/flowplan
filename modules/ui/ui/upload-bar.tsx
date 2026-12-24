"use client";
// The progress of one upload. The bar's share as a custom property: no style
// attribute (CSP). `className`: its place in the caller's layout.

export function UploadBar({ share, label, text, className = "" }: { share: number; label: string; text: string; className?: string }) {
  return (
    <span
      ref={(bar) => bar?.style.setProperty("--upload-share", String(share))}
      className={`upload-placeholder-bar ${className}`}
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
