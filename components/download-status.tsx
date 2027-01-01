"use client";
// What a viewer says while its file is on its way: the sentence as ever, and
// once that takes a moment and the size is known, the bar and "43 MB of
// 100 MB". After it arrived: that the file is being read. Without a total
// (a PDF in pieces: nobody knows how much its first page takes) what has
// arrived so far.
import "@/app/download-status.css";
import { useEffect, useState } from "react";
import type { Progress } from "@/lib/progress-fetch";
import { sizeText } from "@/lib/size-text";
import { useT } from "./i18n";
import { UploadBar } from "./upload-bar";

const BAR_AFTER_MS = 500;

export function DownloadStatus({ className, progress, loading, reading }: { className: string; progress: Progress | null; loading: string; reading: string }) {
  const t = useT();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), BAR_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  const shown = slow && !!progress && progress.total > 0;
  const soFar = slow && !!progress && !progress.total && progress.loaded > 0 ? sizeText(progress.loaded) : "";
  const arrived = shown && progress.loaded >= progress.total;
  const amount = shown ? t(`${sizeText(progress.loaded)} von ${sizeText(progress.total)}`, `${sizeText(progress.loaded)} of ${sizeText(progress.total)}`) : "";
  return (
    <div className={`${className} download-status`} role="status">
      <span>{arrived ? reading : loading}</span>
      {shown && !arrived && (
        <>
          <UploadBar share={progress.loaded / progress.total} label={loading} text={amount} />
          {/* Not read out again and again: the bar has it. */}
          <span className="download-status-count" aria-hidden="true">
            {amount}
          </span>
        </>
      )}
      {soFar && (
        <span className="download-status-count" aria-hidden="true">
          {t(`${soFar} geladen`, `${soFar} loaded`)}
        </span>
      )}
    </div>
  );
}
