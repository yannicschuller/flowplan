"use client";
// The dialogs of a file's versions (#1659), loaded by their host
// (modules/file-versions/ui/file-versions.tsx) and the folder upload
// (modules/files/ui/file-page-uploads.tsx): the list with preview, download,
// restore and delete; a new version on its way up, asked about first when
// something stays behind (annotations, the earlier content without
// versions, other pages that show the file); and the question for files
// whose name a folder already has.
import { useCallback, useRef, useState } from "react";
import { z } from "zod";
import { ArrowCounterClockwise, DownloadSimple, Eye, Info, Trash, UploadSimple } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { api, endedSession, Modal, reportError } from "@/modules/ui/ui/ui";
import { Button, IconButton } from "@/modules/ui/ui/ui-kit";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { fileViewerProps } from "@/modules/files/file-viewer-props";
import { fileImageProps } from "@/modules/databases/ui/file-image-viewer";
import { fileReplaced, useFileContent, type FileReplaced } from "@/modules/ui/ui/file-content";
import { UploadBar } from "@/modules/ui/ui/upload-bar";
import { useEventListener } from "@/modules/ui/ui/browser-effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { errorMessage } from "@/modules/platform/error-message";
import { VIEWER_CLOSED_EVENT } from "@/modules/ui/ui/use-viewer-entry";
import { openFileVersions, type VersionedFile } from "@/modules/files/ui/file-version-requests";
import { ListSkeleton } from "@/modules/ui/ui/skeleton";
import { showToast } from "@/modules/ui/ui/toast";
import { formatDateTime } from "@/modules/ui/clock";
import { sameFileKind } from "@/modules/files/file-kinds";
import type { FileVersion, FileVersions } from "@/modules/file-versions/file-versions";
import type { SameNameChoice, SameNameFile } from "@/modules/shared/same-names";
import { idempotencyHeaders } from "@/modules/platform/idempotency-key";
import { localeTag } from "@/modules/i18n/i18n";
import { serverMessage } from "@/modules/i18n/server-message";
import { sizeText } from "@/modules/shared/size-text";
import { isCancelled, sendWithProgress } from "@/modules/ui/upload-progress";

// The upload's answer (modules/file-versions/file-versions.ts, Replaced).
const replacedFile = z.object({
  id: z.string(),
  url: z.string(),
  name: z.string(),
  version: z.number(),
  unchanged: z.boolean().optional(),
  placeholder: z.object({ w: z.number(), h: z.number(), hash: z.string().optional() }).optional(),
});

type T = (de: string, en: string) => string;
const failure = (message: string | undefined, t: T) => serverMessage(message) || t("Das hat nicht geklappt.", "That didn't work.");
const refusal = z.object({ error: z.string() });

export const BODY = "display-grid gap-3 min-w-0";
export const QUIET = "m-0 text-md text-muted-foreground";
const NOTES = "m-0 display-grid gap-2 p-0 text-md text-secondary-text list-none";
export const ROW = "flex flex-wrap items-center justify-between gap-x-3 gap-y-1 min-w-0 py-2 border-b border-border last:border-b-0";
export const BADGE = "rounded-(--radius-xs) bg-secondary px-1.5 text-sm text-muted-foreground";
// A row, not the global column of a form's label.
const CHOICE = "m-0 inline-flex min-h-7 flex-row items-center gap-2 text-md text-foreground pointer-coarse:min-h-11";
const CHOICE_INPUT = "m-0 w-auto";

// How long earlier versions stay, in one sentence.
export function versionLimitsText({ max, days }: FileVersions["limits"], t: T) {
  if (!max) return t("Frühere Versionen werden hier nicht aufgehoben.", "Earlier versions are not kept here.");
  const many = max === 1 ? t("Nur die letzte frühere Version wird aufgehoben.", "Only the last earlier version is kept.") : t(`Höchstens ${max} frühere Versionen werden aufgehoben.`, `At most ${max} earlier versions are kept.`);
  const long = !days ? "" : days === 1 ? t("Nach einem Tag werden sie gelöscht.", "They are deleted after one day.") : t(`Nach ${days} Tagen werden sie gelöscht.`, `They are deleted after ${days} days.`);
  return [many, long].filter(Boolean).join(" ");
}
const linkedText = (pages: number, t: T) =>
  pages === 1 ? t("Eine weitere Seite zeigt diese Datei und zeigt dann auch die neue Version.", "One more page shows this file and then shows the new version too.") : t(`${pages} weitere Seiten zeigen diese Datei und zeigen dann auch die neue Version.`, `${pages} more pages show this file and then show the new version too.`);
const annotatedText = (t: T) =>
  t("Die Anmerkungen bleiben bei der bisherigen Version. Die neue beginnt ohne; stellst du die bisherige wieder her, sind sie wieder da.", "The annotations stay with the version so far. The new one starts without them; when you restore the earlier one, they are back.");

const kindOf = (mime: string) => (mime.startsWith("image/") ? "image" : mime === "application/pdf" ? "pdf" : mime.startsWith("video/") ? "video" : mime.startsWith("audio/") ? "audio" : "other");
// The attributes that open a version in the viewer of its kind; null when
// there is none (it can be downloaded).
function previewProps(version: FileVersion) {
  const props = { ...fileViewerProps({ name: version.name, kind: kindOf(version.mime) }), ...fileImageProps(version.mime) };
  const shown = Object.values(props).some((value) => value !== undefined) || ["video", "audio"].includes(kindOf(version.mime));
  return shown ? props : null;
}

export function FileVersionsDialog({ file, onUpload, onClose }: { file: VersionedFile; onUpload: () => void; onClose: () => void }) {
  const t = useT();
  const tag = localeTag(useLocale());
  const [data, setData] = useState<FileVersions | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  // A viewer over the page (a PDF, a document): the dialog waits behind it.
  const [away, setAway] = useState(false);
  const load = useCallback(async () => {
    try {
      setData(await api<FileVersions>(`/api/files/${file.id}/versions`));
      setError("");
    } catch (e) {
      setError(errorMessage(e) ?? "");
    }
  }, [file.id]);
  useAbortableTask(load, { revision: useFileContent(`/api/files/${file.id}`), onError: reportError });
  useEventListener(away ? globalThis.window : null, VIEWER_CLOSED_EVENT, () => setAway(false));
  async function change(version: FileVersion, run: () => Promise<void>) {
    if (busy) return;
    setBusy(version.id);
    setError("");
    try {
      await run();
    } catch (e) {
      setError(failure(errorMessage(e), t));
      await load();
    } finally {
      setBusy(null);
    }
  }
  const restore = (version: FileVersion) =>
    change(version, async () => {
      const answer = await api<FileReplaced>(`/api/files/${file.id}/versions/${version.id}/restore`, { expectedVersion: data!.version });
      fileReplaced(answer);
      showToast({ text: t(`Version ${version.version} wiederhergestellt.`, `Version ${version.version} restored.`), tone: "info" });
    });
  const remove = (version: FileVersion) =>
    change(version, async () => {
      if (!(await confirmDanger(t(`Version ${version.version} endgültig löschen?`, `Delete version ${version.version} for good?`), t("Löschen", "Delete")))) return;
      const answer = await fetch(`/api/files/${file.id}/versions/${version.id}`, { method: "DELETE", credentials: "same-origin", headers: idempotencyHeaders() });
      if (!answer.ok) {
        const body: unknown = await answer.json().catch(() => console.warn("Deleting a version got no readable answer"));
        throw new Error(refusal.safeParse(body).data?.error ?? "");
      }
      await load();
    });
  const name = data?.name ?? file.name;
  const at = (value: string) => formatDateTime(new Date(`${value.replace(" ", "T")}${value.endsWith("Z") ? "" : "Z"}`), tag);
  return (
    <Modal
      open={!away}
      onClose={onClose}
      title={t("Versionen", "Versions")}
      subtitle={name}
      actions={
        <Button variant="primary" icon={<UploadSimple aria-hidden />} disabled={!data?.canChange || !!busy} onClick={onUpload}>
          {t("Neue Version hochladen …", "Upload new version …")}
        </Button>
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
            {!data.canChange && <p className={QUIET}>{t("Die Seite ist schreibgeschützt. Ansehen und herunterladen geht, ändern nicht.", "The page is read-only. You can view and download, but not change anything.")}</p>}
            <ol className="m-0 p-0 list-none" aria-label={t("Versionen, neueste zuerst", "Versions, newest first")}>
              {data.versions.map((version) => {
                const label = t(`Version ${version.version}`, `Version ${version.version}`);
                const preview = previewProps(version);
                return (
                  <li key={version.id ?? "current"} className={`file-version group/version ${ROW} aria-busy:opacity-60`} aria-current={version.id ? undefined : "true"} aria-busy={(!!busy && busy === version.id) || undefined}>
                    <span className="display-grid min-w-0 flex-[1_1_12.5rem] gap-0.5">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <strong className="text-md font-semibold">{label}</strong>
                        {!version.id && <span className={BADGE}>{t("Aktuell", "Current||version")}</span>}
                        {version.annotated && <span className={BADGE}>{t("Mit Anmerkungen", "Annotated")}</span>}
                      </span>
                      <span className="text-md text-muted-foreground wrap-anywhere">{[at(version.createdAt), version.sentBy !== undefined ? (version.sentBy ? t(`geschickt von ${version.sentBy}`, `sent by ${version.sentBy}`) : t("über einen Link geschickt", "sent through a link")) : version.createdBy?.name, sizeText(version.size)].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className="flex items-center gap-1 mouse-only:opacity-0 mouse-only:group-hover/version:opacity-100 mouse-only:group-focus-within/version:opacity-100">
                      {preview && (
                        <a
                          className="ui-icon-button ui-size-sm"
                          href={version.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={t("Ansehen", "View||action")}
                          aria-label={t(`${label} ansehen`, `View ${label}`)}
                          {...preview}
                          onClick={(e) => {
                            // Taken by a viewer (it hears the click first).
                            // Pictures open inside this dialog.
                            if (e.defaultPrevented && kindOf(version.mime) !== "image") setAway(true);
                          }}
                        >
                          <Eye aria-hidden />
                        </a>
                      )}
                      <a className="ui-icon-button ui-size-sm" href={version.url} download={version.name} title={t("Herunterladen", "Download")} aria-label={t(`${label} herunterladen`, `Download ${label}`)}>
                        <DownloadSimple aria-hidden />
                      </a>
                      {version.id && data.canChange && (
                        <>
                          <IconButton size="sm" icon={<ArrowCounterClockwise aria-hidden />} label={t(`${label} wiederherstellen`, `Restore ${label}`)} disabled={!!busy} onClick={() => { restore(version).catch(reportError); }} />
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

// `quiet`: the list is open behind it and shows the result.
export function NewVersionDialog({ file, chosen, quiet, onClose }: { file: VersionedFile; chosen: File; quiet: boolean; onClose: () => void }) {
  const t = useT();
  const [state, setState] = useState<"checking" | "ask" | "sending" | "failed">("checking");
  const [info, setInfo] = useState<FileVersions | null>(null);
  const [progress, setProgress] = useState({ loaded: 0, total: chosen.size });
  const [error, setError] = useState("");
  const request = useRef<{ cancel(): void } | null>(null);
  const started = useRef(false);
  // Closed while the file was still being checked: nothing is sent any more.
  const cancelled = useRef(false);
  const annotated = !!info?.versions[0]?.annotated;
  async function send() {
    setState("sending");
    setError("");
    setProgress({ loaded: 0, total: chosen.size });
    const form = new FormData();
    form.set("purpose", "version");
    form.set("fileId", file.id);
    form.set("file", chosen);
    const upload = sendWithProgress("/api/upload", form, {
      headers: idempotencyHeaders(),
      size: chosen.size,
      onProgress: setProgress,
      onStatus: (status) => endedSession("/api/upload", status),
    });
    request.current = upload;
    try {
      const answer = replacedFile.parse(await upload.done);
      if (!answer.unchanged) fileReplaced(answer);
      showToast({
        text: answer.unchanged ? t(`„${answer.name}“ hat schon genau diesen Inhalt.`, `“${answer.name}” already has exactly this content.`) : t(`Neue Version von „${answer.name}“ gespeichert.`, `New version of “${answer.name}” saved.`),
        tone: "info",
        action: quiet || answer.unchanged ? undefined : { label: t("Versionen", "Versions"), run: () => openFileVersions(file) },
      });
      onClose();
    } catch (e) {
      if (isCancelled(e)) return onClose();
      setError(failure(errorMessage(e), t));
      setState("failed");
    }
  }
  // One chosen file, one upload, also under React's strict mode.
  const [begin] = useState(() => async () => {
    if (started.current) return;
    started.current = true;
    try {
      const found = await api<FileVersions>(`/api/files/${file.id}/versions`);
      if (cancelled.current) return;
      setInfo(found);
      if (chosen.type && !sameFileKind(found, { name: chosen.name, mime: chosen.type })) {
        setError(
          t(
            "Eine neue Version muss dieselbe Art von Datei sein, zum Beispiel ein PDF für ein PDF oder ein Bild für ein Bild. Lade die Datei sonst als eigene Datei hoch.",
            "A new version must be the same kind of file, for example a PDF for a PDF or a picture for a picture. Otherwise upload the file as a file of its own.",
          ),
        );
        setState("failed");
        return;
      }
      // Nothing stays behind: straight on.
      if (found.versions[0]?.annotated || !found.limits.max || found.linkedPages) setState("ask");
      else await send();
    } catch (e) {
      setError(failure(errorMessage(e), t));
      setState("failed");
    }
  });
  useAbortableTask(begin, { onError: reportError });
  const sending = state === "sending" || state === "checking";
  const cancel = () => {
    if (state === "sending") return request.current?.cancel();
    cancelled.current = true;
    onClose();
  };
  const share = progress.total > 0 ? Math.min(1, progress.loaded / progress.total) : 0;
  return (
    <Modal
      open
      onClose={cancel}
      title={t("Neue Version hochladen", "Upload new version")}
      subtitle={info?.name ?? file.name}
      actions={
        <>
          <Button onClick={cancel}>{state === "failed" ? t("Schließen", "Close") : t("Abbrechen", "Cancel")}</Button>
          {state === "ask" && (
            <Button variant="primary" onClick={() => { send().catch(reportError); }}>
              {t("Hochladen", "Upload")}
            </Button>
          )}
        </>
      }
    >
      <div className={BODY}>
        <p className="m-0 min-w-0 text-md wrap-anywhere">
          <span>{chosen.name}</span> <span className="text-muted-foreground">{sizeText(chosen.size)}</span>
        </p>
        {state === "ask" && info && (
          <ul className={`file-version-notes ${NOTES}`}>
            {annotated && <Note text={annotatedText(t)} />}
            {!info.limits.max && <Note text={t("Frühere Versionen werden hier nicht aufgehoben: Der bisherige Inhalt ist danach weg.", "Earlier versions are not kept here: the content so far is gone afterwards.")} />}
            {info.linkedPages > 0 && <Note text={linkedText(info.linkedPages, t)} />}
          </ul>
        )}
        {sending && <UploadBar className="block w-full" share={share} label={t(`Hochladen von „${chosen.name}“`, `Uploading “${chosen.name}”`)} text={t(`${sizeText(progress.loaded)} von ${sizeText(progress.total)}`, `${sizeText(progress.loaded)} of ${sizeText(progress.total)}`)} />}
        {error && (
          <p role="alert" className="field-error m-0">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
const Note = ({ text }: { text: string }) => (
  <li className="display-grid grid-cols-[auto_minmax(0,1fr)] gap-2">
    <Info size={16} className="mt-0.5" aria-hidden /> <span>{text}</span>
  </li>
);

// Files for a folder that already has their names: per file (or for all) a
// How many of the files are listed one by one; the rest go by "Für alle".
const LISTED = 200;
export const firstChoice = (file: SameNameFile): SameNameChoice => (file.replaceable ? "version" : "both");
// The question for files whose names are there: for all at once and for each.
// Also in the summary of a whole folder (modules/folders/ui/folder-tree-upload.tsx).
export function SameNameQuestion({ files, choices, limits, onChange }: { files: SameNameFile[]; choices: SameNameChoice[]; limits: FileVersions["limits"]; onChange: (choices: SameNameChoice[]) => void }) {
  const t = useT();
  const several = files.length > 1;
  const all = choices.every((c) => c === "skip") ? "skip" : choices.every((c) => c === "both") ? "both" : files.every((f, i) => choices[i] === firstChoice(f)) ? "version" : null;
  const annotated = files.some((f, i) => f.annotated && choices[i] === "version");
  const some = choices.includes("version");
  const options = (name: string, value: SameNameChoice | null, choose: (choice: SameNameChoice) => void, label: string, replaceable = true) => (
    <span className="flex flex-wrap gap-x-4 gap-y-1" role="radiogroup" aria-label={label}>
      <label className={CHOICE}>
        <input className={CHOICE_INPUT} type="radio" name={name} checked={value === "version"} disabled={!replaceable} onChange={() => choose("version")} />
        {t("Neue Version", "New version")}
      </label>
      <label className={CHOICE}>
        <input className={CHOICE_INPUT} type="radio" name={name} checked={value === "both"} onChange={() => choose("both")} />
        {t("Beide behalten", "Keep both")}
      </label>
      <label className={CHOICE}>
        <input className={CHOICE_INPUT} type="radio" name={name} checked={value === "skip"} onChange={() => choose("skip")} />
        {t("Überspringen", "Skip")}
      </label>
    </span>
  );
  return (
    <div className={BODY}>
      <p className={QUIET}>
        {t(
          "Als neue Version ersetzt sie den Inhalt, Adresse und Links bleiben. Behältst du beide, bekommt die neue eine Nummer.",
          "As a new version it replaces the content, address and links stay. When you keep both, the new one gets a number.",
        )}
      </p>
      {several && (
        <div className={ROW}>
          <strong className="text-md">{t("Für alle", "For all")}</strong>
          {options("same-name-all", all, (choice) => onChange(files.map((f) => (choice === "version" ? firstChoice(f) : choice))), t("Für alle Dateien", "For all files"), files.some((f) => f.replaceable))}
        </div>
      )}
      {several ? (
        <ul className="m-0 p-0 list-none">
          {files.slice(0, LISTED).map((file, i) => (
            <li key={i} className={ROW}>
              <span className="min-w-0 flex-[1_1_10rem] text-md wrap-anywhere" title={file.name}>
                {file.name}
              </span>
              {options(`same-name-${i}`, choices[i], (choice) => onChange(choices.map((c, j) => (j === i ? choice : c))), t(`Für ${file.name}`, `For ${file.name}`), file.replaceable)}
            </li>
          ))}
        </ul>
      ) : (
        <div className={ROW}>{options("same-name-0", choices[0], (choice) => onChange([choice]), t(`Für ${files[0].name}`, `For ${files[0].name}`), files[0].replaceable)}</div>
      )}
      {files.length > LISTED && (
        <p className={QUIET}>{t(`Und ${files.length - LISTED} weitere: Für sie gilt „Für alle“.`, `And ${files.length - LISTED} more: “For all” applies to them.`)}</p>
      )}
      {(annotated || (some && !limits.max)) && (
        <ul className={`file-version-notes ${NOTES}`} role="status">
          {annotated && <Note text={annotatedText(t)} />}
          {some && !limits.max && <Note text={t("Frühere Versionen werden hier nicht aufgehoben: Der bisherige Inhalt ist danach weg.", "Earlier versions are not kept here: the content so far is gone afterwards.")} />}
        </ul>
      )}
    </div>
  );
}

// new version of the one there, or both kept (the new one gets a number).
export function SameNamesDialog({ files, limits, onAnswer, onClose }: { files: SameNameFile[]; limits: FileVersions["limits"]; onAnswer: (choices: SameNameChoice[]) => void; onClose: () => void }) {
  const t = useT();
  const [choices, setChoices] = useState<SameNameChoice[]>(() => files.map(firstChoice));
  const several = files.length > 1;
  return (
    <Modal
      open
      onClose={onClose}
      title={several ? t(`${files.length} Dateien gibt es hier schon`, `${files.length} files already exist here`) : t("Die Datei gibt es hier schon", "The file already exists here")}
      subtitle={several ? undefined : files[0].name}
      actions={
        <>
          <Button onClick={onClose}>{t("Abbrechen", "Cancel")}</Button>
          <Button variant="primary" onClick={() => onAnswer(choices)}>
            {t("Hochladen", "Upload")}
          </Button>
        </>
      }
    >
      <SameNameQuestion files={files} choices={choices} limits={limits} onChange={setChoices} />
    </Modal>
  );
}
