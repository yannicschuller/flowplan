"use client";
// Files uploaded straight into a space (#569, modules/files/file-page-uploads.ts):
// the hidden file picker ("Datei hochladen …") and a small panel at the
// bottom of the window with every file of the queue – its name, the
// upload's progress ("37 % · 12 MB of 48 MB", as in documents, #561), a
// cancel button, and once its page exists a button that opens it. A
// refused file keeps its line with the reason until the panel is closed.
import { useEventListener, useTimeout } from "@/modules/ui/ui/browser-effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { Suspense, useCallback, useMemo, useRef, useState } from "react";
import { ArrowSquareOut, UploadSimple, X } from "@phosphor-icons/react";
import { slot } from "@/modules/ui/host-slots";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, endedSession, Modal } from "@/modules/ui/ui/ui";
import { fileReplaced } from "@/modules/ui/ui/file-content";
import { UploadBar } from "@/modules/ui/ui/upload-bar";
import { sameFileKind } from "@/modules/files/file-kinds";
import { filesToAsk, skipped, versionTargets, type SameNameChoice, type SameNameFile } from "@/modules/shared/same-names";
import { Select } from "@/modules/ui/ui/select";
import { compressImage } from "@/modules/files/image-compress";
import { idempotencyHeaders } from "@/modules/platform/idempotency-key";
import { sizeText } from "@/modules/shared/size-text";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import type { Page, Space } from "@/modules/shared/types";
import {
  filePageUploads,
  sendFilePage,
  type CreatedFilePage,
  type CreatedRecord,
  type FilePagePlace,
  type FilePageUpload,
  type FilePageUploader,
} from "@/modules/files/file-page-uploads";

// The question for names a folder already has
// (modules/file-versions/ui/file-versions-dialog.tsx), registered by the shell
// (modules/app-shell/ui/host-registration.ts).
function SameNamesDialog(props: { files: SameNameFile[]; limits: SameNamesAnswer["limits"]; onAnswer: (choices: SameNameChoice[]) => void; onClose: () => void }) {
  const [Dialog] = useState(() => slot("SameNamesDialog"));
  return (
    <Suspense fallback={null}>
      <Dialog {...props} />
    </Suspense>
  );
}
type SameNamesAnswer = { files: Parameters<typeof filesToAsk>[1]; limits: { max: number; days: number } };
// Names asked about in one request (modules/file-versions/file-versions.ts sameNames).
const NAMES_MAX = 500;

export function useFilePageUploads({
  onCreated,
  onOpen,
  onSheets,
  onRecords,
  onStored,
}: {
  onCreated: (page: CreatedFilePage) => void;
  // Files dropped on a database view (#905): the records a queue made, once
  // it is through (the workspace offers to undo them together).
  onRecords?: (records: CreatedRecord[]) => void;
  // A file arrived in a folder (#1658).
  onStored?: (folderId: string) => void;
  onOpen: (pageId: string) => void;
  // Picked for a database ("Neue Seite", kind "Datenbank", #779): the
  // .csv, .xlsx and .numbers files, which become databases instead of pages.
  onSheets?: (files: File[], place: FilePagePlace) => void;
}) {
  const t = useT();
  const [items, setItems] = useState<FilePageUpload[]>([]);
  // A polite line for screen readers once the queue is through.
  const [note, setNote] = useState("");
  const callbacks = useLiveRef({ onCreated, onRecords, onStored, t });
  const [uploader] = useState<FilePageUploader>(() => {
    const reported = new Set<number>();
    return filePageUploads({
      send: sendFilePage(idempotencyHeaders, (status) => endedSession("/api/upload", status)),
      prepare: compressImage,
      onChange: setItems,
      onCreated: (page) => callbacks.current?.onCreated(page),
      onStored: (folderId) => callbacks.current?.onStored?.(folderId),
      onVersion: (file) => fileReplaced(file),
      onIdle: (done) => {
        const current = callbacks.current;
        if (!current) return;
        const made = done.filter((i) => i.state === "done" && !i.record && !i.place.folder).length;
        const filed = done.filter((i) => i.state === "done" && i.place.folder).length;
        const tr = current.t;
        if (filed) setNote(filed === 1 ? tr("1 Datei hochgeladen", "1 file uploaded") : tr(`${filed} Dateien hochgeladen`, `${filed} files uploaded`));
        else setNote(made === 1 ? tr("1 Seite aus einer Datei erstellt", "1 page created from a file") : made ? tr(`${made} Seiten aus Dateien erstellt`, `${made} pages created from files`) : "");
        const records = done.filter((i) => i.state === "done" && i.record && !reported.has(i.key));
        for (const i of records) reported.add(i.key);
        if (records.length) current.onRecords?.(records.map((i) => i.record!));
      },
    });
  });
  // Done without a refusal: the panel goes after a moment.
  const idle = items.length > 0 && !items.some((i) => i.state === "waiting" || i.state === "uploading");
  const refused = items.some((i) => i.state === "failed");
  useTimeout(() => uploader.clear(), idle && !refused ? 6000 : null);
  // Leaving the app while files go up: the browser asks first.
  const busy = items.some((i) => i.state === "waiting" || i.state === "uploading");
  useEventListener(busy ? globalThis.window : null, "beforeunload", (event) => event.preventDefault());

  // One question per drop, one after the other.
  const [questions, setQuestions] = useState<{ files: File[]; place: FilePagePlace; asked: SameNameFile[]; limits: SameNamesAnswer["limits"] }[]>([]);
  const question = questions[0];
  const input = useRef<HTMLInputElement>(null);
  const target = useRef<(FilePagePlace & { databases?: boolean }) | null>(null);
  const upload = useCallback(
    (files: File[], place: FilePagePlace) => {
      if (!files.length) return;
      if (!place.folder) {
        uploader.add(files, place);
        return;
      }
      // A folder that already has one of the names (#1659): asked first,
      // whether the file there gets a new version. Without an answer (an
      // older server) the new files get a number, as before.
      const askFirst = async () => {
        const found: SameNamesAnswer = { files: [], limits: { max: 1, days: 0 } };
        const names = [...new Set(files.map((file) => file.name))];
        try {
          for (let i = 0; i < names.length; i += NAMES_MAX) {
            const answer = await api<SameNamesAnswer>("/api/command", { action: "folder.sameNames", pageId: place.folder, names: names.slice(i, i + NAMES_MAX) });
            found.files = [...found.files, ...answer.files];
            found.limits = answer.limits;
          }
        } catch {
          uploader.add(files, place);
          return;
        }
        const asked = filesToAsk(files, found.files, sameFileKind);
        if (!asked.length) uploader.add(files, place);
        else setQuestions((now) => [...now, { files, place, asked, limits: found.limits }]);
      };
      askFirst().catch(console.error);
    },
    [uploader],
  );
  // Opens the system's file picker (several files); call it from a click.
  // `databases`: spreadsheets become databases (onSheets).
  const pick = useCallback((place: FilePagePlace & { databases?: boolean }) => {
    target.current = place;
    if (input.current) input.current.value = "";
    input.current?.click();
  }, []);

  const of = (loaded: number, total: number) => t(`${sizeText(loaded)} von ${sizeText(total)}`, `${sizeText(loaded)} of ${sizeText(total)}`);
  const percent = (share: number) => new Intl.NumberFormat(LOCALE_TAG, { style: "percent", maximumFractionDigits: 0 }).format(share);
  const done = items.filter((i) => i.state === "done").length;
  // Records only (#905): their own words.
  const asRecords = items.length > 0 && items.every((i) => i.place.record);
  // Into folders only (#1658).
  const asFiles = items.length > 0 && items.every((i) => i.place.folder);
  const active = items.filter((i) => i.state === "waiting" || i.state === "uploading").length;
  const panel = (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        data-testid="file-page-input"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          const place = target.current;
          if (place && files.length) {
            const { databases, ...where } = place;
            const tables = databases && onSheets ? files.filter((f) => /\.(csv|xlsx|numbers)$/i.test(f.name.trim())) : [];
            if (tables.length) onSheets!(tables, where);
            upload(files.filter((f) => !tables.includes(f)), where);
          }
          e.target.value = "";
        }}
      />
      {question && (
        <SameNamesDialog
          key={question.asked.map((f) => f.fileId).join()}
          files={question.asked}
          limits={question.limits}
          onClose={() => setQuestions((now) => now.slice(1))}
          onAnswer={(choices) => {
            const versions = versionTargets(question.files.length, question.asked, choices);
            const left = skipped(question.asked, choices);
            const keep = <V,>(list: V[]) => list.filter((_, i) => !left.has(i));
            uploader.add(keep(question.files), question.place, keep(versions));
            setQuestions((now) => now.slice(1));
          }}
        />
      )}
      <p className="sr-only" role="status" aria-live="polite">
        {note}
      </p>
      {items.length > 0 && (
        <section
          className="file-page-uploads"
          aria-label={asFiles ? t("Dateien hochladen", "Uploading files") : asRecords ? t("Dateien als Einträge hochladen", "Uploading files as records") : t("Dateien als Seiten hochladen", "Uploading files as pages")}
        >
          <header className="file-page-uploads-head flex items-center gap-fixed-8 min-h-fixed-26">
            <strong>
              {active
                ? t(`Hochladen … ${done} von ${items.length}`, `Uploading … ${done} of ${items.length}`)
                : asFiles
                  ? done === 1
                    ? t("1 Datei hochgeladen", "1 file uploaded")
                    : t(`${done} Dateien hochgeladen`, `${done} files uploaded`)
                  : asRecords
                    ? done === 1
                      ? t("1 Eintrag erstellt", "1 record created")
                      : t(`${done} Einträge erstellt`, `${done} records created`)
                    : done === 1
                      ? t("1 Seite erstellt", "1 page created")
                      : t(`${done} Seiten erstellt`, `${done} pages created`)}
            </strong>
            {active > 1 && (
              <button type="button" className="text-button" onClick={() => uploader.cancelAll()}>
                {t("Alle abbrechen", "Cancel all")}
              </button>
            )}
            {!active && (
              <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={() => uploader.clear()}>
                <X size={14} />
              </button>
            )}
          </header>
          <ul>
            {items.map((item) => {
              const share = item.size > 0 ? Math.min(1, item.loaded / item.size) : 0;
              const going = item.state === "waiting" || item.state === "uploading";
              return (
                <li key={item.key} className="file-page-upload display-grid grid-cols-[minmax(0,_1fr)_auto_auto] items-center gap-x-fixed-8 gap-y-fixed-3 p-[theme(--spacing-fixed-4)_0]" data-state={item.state}>
                  <span className="upload-placeholder-name" title={item.name}>
                    {item.name}
                  </span>
                  {going && (
                    <UploadBar
                      share={share}
                      label={t(`Hochladen von „${item.name}“`, `Uploading “${item.name}”`)}
                      text={`${percent(share)} – ${of(item.loaded, item.size)}`}
                    />
                  )}
                  <span className="upload-placeholder-status">
                    {item.state === "waiting"
                      ? t("Wartet", "Waiting")
                      : item.state === "uploading"
                        ? `${percent(share)} · ${of(item.loaded, item.size)}`
                        : item.state === "done"
                          ? item.record
                            ? t("Eintrag erstellt", "Record created")
                            : item.place.folder
                              ? item.place.version
                                ? t("Neue Version", "New version")
                                : t("Hochgeladen", "Uploaded")
                              : t("Seite erstellt", "Page created")
                          : item.state === "cancelled"
                            ? t("Abgebrochen", "Cancelled")
                            : ""}
                  </span>
                  {item.state === "failed" && (
                    <span className="file-page-upload-error col-span-full text-upload-error [font-size:var(--text-sm)] [line-height:1.4]" role="alert">
                      {item.error || t("Hochladen fehlgeschlagen. Versuche es noch einmal.", "Upload failed. Try again.")}
                    </span>
                  )}
                  {going && (
                    <button
                      type="button"
                      className="upload-placeholder-cancel"
                      aria-label={t(`Hochladen von „${item.name}“ abbrechen`, `Cancel uploading “${item.name}”`)}
                      title={t(`Hochladen von „${item.name}“ abbrechen`, `Cancel uploading “${item.name}”`)}
                      onClick={() => uploader.cancel(item.key)}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  )}
                  {item.state === "done" && item.page && (
                    <button
                      type="button"
                      className="upload-placeholder-cancel"
                      aria-label={t(`„${item.page.title}“ öffnen`, `Open “${item.page.title}”`)}
                      title={t(`„${item.page.title}“ öffnen`, `Open “${item.page.title}”`)}
                      onClick={() => onOpen(item.page!.id)}
                    >
                      <ArrowSquareOut size={14} aria-hidden="true" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
  return { upload, pick, panel, busy };
}

// The media view's "Hochladen …" (#569): where the pages go – a space and,
// if wanted, a page of it – then the file picker.
export function FilePageUploadDialog({
  open,
  onClose,
  spaces,
  pages,
  spaceId,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  spaces: Pick<Space, "id" | "name">[];
  pages: Pick<Page, "id" | "title" | "space_id" | "parent_id" | "position" | "journal_date">[];
  spaceId: string;
  onPick: (spaceId: string, parentId: string | null) => void;
}) {
  const t = useT();
  const [space, setSpace] = useState(spaceId);
  const [parent, setParent] = useState("");
  const [shown, setShown] = useState(false);
  // Opened anew: the space one is in, the top level.
  if (open !== shown) {
    setShown(open);
    if (open) {
      setSpace(spaces.some((s) => s.id === spaceId) ? spaceId : spaces[0]?.id || "");
      setParent("");
    }
  }
  // The pages of the space in the order of the tree, indented by level.
  const options = useMemo(() => {
    // Closed (it is always mounted, on the server too): nothing to list.
    if (!open) return [];
    const inSpace = pages.filter((p) => p.space_id === space && !p.journal_date);
    const ids = new Set(inSpace.map((p) => p.id));
    const children = new Map<string | null, typeof inSpace>();
    for (const p of inSpace) {
      const key = p.parent_id && ids.has(p.parent_id) ? p.parent_id : null;
      const list = children.get(key);
      if (list) list.push(p);
      else children.set(key, [p]);
    }
    const out: { id: string; title: string; level: number }[] = [];
    const walk = (key: string | null, level: number) => {
      for (const p of [...(children.get(key) || [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))) {
        if (out.length >= 500) return;
        out.push({ id: p.id, title: p.title, level: Math.min(level, 6) });
        walk(p.id, level + 1);
      }
    };
    walk(null, 0);
    return out;
  }, [open, pages, space]);
  return (
    <Modal open={open} sheet onClose={onClose} title={t("Dateien als Seiten hochladen", "Upload files as pages")}>
      <form
        className="move-page-dialog file-page-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (space) onPick(space, parent || null);
        }}
      >
        <p className="muted">
          {t("Jede Datei wird eine eigene Seite mit ihrer Vorschau – darunter kannst du weiterschreiben.", "Each file becomes a page of its own with its preview – you can keep writing below it.")}
        </p>
        <label>
          {t("Bereich", "Space")}
          <Select
            value={space}
            onChange={(e) => {
              setSpace(e.target.value);
              setParent("");
            }}
          >
            {spaces.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </label>
        <label>
          {t("Unter der Seite (optional)", "Below the page (optional)")}
          <Select value={parent} onChange={(e) => setParent(e.target.value)}>
            <option value="">{t("Oberste Ebene des Bereichs", "Top level of the space")}</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {" ".repeat(o.level)}
                {o.title || t("Ohne Titel", "Untitled")}
              </option>
            ))}
          </Select>
        </label>
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={!space}>
            <UploadSimple size={15} aria-hidden="true" />
            {t("Dateien wählen …", "Choose files …")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
