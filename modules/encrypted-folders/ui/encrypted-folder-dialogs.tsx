"use client";
// The previews and the versions of files in an encrypted folder (#1662,
// modules/encrypted-folders/ui/encrypted-folder.tsx), from what this device decrypted.
import { useCallback, useState } from "react";
import { z } from "zod";
import { ArrowCounterClockwise, DownloadSimple, Trash, UploadSimple } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { api, Modal, reportError } from "@/modules/ui/ui/ui";
import { Button, IconButton } from "@/modules/ui/ui/ui-kit";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { errorMessage } from "@/modules/platform/error-message";
import { readSecretFile, restoreSecretVersion, saveBlob, versionMeta } from "./encrypted-files";
import { BADGE, BODY, QUIET, ROW, versionLimitsText } from "@/modules/file-versions/ui/file-versions-dialog";
import { ImagesViewer } from "@/modules/editor-kit/ui/image-viewer";
import { ListSkeleton } from "@/modules/ui/ui/skeleton";
import { showToast } from "@/modules/ui/ui/toast";
import { formatDateTime } from "@/modules/ui/clock";
import type { SecretFile } from "@/modules/encrypted-folders/encrypted-folder";
import type { FileVersion, FileVersions } from "@/modules/file-versions/file-versions";
import { folderChanged, FOLDER_CHANGED_EVENT } from "@/modules/folders/folder-client";
import { localeTag } from "@/modules/i18n/i18n";
import { idempotencyHeaders } from "@/modules/platform/idempotency-key";
import { serverMessage } from "@/modules/i18n/server-message";
import { sizeText } from "@/modules/shared/size-text";

export type Preview = { name: string } & ({ kind: "image" | "video" | "audio"; blob: Blob } | { kind: "text"; text: string });

export function SecretPreview({ preview, onClose }: { preview: Preview; onClose: () => void }) {
  const blob = preview.kind === "text" ? null : preview.blob;
  // The address of what was decrypted lives only while it plays.
  const play = useCallback(
    (media: HTMLMediaElement | null) => {
      if (!media || !blob) return;
      const url = URL.createObjectURL(blob);
      media.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [blob],
  );
  if (preview.kind === "image") return <PicturePreview blob={preview.blob} name={preview.name} onClose={onClose} />;
  return (
    <Modal open onClose={onClose} title={preview.name}>
      <div className="display-grid justify-items-center">
        {preview.kind === "text" ? (
          <pre className="m-0 max-h-half-screen w-full overflow-auto text-md whitespace-pre-wrap wrap-anywhere" role="region" aria-label={preview.name} tabIndex={0}>
            {preview.text}
          </pre>
        ) : preview.kind === "video" ? (
          <video ref={play} className="max-h-half-screen max-w-full" aria-label={preview.name} controls autoPlay playsInline />
        ) : (
          <audio ref={play} className="w-full" aria-label={preview.name} controls autoPlay />
        )}
      </div>
    </Modal>
  );
}

// Its address lives only while the picture is shown.
function PicturePreview({ blob, name, onClose }: { blob: Blob; name: string; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useSubscription(() => {
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  return url && <ImagesViewer images={[{ src: url, alt: name }]} index={0} onClose={onClose} />;
}

const unreadable = () => null;
// What this device read of a version; null when its keys do not open it.
type Shown = FileVersion & { plainSize: number | null };
const refusal = z.object({ error: z.string() });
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
        found.versions.map(async (v): Promise<Shown> => ({ ...v, plainSize: v.cipher ? await versionMeta(spaceId, file.id, v.cipher).then((m) => Number(m.size) || 0, unreadable) : null })),
      );
      setData({ ...found, versions });
      setError("");
    } catch (e) {
      setError(serverMessage(errorMessage(e)) ?? "");
    }
  }, [file.id, spaceId]);
  useAbortableTask(load, { onError: reportError });
  useWindowListener(FOLDER_CHANGED_EVENT, (e: CustomEventInit<string[]>) => {
    if (e.detail?.includes(folderId)) load().catch(reportError);
  });
  async function change(version: Shown, run: () => Promise<void>) {
    if (busy) return;
    setBusy(version.id);
    setError("");
    try {
      await run();
    } catch (e) {
      await load();
      setError(serverMessage(errorMessage(e)) || t("Das hat nicht geklappt.", "That didn't work."));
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
      if (!answer.ok) {
        const body: unknown = await answer.json().catch(() => console.warn("Deleting a version got no readable answer"));
        throw new Error(refusal.safeParse(body).data?.error ?? "");
      }
      await load();
    });
  const download = async (version: Shown) => {
    try {
      saveBlob(new Blob([await readSecretFile(spaceId, file.id, { versionId: version.id })], { type: "application/octet-stream" }), file.name);
    } catch (e) {
      reportError(e);
    }
  };
  const at = (value: string) => formatDateTime(new Date(`${value.replace(" ", "T")}${value.endsWith("Z") ? "" : "Z"}`), tag);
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
      <div className={BODY}>
        {error && (
          <p role="alert" className="field-error m-0">
            {error}
          </p>
        )}
        {!data && !error && <ListSkeleton rows={3} />}
        {data && (
          <>
            <ol className="m-0 p-0 list-none" aria-label={t("Versionen, neueste zuerst", "Versions, newest first")}>
              {data.versions.map((version) => {
                const label = t(`Version ${version.version}`, `Version ${version.version}`);
                const readable = version.plainSize !== null;
                return (
                  <li key={version.id ?? "current"} className={`file-version group/version ${ROW} aria-busy:opacity-60`} aria-current={version.id ? undefined : "true"} aria-busy={(!!busy && busy === version.id) || undefined}>
                    <span className="display-grid min-w-0 flex-[1_1_12.5rem] gap-0.5">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <strong className="text-md font-semibold">{label}</strong>
                        {!version.id && <span className={BADGE}>{t("Aktuell", "Current||version")}</span>}
                      </span>
                      <span className="text-md text-muted-foreground wrap-anywhere">{[at(version.createdAt), version.createdBy?.name, readable ? sizeText(version.plainSize!) : t("Nicht lesbar", "Not readable")].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className="flex items-center gap-1 mouse-only:opacity-0 mouse-only:group-hover/version:opacity-100 mouse-only:group-focus-within/version:opacity-100">
                      <IconButton size="sm" icon={<DownloadSimple aria-hidden />} label={t(`${label} herunterladen`, `Download ${label}`)} disabled={!readable} onClick={() => { download(version).catch(reportError); }} />
                      {version.id && changes && (
                        <>
                          <IconButton size="sm" icon={<ArrowCounterClockwise aria-hidden />} label={t(`${label} wiederherstellen`, `Restore ${label}`)} disabled={!!busy || !readable} onClick={() => { restore(version).catch(reportError); }} />
                          <IconButton size="sm" icon={<Trash aria-hidden />} label={t(`${label} löschen`, `Delete ${label}`)} disabled={!!busy} onClick={() => { remove(version).catch(reportError); }} />
                        </>
                      )}
                    </span>
                  </li>
                );
              })}
            </ol>
            <p className={QUIET}>
              {versionLimitsText(data.limits, t)} {t("Wiederherstellen legt eine neue Version an, es geht nichts verloren.", "Restoring makes a new version, nothing gets lost.")}
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}
