"use client";
// One folder with its subfolders on its way up (#1660, modules/folders/tree-upload.ts):
// read in the browser, compared with what is there, a summary – how much,
// what stays out and why, names that are there already – and then its
// progress at the bottom of the window, with cancel, a pause while there is
// no connection, and the refused files at the end.
import "@/modules/file-versions/ui/file-versions.css";
import "@/modules/folders/ui/folder-tree.css";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { X } from "@phosphor-icons/react";
import { z } from "zod";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, endedSession, Modal } from "@/modules/ui/ui/ui";
import { Button } from "@/modules/ui/ui/ui-kit";
import { fileReplaced } from "@/modules/ui/ui/file-content";
import { firstChoice, SameNameQuestion } from "@/modules/file-versions/ui/file-versions-dialog";
import { UploadBar } from "@/modules/ui/ui/upload-bar";
import type { TreePlace } from "./folder-tree-uploads";
import { sameFileKind } from "@/modules/files/file-kinds";
import { folderChanged, type TreeSource } from "@/modules/folders/folder-client";
import { TREE_LIMITS } from "@/modules/folders/folder-paths";
import { idempotencyHeaders } from "@/modules/platform/idempotency-key";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import type { SameNameChoice, SameNameFile } from "@/modules/shared/same-names";
import { serverMessage } from "@/modules/i18n/server-message";
import { sizeText } from "@/modules/shared/size-text";
import { pickedTree, readTree, TreeTooLarge } from "@/modules/folders/tree-files";
import { Interrupted, planTree, treeBytes, treeJob, treePathOf, uploadTree, type Command, type TreePlan, type TreeProgress, type TreeSender, type TreeUploader } from "@/modules/folders/tree-upload";
import { isCancelled, sendWithProgress } from "@/modules/ui/upload-progress";

type T = (de: string, en: string) => string;
const number = (value: number) => new Intl.NumberFormat(LOCALE_TAG).format(value);
const percent = (share: number) => new Intl.NumberFormat(LOCALE_TAG, { style: "percent", maximumFractionDigits: 0 }).format(share);
const filesText = (n: number, t: T) => (n === 1 ? t("1 Datei", "1 file") : t(`${number(n)} Dateien`, `${number(n)} files`));

const command: Command = async (body) => {
  try {
    return await api("/api/command", body);
  } catch (error) {
    // fetch()'s own error: no connection.
    if (error instanceof TypeError) throw new Interrupted();
    throw error;
  }
};
// Answers of a server or proxy that is not ready for a moment.
const LATER = [401, 429, 502, 503, 504];
const sentFile = z.object({ id: z.string(), url: z.string(), name: z.string(), version: z.number().optional() });
const send: TreeSender = (form, { size, key, again, onProgress }) => {
  let status = 0;
  const request = sendWithProgress("/api/upload", form, {
    headers: idempotencyHeaders(key),
    size,
    onProgress,
    onStatus: (now) => {
      status = now;
      endedSession("/api/upload", now);
    },
  });
  return {
    cancel: request.cancel,
    done: request.done.then((answer) => sentFile.parse(answer)).catch((error) => {
      if (isCancelled(error)) throw error;
      if (error instanceof TypeError || LATER.includes(status) || (again && status === 409)) throw new Interrupted();
      // An answer that is not Flowplan's (a proxy's page).
      throw error instanceof SyntaxError ? new Error("") : error;
    }),
  };
};

type Phase =
  | { step: "reading"; files: number }
  | { step: "checking"; share: number | null }
  | { step: "refused"; text: string }
  | { step: "summary"; plan: TreePlan }
  | { step: "sending"; progress: TreeProgress };

export default function FolderTreeUpload({ source, place, onFolders, onDone }: { source: TreeSource; place: TreePlace; onFolders: () => void; onDone: () => void }) {
  const t = useT();
  const [phase, setPhase] = useState<Phase>({ step: "reading", files: 0 });
  const [attempt, setAttempt] = useState(0);
  const uploader = useRef<TreeUploader | null>(null);
  const texts = useRef(t);
  texts.current = t;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let told = 0;
    // Ten times a second at most, for thousands of files.
    const show = (next: Phase) => {
      if (signal.aborted || Date.now() - told < 100) return;
      told = Date.now();
      setPhase(next);
    };
    setPhase({ step: "reading", files: 0 });
    void (async () => {
      try {
        const tree = await readTree("dropped" in source ? source.dropped : pickedTree(source.picked), { signal, onRead: (files) => show({ step: "reading", files }) });
        if (signal.aborted) return;
        setPhase({ step: "checking", share: null });
        const plan = await planTree(tree, { spaceId: place.spaceId, parentId: place.parentId }, command, { signal, onHash: (done, total) => show({ step: "checking", share: total ? done / total : null }) });
        if (!signal.aborted) setPhase({ step: "summary", plan });
      } catch (error) {
        if (signal.aborted) return;
        const tr = texts.current;
        setPhase({
          step: "refused",
          text:
            error instanceof TreeTooLarge
              ? tr(
                  `Das ist zu viel auf einmal: höchstens ${number(TREE_LIMITS.files)} Dateien und ${number(TREE_LIMITS.folders)} Ordner. Lade die Unterordner einzeln hoch.`,
                  `This is too much at a time: at most ${number(TREE_LIMITS.files)} files and ${number(TREE_LIMITS.folders)} folders. Upload the subfolders one by one.`,
                )
              : error instanceof Interrupted
                ? tr("Keine Verbindung zum Server. Prüfe deine Verbindung.", "No connection to the server. Check your connection.")
                : serverMessage((error as Error).message) || tr("Der Ordner lässt sich nicht lesen.", "The folder can't be read."),
        });
      }
    })();
    return () => controller.abort();
  }, [source, place.spaceId, place.parentId, attempt]);
  // Gone with the workspace: nothing goes on unseen.
  useEffect(() => () => uploader.current?.cancel(), []);

  const start = (plan: TreePlan, choices: SameNameChoice[]) => {
    // The folders' views load again now and then, not with every file.
    const changed = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const told = () => {
      timer = undefined;
      if (changed.size) folderChanged(...changed);
      changed.clear();
    };
    uploader.current = uploadTree(plan, treeJob(plan, choices), {
      command,
      send,
      onFolders: () => {
        onFolders();
        if (place.parentId) folderChanged(place.parentId);
      },
      onStored: (id) => {
        changed.add(id);
        timer ??= setTimeout(told, 2_000);
      },
      onVersion: (file) => {
        if (file.version) fileReplaced({ ...file, version: file.version });
      },
      onChange: (progress) => setPhase({ step: "sending", progress }),
    });
  };
  const state = phase.step === "sending" ? phase.progress.state : null;
  // The connection is back.
  useEffect(() => {
    if (state !== "paused") return;
    const online = () => uploader.current?.resume();
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, [state]);
  // Leaving the app while files go up: the browser asks first.
  const busy = state === "running" || state === "paused";
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);
  // Done without a refusal: the panel goes after a moment.
  const over = state === "cancelled" || (phase.step === "sending" && state === "done" && !phase.progress.failed.length);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (!over) return;
    const timer = setTimeout(() => done.current(), 6000);
    return () => clearTimeout(timer);
  }, [over]);

  if (phase.step === "summary") return <Summary plan={phase.plan} place={place} onCancel={onDone} onStart={(choices) => start(phase.plan, choices)} />;
  const close = (
    <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={onDone}>
      <X size={14} />
    </button>
  );
  const cancel = (
    <button type="button" className="text-button" onClick={() => (uploader.current ? uploader.current.cancel() : onDone())}>
      {t("Abbrechen", "Cancel")}
    </button>
  );
  const label = t(`Ordner nach „${place.name}“ hochladen`, `Uploading a folder to “${place.name}”`);
  if (phase.step !== "sending")
    return (
      <section className="file-page-uploads folder-tree-upload" aria-label={label}>
        <header className="file-page-uploads-head flex items-center gap-fixed-8 min-h-fixed-26">
          <strong role="status">
            {phase.step === "refused"
              ? t("Der Ordner wurde nicht hochgeladen", "The folder was not uploaded")
              : phase.step === "reading"
                ? t("Der Ordner wird gelesen …", "Reading the folder …")
                : t("Wird mit dem Ziel verglichen …", "Comparing with the target …")}
          </strong>
          {phase.step === "refused" ? close : cancel}
        </header>
        {phase.step === "refused" ? (
          <>
            <p className="file-page-upload-error col-span-full text-upload-error [font-size:var(--text-sm)] [line-height:1.4]" role="alert">
              {phase.text}
            </p>
            <button type="button" className="text-button" onClick={() => setAttempt((n) => n + 1)}>
              {t("Erneut versuchen", "Retry")}
            </button>
          </>
        ) : (
          <p className="upload-placeholder-status">{phase.step === "reading" ? filesText(phase.files, t) : phase.share === null ? "" : percent(Math.min(1, phase.share))}</p>
        )}
      </section>
    );

  const { progress } = phase;
  const share = progress.bytes ? progress.loaded / progress.bytes : progress.files ? progress.done / progress.files : 1;
  const amount = `${percent(share)} · ${t(`${sizeText(progress.loaded)} von ${sizeText(progress.bytes)}`, `${sizeText(progress.loaded)} of ${sizeText(progress.bytes)}`)}`;
  const failures = progress.failed.length;
  return (
    <section className="file-page-uploads folder-tree-upload" aria-label={label} data-state={progress.state}>
      <header className="file-page-uploads-head flex items-center gap-fixed-8 min-h-fixed-26">
        <strong role="status">
          {progress.state === "running"
            ? t("Ordner wird hochgeladen …", "Uploading the folder …")
            : progress.state === "paused"
              ? t("Der Upload wartet", "The upload is waiting")
              : progress.state === "cancelled"
                ? t(`Abgebrochen – ${filesText(progress.done, t)} hochgeladen`, `Cancelled – ${filesText(progress.done, t)} uploaded`)
                : !progress.done && progress.folders
                  ? progress.folders === 1
                    ? t("1 Ordner angelegt", "1 folder created")
                    : t(`${number(progress.folders)} Ordner angelegt`, `${number(progress.folders)} folders created`)
                  : t(`${filesText(progress.done, t)} hochgeladen`, `${filesText(progress.done, t)} uploaded`)}
        </strong>
        {busy ? cancel : close}
      </header>
      {busy && (
        <>
          <UploadBar share={share} label={label} text={amount} />
          <p className="upload-placeholder-status">
            {t(`${number(progress.done)} von ${filesText(progress.files, t)}`, `${number(progress.done)} of ${filesText(progress.files, t)}`)} · {amount}
          </p>
        </>
      )}
      {progress.state === "running" && progress.current.length > 0 && <p className="upload-placeholder-status folder-tree-current">{progress.current[0]}</p>}
      {progress.state === "paused" && (
        <>
          <p className="file-page-upload-error col-span-full text-upload-error [font-size:var(--text-sm)] [line-height:1.4]" role="alert">
            {progress.reason ? serverMessage(progress.reason) : t("Keine Verbindung. Der Upload geht von selbst weiter, sobald sie zurück ist.", "No connection. The upload goes on by itself as soon as it is back.")}
          </p>
          <button type="button" className="button compact" onClick={() => uploader.current?.retry()}>
            {t("Weiter", "Continue")}
          </button>
        </>
      )}
      {failures > 0 && (
        <>
          <Names
            open={progress.state === "done"}
            title={failures === 1 ? t("1 Datei wurde nicht angenommen", "1 file was not accepted") : t(`${number(failures)} Dateien wurden nicht angenommen`, `${number(failures)} files were not accepted`)}
            names={progress.failed.map((f) => `${f.name}: ${serverMessage(f.error) || t("Hochladen fehlgeschlagen.", "Upload failed.")}`)}
          />
          {progress.state === "done" && (
            <button type="button" className="button compact" onClick={() => uploader.current?.retry()}>
              {t("Erneut versuchen", "Retry")}
            </button>
          )}
        </>
      )}
    </section>
  );
}

// A line with the names behind it.
const NAMES = 100;
function Names({ title, names, open }: { title: ReactNode; names: string[]; open?: boolean }) {
  const t = useT();
  return (
    <details className="folder-tree-names" open={open}>
      <summary>{title}</summary>
      <ul>
        {names.slice(0, NAMES).map((name, i) => (
          <li key={i}>{name}</li>
        ))}
        {names.length > NAMES && <li className="muted">{t(`und ${number(names.length - NAMES)} weitere`, `and ${number(names.length - NAMES)} more`)}</li>}
      </ul>
    </details>
  );
}

function Summary({ plan, place, onCancel, onStart }: { plan: TreePlan; place: TreePlace; onCancel: () => void; onStart: (choices: SameNameChoice[]) => void }) {
  const t = useT();
  const { tree, limits } = plan;
  const asked = useMemo<SameNameFile[]>(
    () =>
      plan.asked.map(({ file, match }, index) => ({
        index,
        name: treePathOf(file),
        fileId: match.file.id,
        annotated: match.file.annotated,
        replaceable: !file.type || sameFileKind(match.file, { name: file.name, mime: file.type }),
      })),
    [plan],
  );
  const [choices, setChoices] = useState<SameNameChoice[]>(() => asked.map(firstChoice));
  const change = useCallback((next: SameNameChoice[]) => setChoices(next), []);
  const files = treeJob(plan, choices).files.length;
  const { sent, stored } = treeBytes(plan, choices);
  const full = limits.freeBytes !== null && stored > limits.freeBytes;
  const nothing = !files && !plan.newFolders.length;
  const notes = tree.deep.length + tree.unnamed.length + tree.unreadable.length + plan.tooLarge.length + plan.blocked.length + tree.system + plan.arrived > 0;
  const roots = tree.folders.filter((path) => !path.includes("/"));
  return (
    <Modal
      open
      onClose={onCancel}
      title={roots.length === 1 ? t(`„${roots[0]}“ hochladen`, `Upload “${roots[0]}”`) : t("Ordner hochladen", "Upload folders")}
      actions={
        nothing ? (
          <Button variant="primary" onClick={onCancel}>
            {t("Schließen", "Close")}
          </Button>
        ) : (
          <>
            <Button onClick={onCancel}>{t("Abbrechen", "Cancel")}</Button>
            <Button variant="primary" disabled={full} onClick={() => onStart(choices)}>
              {files ? t("Hochladen", "Upload") : t("Ordner anlegen", "Create folders")}
            </Button>
          </>
        )
      }
    >
      <div className="folder-tree-summary">
        <p>{t(`Ziel: „${place.name}“`, `Target: “${place.name}”`)}</p>
        <p className="folder-tree-count">
          <strong>{nothing ? t("Hier ist nichts zu tun", "There is nothing to do here") : filesText(files, t)}</strong>
          {!nothing && files > 0 && <span>{sizeText(sent)}</span>}
          {plan.newFolders.length > 0 && <span>{plan.newFolders.length === 1 ? t("1 neuer Ordner", "1 new folder") : t(`${number(plan.newFolders.length)} neue Ordner`, `${number(plan.newFolders.length)} new folders`)}</span>}
        </p>
        {full && (
          <p className="field-error" role="alert">
            {t(
              `Dafür reicht der Speicher nicht: Es werden ${sizeText(stored)} gebraucht, ${sizeText(limits.freeBytes!)} sind frei.`,
              `There is not enough storage: ${sizeText(stored)} are needed, ${sizeText(limits.freeBytes!)} are free.`,
            )}
          </p>
        )}
        {notes && (
          <ul className="folder-tree-notes" aria-label={t("Bleibt weg", "Left out")}>
            {plan.arrived > 0 && <li>{plan.arrived === 1 ? t("1 Datei ist schon da und wird nicht noch einmal geladen.", "1 file is already there and is not uploaded again.") : t(`${number(plan.arrived)} Dateien sind schon da und werden nicht noch einmal geladen.`, `${number(plan.arrived)} files are already there and are not uploaded again.`)}</li>}
            {plan.tooLarge.length > 0 && (
              <li>
                <Names title={t(`Zu groß (höchstens ${sizeText(limits.maxFileBytes)} je Datei): ${filesText(plan.tooLarge.length, t)}`, `Too large (at most ${sizeText(limits.maxFileBytes)} per file): ${filesText(plan.tooLarge.length, t)}`)} names={plan.tooLarge} />
              </li>
            )}
            {plan.blocked.length > 0 && (
              <li>
                <Names title={t(`Ordner, die du hier nicht ändern kannst: ${number(plan.blocked.length)}`, `Folders you can't change here: ${number(plan.blocked.length)}`)} names={plan.blocked} />
              </li>
            )}
            {tree.deep.length > 0 && (
              <li>
                <Names title={t(`Zu tief (höchstens ${limits.depth} Ordner ineinander): ${number(tree.deep.length)}`, `Too deep (at most ${limits.depth} folders inside each other): ${number(tree.deep.length)}`)} names={tree.deep} />
              </li>
            )}
            {tree.unreadable.length + tree.unnamed.length > 0 && (
              <li>
                <Names title={t(`Nicht lesbar: ${number(tree.unreadable.length + tree.unnamed.length)}`, `Can't be read: ${number(tree.unreadable.length + tree.unnamed.length)}`)} names={[...tree.unreadable, ...tree.unnamed]} />
              </li>
            )}
            {tree.system > 0 && <li>{t(`Systemdateien wie .DS_Store oder Thumbs.db: ${number(tree.system)}`, `System files such as .DS_Store or Thumbs.db: ${number(tree.system)}`)}</li>}
          </ul>
        )}
        {asked.length > 0 && (
          <>
            <h3>{asked.length === 1 ? t("Eine Datei gibt es hier schon, mit anderem Inhalt", "One file already exists here, with other content") : t(`${number(asked.length)} Dateien gibt es hier schon, mit anderem Inhalt`, `${number(asked.length)} files already exist here, with other content`)}</h3>
            <SameNameQuestion files={asked} choices={choices} limits={limits.versions} onChange={change} />
          </>
        )}
      </div>
    </Modal>
  );
}
