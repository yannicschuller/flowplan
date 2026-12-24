"use client";
// Versions of an uploaded file (#1659, modules/file-versions/file-versions.ts): every menu and
// viewer calls openFileVersions ("Versionen …") or uploadFileVersion ("Neue
// Version hochladen …", modules/files/ui/file-version-requests.ts); the host,
// mounted once in the workspace, shows the file picker and the dialogs
// (modules/file-versions/ui/file-versions-dialog.tsx), which load on first use.
import { useEffect, useRef, useState } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { fileFamily } from "@/modules/files/file-kinds";
import { FILE_VERSIONS_EVENT, type FileVersionsRequest, type VersionedFile } from "@/modules/files/ui/file-version-requests";

export { openFileVersions, uploadFileVersion, type VersionedFile } from "@/modules/files/ui/file-version-requests";

const FileVersionsDialog = dynamic(() => import("./file-versions-dialog").then((m) => ({ default: m.FileVersionsDialog })), { ssr: false });
const NewVersionDialog = dynamic(() => import("./file-versions-dialog").then((m) => ({ default: m.NewVersionDialog })), { ssr: false });

// What the picker offers first; the server decides (modules/files/file-kinds.ts).
export function acceptedFor(file: VersionedFile) {
  const family = fileFamily({ name: file.name, mime: file.mime ?? "" });
  if (family === "image" || /\.(png|jpe?g|gif|webp|avif|heic)$/i.test(file.name)) return "image/*";
  if (family === "pdf" || /\.pdf$/i.test(file.name)) return "application/pdf,.pdf";
  return undefined;
}

export function FileVersionsHost() {
  const input = useRef<HTMLInputElement>(null);
  const waiting = useRef<VersionedFile | null>(null);
  const [list, setList] = useState<VersionedFile | null>(null);
  const [upload, setUpload] = useState<{ file: VersionedFile; chosen: File } | null>(null);
  const pick = (file: VersionedFile) => {
    const el = input.current;
    if (!el) return;
    waiting.current = file;
    el.value = "";
    el.accept = acceptedFor(file) ?? "";
    el.click();
  };
  const pickRef = useRef(pick);
  pickRef.current = pick;
  useEffect(() => {
    const show = (event: Event) => {
      const { file, upload: now } = (event as CustomEvent<FileVersionsRequest>).detail;
      if (now) pickRef.current(file);
      else setList(file);
    };
    window.addEventListener(FILE_VERSIONS_EVENT, show);
    return () => window.removeEventListener(FILE_VERSIONS_EVENT, show);
  }, []);
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        data-testid="file-version-input"
        onChange={(e) => {
          const chosen = e.target.files?.[0];
          if (chosen && waiting.current) setUpload({ file: waiting.current, chosen });
          waiting.current = null;
          e.target.value = "";
        }}
      />
      {list && <FileVersionsDialog key={list.id} file={list} onUpload={() => pick(list)} onClose={() => setList(null)} />}
      {upload && <NewVersionDialog file={upload.file} chosen={upload.chosen} quiet={!!list} onClose={() => setUpload(null)} />}
    </>
  );
}
