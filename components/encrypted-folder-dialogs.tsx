"use client";
// The previews and the versions of files in an encrypted folder (#1662,
// components/encrypted-folder.tsx), from what this device decrypted.
import "@/app/file-versions.css";
import { useCallback, useEffect, useState } from "react";
import { ArrowCounterClockwise, DownloadSimple, Trash, UploadSimple } from "@phosphor-icons/react";
import { useLocale, useT } from "./i18n";
import { api, Modal, reportError } from "./ui";
import { Button, IconButton } from "./ui-kit";
import { confirmDanger } from "./confirm-dialog";
import { readSecretFile, restoreSecretVersion, saveBlob, versionMeta } from "./encrypted-files";
import { versionLimitsText } from "./file-versions-dialog";
import { ImagesViewer } from "./image-viewer";
import { ListSkeleton } from "./skeleton";
import { showToast } from "./toast";
import { formatDateTime } from "@/lib/clock";
import type { SecretFile } from "@/lib/encrypted-folder";
import type { FileVersion, FileVersions } from "@/lib/file-versions";
import { folderChanged, FOLDER_CHANGED_EVENT } from "@/lib/folder-client";
import { localeTag } from "@/lib/i18n";
import { idempotencyHeaders } from "@/lib/idempotency-key";
import { serverMessage } from "@/lib/server-message";
import { sizeText } from "@/lib/size-text";

export type Preview = { name: string } & ({ kind: "image"; url: string; mime: string } | { kind: "video" | "audio"; url: string } | { kind: "text"; text: string });

export function SecretPreview({ preview, onClose }: { preview: Preview; onClose: () => void }) {
  const url = "url" in preview ? preview.url : null;
  // Kept in the browser only while it is shown.
  useEffect(() => {
    if (!url) return;
    return () => {
      // After React's strict mode has mounted it twice.
      setTimeout(() => !document.querySelector(`[src="${CSS.escape(url)}"]`) && URL.revokeObjectURL(url), 1000);
    };
  }, [url]);
  if (preview.kind === "image") return <ImagesViewer images={[{ src: preview.url, alt: preview.name, mime: preview.mime }]} index={0} onClose={onClose} />;
  return (
    <Modal open onClose={onClose} title={preview.name}>
      <div className="secret-preview">
        {preview.kind === "text" ? (
          <pre tabIndex={0}>{preview.text}</pre>
        ) : preview.kind === "video" ? (
          <video src={preview.url} controls autoPlay playsInline />
        ) : (
          <audio src={preview.url} controls autoPlay />
        )}
      </div>
    </Modal>
  );
}

type Shown = FileVersion & { plainSize: number | null };
export function SecretVersionsDialog({ file, folderId, spaceId, canEdit, onUpload, onClose }: { file: SecretFile; folderId: string; spaceId: string; canEdit: boolean; onUpload: (version: number) => void; onClose: () => void }) {
  const t = useT();
  const tag = localeTag(useLocale());
  const [data, setData] = useState<(Omit<FileVersions, "versions"> & { versions: Shown[] }) | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const found = await api<FileVersions>(`/api/files/${file.id}/versions`);
      const versions = await Promise.all(
        found.versions.map(async (v): Promise<Shown> => ({ ...v, plainSize: v.cipher ? await versionMeta(spaceId, file.id, v.cipher).then((m) => Number(m.size) || 0, () => null) : null })),
      );
      setData({ ...found, versions });
      setError("");
    } catch (e) {
      setError(serverMessage((e as Error).message));
    }
  }, [file.id, spaceId]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    const changed = (e: Event) => (e as CustomEvent<string[]>).detail.includes(folderId) && void load();
    window.addEventListener(FOLDER_CHANGED_EVENT, changed);
    return () => window.removeEventListener(FOLDER_CHANGED_EVENT, changed);
  }, [folderId, load]);
  async function change(version: Shown, run: () => Promise<void>) {
    if (busy) return;
    setBusy(version.id);
    setError("");
    try {
      await run();
    } catch (e) {
      await load();
      setError(serverMessage((e as Error).message) || t("Das hat nicht geklappt.", "That didn't work."));
    } finally {
      setBusy(null);
    }
  }
  const restore = (version: Shown) =>
    change(version, async () => {
      await restoreSecretVersion(spaceId, folderId, file, { id: version.id!, cipher: version.cipher! }, data!.version);
      folderChanged(folderId);
      showToast({ text: t(`Version ${version.version} wiederhergestellt.`, `Version ${version.version} restored.`), tone: "info" });
    });
  const remove = (version: Shown) =>
    change(version, async () => {
      if (!(await confirmDanger(t(`Version ${version.version} endgültig löschen?`, `Delete version ${version.version} for good?`), t("Löschen", "Delete")))) return;
      const answer = await fetch(`/api/files/${file.id}/versions/${version.id}`, { method: "DELETE", credentials: "same-origin", headers: idempotencyHeaders() });
      if (!answer.ok) throw new Error(((await answer.json().catch(() => null)) as { error?: string } | null)?.error || "");
      await load();
    });
  const download = async (version: Shown) => {
    try {
      saveBlob(new Blob([await readSecretFile(spaceId, file.id, { versionId: version.id })], { type: "application/octet-stream" }), file.name);
    } catch (e) {
      reportError(e);
    }
  };
  const at = (value: string) => formatDateTime(new Date(`${value.replace(" ", "T")}${/Z$/.test(value) ? "" : "Z"}`), tag);
  const changes = canEdit && !!data?.canChange;
  return (
    <Modal
      open
      onClose={onClose}
      title={t("Versionen", "Versions")}
      subtitle={file.name}
      actions={
        canEdit && (
          <Button variant="primary" icon={<UploadSimple aria-hidden />} disabled={!changes || !!busy} onClick={() => onUpload(data!.version)}>
            {t("Neue Version hochladen …", "Upload new version …")}
          </Button>
        )
      }
    >
      <div className="file-versions">
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
        {!data && !error && <ListSkeleton rows={3} />}
        {data && (
          <>
            <ol className="file-version-list" aria-label={t("Versionen, neueste zuerst", "Versions, newest first")}>
              {data.versions.map((version) => {
                const label = t(`Version ${version.version}`, `Version ${version.version}`);
                const readable = version.plainSize !== null;
                return (
                  <li key={version.id ?? "current"} className="file-version" aria-current={version.id ? undefined : "true"} aria-busy={(!!busy && busy === version.id) || undefined}>
                    <span className="file-version-text">
                      <span className="file-version-head">
                        <strong>{label}</strong>
                        {!version.id && <span className="file-version-badge">{t("Aktuell", "Current||version")}</span>}
                      </span>
                      <span className="file-version-meta">{[at(version.createdAt), version.createdBy?.name, readable ? sizeText(version.plainSize!) : t("Nicht lesbar", "Not readable")].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className="file-version-actions">
                      <IconButton size="sm" icon={<DownloadSimple aria-hidden />} label={t(`${label} herunterladen`, `Download ${label}`)} disabled={!readable} onClick={() => void download(version)} />
                      {version.id && changes && (
                        <>
                          <IconButton size="sm" icon={<ArrowCounterClockwise aria-hidden />} label={t(`${label} wiederherstellen`, `Restore ${label}`)} disabled={!!busy || !readable} onClick={() => void restore(version)} />
                          <IconButton size="sm" icon={<Trash aria-hidden />} label={t(`${label} löschen`, `Delete ${label}`)} disabled={!!busy} onClick={() => void remove(version)} />
                        </>
                      )}
                    </span>
                  </li>
                );
              })}
            </ol>
            <p className="muted file-versions-note">
              {versionLimitsText(data.limits, t)} {t("Wiederherstellen erstellt eine neue Version, es geht nichts verloren.", "Restoring makes a new version, nothing gets lost.")}
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}
