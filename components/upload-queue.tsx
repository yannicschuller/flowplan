"use client";
// The files of a chat message and of a comment on their way up
// (lib/upload-queue.ts): a chip each with its name, its share and an X that
// ends the upload; a refused one says why and can be sent again.
import "@/app/upload-queue.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowClockwise, Paperclip, WarningCircle, X } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/lib/locale-tag";
import type { Watch } from "@/lib/progress-fetch";
import { uploadQueue, type QueuedUpload } from "@/lib/upload-queue";
import { focusSoon } from "./focus-after";
import { useT } from "./i18n";
import { usingKeyboard } from "./input-modality";
import { UploadBar } from "./upload-bar";
import { uploadReason } from "./upload-file";

export function useUploadQueue<T>(send: (file: File, watch: Watch) => Promise<T>, onStored: (stored: T, file: File) => void) {
  const [items, setItems] = useState<readonly QueuedUpload[]>([]);
  const calls = useRef({ send, onStored });
  calls.current = { send, onStored };
  const queue = useMemo(
    () =>
      uploadQueue<T>({
        send: (file, watch) => calls.current.send(file, watch),
        onStored: (stored, file) => calls.current.onStored(stored, file),
        onChange: setItems,
        explain: uploadReason,
      }),
    [],
  );
  // The message is gone, and with it the files nobody would see.
  useEffect(() => () => queue.cancelAll(), [queue]);
  return { queue, items };
}

const percent = (share: number) => new Intl.NumberFormat(LOCALE_TAG, { style: "percent", maximumFractionDigits: 0 }).format(share);

// `back`: what has the focus once a chip pressed by keyboard is gone.
export function QueuedUploads({ items, onCancel, onAgain, back }: { items: readonly QueuedUpload[]; onCancel: (key: number) => void; onAgain: (key: number) => void; back: () => Element | null | undefined }) {
  const t = useT();
  return items.map((item) => {
    const share = item.size > 0 ? Math.min(1, item.loaded / item.size) : 0;
    const failed = item.state === "failed";
    const drop = failed ? t(`${item.name} entfernen`, `Remove ${item.name}`) : t(`Hochladen von „${item.name}“ abbrechen`, `Cancel uploading “${item.name}”`);
    return (
      <li key={item.key} className="queued-upload" data-state={item.state}>
        {failed ? <WarningCircle size={14} aria-hidden="true" /> : <Paperclip size={12} aria-hidden="true" />}
        <span className="queued-upload-name" title={item.name}>
          {item.name}
        </span>
        {item.state === "uploading" && (
          <>
            <UploadBar share={share} label={t(`Hochladen von „${item.name}“`, `Uploading “${item.name}”`)} text={percent(share)} />
            <span className="upload-placeholder-status" aria-hidden="true">
              {percent(share)}
            </span>
          </>
        )}
        {item.state === "waiting" && <span className="upload-placeholder-status">{t("Wartet", "Waiting")}</span>}
        <button
          type="button"
          className="icon-button"
          aria-label={drop}
          title={drop}
          onClick={() => {
            onCancel(item.key);
            if (usingKeyboard()) focusSoon(back);
          }}
        >
          <X size={12} />
        </button>
        {failed && (
          <span className="queued-upload-error" role="alert">
            {item.error}
          </span>
        )}
        {failed && item.again && (
          <button type="button" className="text-button" onClick={() => onAgain(item.key)}>
            <ArrowClockwise size={12} aria-hidden="true" /> {t("Erneut versuchen", "Try again")}
          </button>
        )}
      </li>
    );
  });
}
