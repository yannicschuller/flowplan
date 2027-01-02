"use client";
// Draws uploads that take a moment (lib/upload-lines.ts): name, bar, "37 % ·
// 12 MB of 48 MB" and an X, as in the panel for files uploaded into a space
// (components/file-page-uploads.tsx).
import "@/app/upload-lines.css";
import { useMemo, useSyncExternalStore } from "react";
import { X } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { sizeText } from "@/lib/size-text";
import { uploadLines, type UploadLineStore } from "@/lib/upload-lines";
import { useAnnounced } from "./focus-after";
import { useT } from "./i18n";
import { UploadBar } from "./upload-bar";

// Uploads of one place. They go on when it closes (a cell of a table); a
// dialog whose "Cancel" means them as well calls cancelAll().
export const useUploadLines = () => useMemo(() => uploadLines(), []);

// Uploads without a place of their own on the page (a picture for a
// whiteboard, a PDF for a notebook): at the window's corner, beside the other
// uploads (.upload-panels, components/workspace-app.tsx).
export const trayUploads = uploadLines();
export function UploadTray({ of: store = trayUploads }: { of?: UploadLineStore }) {
  const t = useT();
  const lines = useSyncExternalStore(store.subscribe, store.get, () => none);
  return (
    <section hidden={!lines.length} className="file-page-uploads" aria-label={t("Hochladen", "Uploading")}>
      <UploadLines of={store} />
    </section>
  );
}

const none: ReturnType<UploadLineStore["get"]> = [];
export function UploadLines({ of: store }: { of: UploadLineStore }) {
  const t = useT();
  const lines = useSyncExternalStore(store.subscribe, store.get, () => none);
  useAnnounced(lines.length ? t(`Hochladen von „${lines[lines.length - 1].name}“`, `Uploading “${lines[lines.length - 1].name}”`) : "");
  if (!lines.length) return null;
  const percent = (share: number) => new Intl.NumberFormat(LOCALE_TAG, { style: "percent", maximumFractionDigits: 0 }).format(share);
  return (
    <ul className="upload-lines">
      {lines.map((line) => {
        const share = line.total > 0 ? Math.min(1, line.loaded / line.total) : 0;
        const amount = t(`${sizeText(line.loaded)} von ${sizeText(line.total)}`, `${sizeText(line.loaded)} of ${sizeText(line.total)}`);
        const cancel = t(`Hochladen von „${line.name}“ abbrechen`, `Cancel uploading “${line.name}”`);
        return (
          <li key={line.key} className="file-page-upload">
            <span className="upload-placeholder-name" title={line.name}>
              {line.name}
            </span>
            <UploadBar share={share} label={t(`Hochladen von „${line.name}“`, `Uploading “${line.name}”`)} text={`${percent(share)} – ${amount}`} />
            <span className="upload-placeholder-status">{`${percent(share)} · ${amount}`}</span>
            {/* Everything is there: the server has it, nothing to call back. */}
            <button type="button" className="upload-placeholder-cancel" disabled={share >= 1} aria-label={cancel} title={cancel} onClick={line.cancel}>
              <X size={14} aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
