// Files uploaded straight into a space from the web app (#569): a file
// dropped on the sidebar's tree, "Datei hochladen …" in "Neue Seite" and
// in a space's menu, the media view's upload. Each file becomes a page of
// its own (POST /api/upload, purpose "page", modules/databases/file-pages.ts). The files
// go up one after the other, in the order they were chosen, each with its
// progress and a cancel button (as in documents, #561); a refused file
// does not stop the next. Kept apart from React (modules/files/ui/
// file-page-uploads.tsx shows it) so the tests can drive it.
// Files dropped on a database view (#905) go the same queue as records:
// a place with `record` (POST /api/upload, purpose "record"). Files for a
// folder (#1658) too: a place with `folder`, stored as they are (photos do
// not shrink: a folder keeps the original); with `version` as the new version
// of that file (#1659).
import { z } from "zod";
import { tr } from "@/modules/i18n/locale-tag";
import { errorText } from "@/modules/platform/error-message";
import { isCancelled, sendWithProgress, type Progress } from "@/modules/ui/upload-progress";

export type RecordPlace = { databaseId: string; fileField?: string; createFileField?: boolean };
export type FilePagePlace = { spaceId: string; parentId: string | null; record?: RecordPlace; folder?: string; version?: string };
export type CreatedRecord = { pageId: string; rowId: string; fileField: string };
export type CreatedFilePage = { id: string; title: string; spaceId: string; parentId: string | null };
export type FilePageUpload = {
  key: number;
  name: string;
  size: number;
  loaded: number;
  state: "waiting" | "uploading" | "done" | "failed" | "cancelled";
  error?: string;
  page?: CreatedFilePage;
  record?: CreatedRecord;
  place: FilePagePlace;
};

const storedVersion = z.object({ id: z.string(), url: z.string(), name: z.string(), version: z.number() });
type StoredVersion = z.infer<typeof storedVersion>;
const uploadAnswer = storedVersion.partial().extend({
  page: z.object({ id: z.string(), title: z.string(), spaceId: z.string(), parentId: z.string().nullable() }).optional(),
  record: z.object({ pageId: z.string(), rowId: z.string(), fileField: z.string() }).optional(),
});
type Answer = z.infer<typeof uploadAnswer>;
export type Sender = (form: FormData, options: { size: number; onProgress: (progress: Progress) => void }) => { done: Promise<Answer>; cancel(): void };

// The form of one file: where the page goes before the file, so a place
// that refuses does so before the file is sent.
export function filePageForm(file: File, place: FilePagePlace) {
  const form = new FormData();
  // With its name: a file of a chosen folder would otherwise go up under its
  // whole path (webkitRelativePath, in Chrome).
  if (place.record) {
    form.set("purpose", "record");
    form.set("pageId", place.record.databaseId);
    if (place.record.fileField) form.set("fileField", place.record.fileField);
    if (place.record.createFileField) form.set("createFileField", "1");
    form.set("file", file, file.name);
    return form;
  }
  if (place.version) {
    form.set("purpose", "version");
    form.set("fileId", place.version);
    form.set("file", file, file.name);
    return form;
  }
  if (place.folder) {
    form.set("pageId", place.folder);
    form.set("file", file, file.name);
    return form;
  }
  form.set("purpose", "page");
  form.set("spaceId", place.spaceId);
  if (place.parentId) form.set("parentId", place.parentId);
  form.set("file", file, file.name);
  return form;
}

export function filePageUploads(options: {
  send: Sender;
  // Photos shrink before upload, as in documents (modules/files/image-compress.ts).
  prepare?: (file: File) => Promise<File>;
  onChange: (items: FilePageUpload[]) => void;
  onCreated?: (page: CreatedFilePage, item: FilePageUpload) => void;
  // A file arrived in a folder.
  onStored?: (folderId: string) => void;
  // It became a new version of a file there.
  onVersion?: (file: StoredVersion) => void;
  // All files of the queue are through (made, refused or cancelled).
  onIdle?: (items: FilePageUpload[]) => void;
}) {
  let items: FilePageUpload[] = [];
  let serial = 0;
  let running = false;
  let current: { key: number; cancel(): void } | null = null;
  const files = new Map<number, File>();
  const changed = () => options.onChange(items.map((item) => ({ ...item })));
  const patch = (key: number, change: Partial<FilePageUpload>) => {
    items = items.map((item) => (item.key === key ? { ...item, ...change } : item));
    changed();
  };
  async function run() {
    if (running) return;
    running = true;
    try {
      for (let next = items.find((i) => i.state === "waiting"); next; next = items.find((i) => i.state === "waiting")) {
        const key = next.key;
        const original = files.get(key)!;
        files.delete(key);
        patch(key, { state: "uploading", loaded: 0 });
        try {
          const file = options.prepare && !next.place.folder ? await options.prepare(original) : original;
          if (items.find((i) => i.key === key)?.state !== "uploading") continue;
          const request = options.send(filePageForm(file, next.place), {
            size: file.size,
            onProgress: ({ loaded, total }) => patch(key, { loaded, size: total }),
          });
          current = { key, cancel: request.cancel };
          const answer = await request.done;
          const done = { state: "done" as const, loaded: file.size, size: file.size, page: answer.page, record: answer.record };
          patch(key, done);
          if (answer.page) options.onCreated?.(answer.page, items.find((i) => i.key === key)!);
          const version = next.place.version ? storedVersion.safeParse(answer).data : undefined;
          if (version) options.onVersion?.(version);
          if (next.place.folder) options.onStored?.(next.place.folder);
        } catch (error) {
          if (isCancelled(error) || items.find((i) => i.key === key)?.state === "cancelled") patch(key, { state: "cancelled" });
          else patch(key, { state: "failed", error: error instanceof TypeError ? tr("Keine Verbindung.", "No connection.") : errorText(error) });
        } finally {
          current = null;
        }
      }
    } finally {
      running = false;
    }
    options.onIdle?.(items.map((item) => ({ ...item })));
  }
  const cancel = (key: number) => {
    const item = items.find((i) => i.key === key);
    if (!item || (item.state !== "waiting" && item.state !== "uploading")) return;
    files.delete(key);
    patch(key, { state: "cancelled" });
    if (current?.key === key) current.cancel();
  };
  return {
    // `versions`: per file the one it becomes a new version of, or null.
    add(chosen: File[], place: FilePagePlace, versions: readonly (string | null)[] = []) {
      for (const [i, file] of chosen.entries()) {
        const key = ++serial;
        const version = versions[i];
        files.set(key, file);
        items = [...items, { key, name: file.name, size: file.size, loaded: 0, state: "waiting", place: version ? { ...place, version } : place }];
      }
      changed();
      run().catch(() => console.error("File upload queue failed"));
    },
    cancel,
    cancelAll() {
      for (const item of items) if (item.state === "waiting" || item.state === "uploading") cancel(item.key);
    },
    // Finished entries leave the list (the panel's close button).
    clear() {
      items = items.filter((i) => i.state === "waiting" || i.state === "uploading");
      changed();
    },
    get busy() {
      return items.some((i) => i.state === "waiting" || i.state === "uploading");
    },
  };
}
export type FilePageUploader = ReturnType<typeof filePageUploads>;

// The real sender: POST /api/upload with the upload's progress.
export const sendFilePage =
  (headers: () => Record<string, string>, onStatus?: (status: number) => void): Sender =>
  (form, { size, onProgress }) => {
    const request = sendWithProgress("/api/upload", form, { headers: headers(), size, onProgress, onStatus });
    return { cancel: request.cancel, done: request.done.then((data) => uploadAnswer.parse(data)) };
  };

// Files of a drag from the computer (not pages or text dragged in the app).
export const carriesFiles = (types: readonly string[] | DOMStringList) => Array.from(types).includes("Files");
