"use client";
// The editor of a page in an end-to-end encrypted space (docs/e2ee-design.md).
// It syncs on its own path: every local Yjs update is encrypted with the
// space key before it leaves the browser and appended to the page's log;
// updates of others arrive as ciphertext (live channel or poll) and are
// decrypted here. From time to time the browser stores the encrypted full
// state as a snapshot so the log stays short. Nothing is cached on the
// device: no IndexedDB copy, no HTML to the server, no AI of the server, no
// comments. In the Flowplan apps on Apple devices the writing assistant and
// the summary run on the device (lib/ai/device.ts) – the decrypted text
// never leaves it.
import { holdNode } from "@/lib/held-position";
import { isCancelled } from "@/lib/progress-fetch";
import { trayUpload } from "./tray-upload";
import { ensureReadable } from "@/lib/unreadable-file";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEditor, EditorContent, useEditorState } from "@tiptap/react";
import { HeadingFolds } from "@/lib/heading-folds-plugin";
import { HeadingLevels } from "@/lib/heading-levels";
import { PlainTextCopy } from "@/lib/block-plain-text";
import { NativeUndo } from "@/lib/native-undo";
import StarterKit from "@tiptap/starter-kit";
import { SafeCommands } from "@/lib/safe-commands";
import TaskList from "@tiptap/extension-task-list";
import { FlowTaskItem } from "@/lib/document-schema";
import { copyOrShow } from "./copy-refused";
import { TaskStatusMenu, type TaskStatusTarget } from "./task-status-menu";
import Placeholder from "@tiptap/extension-placeholder";
import Highlight from "@tiptap/extension-highlight";
import { FlowCode } from "@/lib/text-marks";
import { textLoaded } from "@/lib/typed-ahead";
import Collaboration from "@tiptap/extension-collaboration";
import { RemoteSelection } from "@/lib/remote-selection";
import { TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { SharedTable } from "@/lib/table-repair";
import { WideTables } from "@/lib/wide-tables-editor";
import { Extension, Node, mergeAttributes } from "@tiptap/core";
import * as Y from "yjs";
import {
  CheckSquare,
  Code,
  CodeSimple,
  DownloadSimple,
  FileArrowUp,
  ListBullets,
  ListNumbers,
  LockKey,
  Quotes,
  Sparkle,
  TextB,
  TextHOne,
  TextHTwo,
  TextItalic,
} from "@phosphor-icons/react";
import { LoadState } from "./load-state";
import { useNotSaved } from "./not-saved";
import { useEditorWork } from "./editor-work";
import { api, ApiError, download, needsConnection, reportError, showNotice } from "./ui";
import { useT } from "./i18n";
import { useToolbarKeys } from "./toolbar-keys";
import { tr } from "@/lib/locale-tag";
import * as e2ee from "@/lib/e2ee";
import { documentMarkdown, type JsonNode } from "@/lib/e2ee-markdown";
import { exportName } from "@/lib/export-name";
import type { SaveStatus } from "@/lib/save-status";
import { beforeLock, openSpace, spaceKey } from "./e2ee-store";
import { accountHeaders, openPartWriter, waitingParts, type PartWriter, type SealedPart } from "./unsent-store";
import { aiTargetPlugin } from "@/lib/ai/target";
import { aiInsertedPlugin, selectionText } from "@/lib/ai/insert";
import { registerAiReader } from "@/lib/ai/editor-bridge";
import { AiWriter, type AiWriterRequest } from "./ai-writer";
import { useAiAvailability } from "./ai-context";
import { BlockIdAttribute, blockLinkHref, linkableBlockAt, linkableBlocks, newBlockId, validBlockId } from "@/lib/block-ids";
import { BlockIds, HeadingLinks } from "@/lib/block-ids-plugin";
import { showToast } from "./toast";
import { shortcutLetter } from "@/lib/keymap";
import { LiveSource } from "./live-source";

type LogEntry = { seq: number; version: number; data: string };
type Log = { keyVersion: number; snapshot: { upto: number; version: number; data: string } | null; updates: LogEntry[]; more: boolean; pending: number };
// Compact once this many updates pile up behind the snapshot.
const COMPACT_AFTER = 200;
const MAX_FILE_BYTES = 50 * 1024 * 1024;

// A file of the page: stored encrypted, opened in the browser. Images show
// inline; other files download decrypted.
function encryptedFileNode(keys: () => { spaceId: string; pageId: string }) {
  return Node.create({
    name: "encryptedFile",
    group: "block",
    atom: true,
    draggable: true,
    addAttributes() {
      return { fileId: { default: null }, name: { default: "" }, mime: { default: "" }, size: { default: 0 } };
    },
    parseHTML() {
      return [{ tag: "div[data-encrypted-file]" }];
    },
    renderHTML({ HTMLAttributes }) {
      return ["div", mergeAttributes(HTMLAttributes, { "data-encrypted-file": "" })];
    },
    addNodeView() {
      return ({ node }) => {
        const dom = document.createElement("div");
        dom.className = "e2ee-file";
        dom.contentEditable = "false";
        const { spaceId, pageId } = keys();
        const name = String(node.attrs.name || "");
        const mime = String(node.attrs.mime || "");
        let url = "",
          gone = false;
        const fetchPlain = async () => {
          const response = await fetch(`/api/files/${node.attrs.fileId}`, { cache: "no-store" });
          if (!response.ok) throw new ApiError(response.status === 404 ? tr("Die Datei gibt es nicht mehr.", "The file no longer exists.") : tr("Die Datei konnte nicht geladen werden.", "The file could not be loaded."), response.status);
          const sealed = new Uint8Array(await response.arrayBuffer());
          const file = await e2ee.decryptFile((v) => spaceKey(spaceId, v), pageId, sealed).catch(() => {
            throw new Error(tr("Die Datei lässt sich mit deinen Schlüsseln nicht öffnen.", "The file can't be opened with your keys."));
          });
          return new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.mime || "application/octet-stream" });
        };
        if (mime.startsWith("image/")) {
          const img = document.createElement("img");
          img.alt = name;
          const failed = document.createElement("p");
          const again = document.createElement("button");
          again.type = "button";
          again.className = "button compact";
          again.textContent = tr("Erneut versuchen", "Try again");
          const show = () => {
            dom.classList.remove("failed");
            dom.replaceChildren(img);
            void fetchPlain()
              .then((blob) => {
                if (gone) return;
                url = URL.createObjectURL(blob);
                // For the viewer: which pictures may open on their own.
                img.dataset.mime = blob.type;
                img.src = url;
              })
              .catch(() => {
                dom.classList.add("failed");
                failed.textContent = `${name ? `${name}: ` : ""}${tr("Das Bild konnte nicht geladen werden.", "The image could not be loaded.")}`;
                dom.replaceChildren(failed, again);
              });
          };
          again.onclick = show;
          show();
        } else {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "e2ee-file-download";
          button.textContent = `🔒 ${name}`;
          button.onclick = () => {
            button.disabled = true;
            void fetchPlain()
              .then((blob) => {
                const link = document.createElement("a");
                link.href = URL.createObjectURL(blob);
                link.download = name || "file";
                link.click();
                setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
              })
              .catch((e) => reportError(e))
              .finally(() => (button.disabled = false));
          };
          dom.append(button);
        }
        return {
          dom,
          destroy: () => {
            gone = true;
            if (url) URL.revokeObjectURL(url);
          },
        };
      };
    },
  });
}

export default function EncryptedEditor({
  pageId,
  spaceId,
  title,
  editable,
  onStatus,
  onError,
}: {
  pageId: string;
  spaceId: string;
  title: string;
  editable: boolean;
  onStatus: (status: SaveStatus) => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const toolbarKeys = useToolbarKeys<HTMLDivElement>();
  // The callbacks change with every render of the page; the sync keeps
  // the latest without reconnecting.
  const report = useRef({ onStatus, onError });
  report.current = { onStatus, onError };
  const status = useCallback((value: SaveStatus) => report.current.onStatus(value), []);
  const fail = useCallback((message: string) => report.current.onError(message), []);
  const doc = useMemo(() => new Y.Doc(), [pageId]);
  const liveId = useMemo(() => crypto.randomUUID(), [pageId]);
  // `complete`: every update up to this sequence number is applied here.
  const complete = useRef(0),
    pending = useRef<Uint8Array[]>([]),
    sending = useRef(false),
    loading = useRef(false),
    ready = useRef(false),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [loaded, setLoaded] = useState(false);
  // Why the content did not come (components/load-state.tsx).
  const [failed, setFailed] = useState<unknown>(null);
  const [uploading, setUploading] = useState(false);
  const uploadRef = useRef<HTMLInputElement>(null);
  const context = useRef({ spaceId, pageId });
  context.current = { spaceId, pageId };
  const fileNode = useMemo(() => encryptedFileNode(() => context.current), []);
  // Block links work inside encrypted pages too (#88); the server cannot
  // show a preview of them, and only people with the key can give a block
  // its id.
  const copyBlockLink = useRef((_pos: number) => {});
  const [statusMenu, setStatusMenu] = useState<TaskStatusTarget | null>(null);

  const editor = useEditor(
    {
      immediatelyRender: false,
      editable,
      extensions: [
        SafeCommands,
        PlainTextCopy,
        NativeUndo,
        StarterKit.configure({ code: false, undoRedo: false, link: { openOnClick: false, HTMLAttributes: { rel: "noopener noreferrer", spellcheck: "false" } } }),
        FlowCode,
        TaskList,
        // The states of a task and Ctrl/Cmd+L (#201), as in other documents.
        FlowTaskItem.configure({ nested: true, translate: t, onStatusMenu: (pos, anchor, state) => setStatusMenu({ task: holdNode(state, pos), anchor }) }),
        Highlight,
        SharedTable.configure({ resizable: false }),
        WideTables,
        TableRow,
        TableHeader,
        TableCell,
        Placeholder.configure({ placeholder: t("Schreibe etwas – nur Mitglieder mit Schlüssel können es lesen …", "Write something – only members with the key can read it …") }),
        fileNode,
        Extension.create({ name: "aiTarget", addProseMirrorPlugins: () => [aiTargetPlugin, aiInsertedPlugin] }),
        HeadingFolds.configure({ pageId }),
        HeadingLevels,
        BlockIdAttribute,
        BlockIds,
        HeadingLinks.configure({ copy: (pos) => copyBlockLink.current(pos) }),
        Collaboration.configure({ document: doc }),
        RemoteSelection,
      ],
      editorProps: {
        handleKeyDown: (view, event) => {
          if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && shortcutLetter(event) === "l") {
            event.preventDefault();
            const block = linkableBlockAt(view.state.doc, view.state.selection.from);
            if (block) copyBlockLink.current(block.pos);
            return true;
          }
          return false;
        },
        attributes: { class: "document-editor e2ee-editor", "aria-label": t("Verschlüsselter Dokumentinhalt", "Encrypted document content") } },
    },
    [doc, editable],
  );
  useEffect(() => () => doc.destroy(), [doc]);
  useEffect(() => {
    if (editor && loaded) textLoaded(editor.view.dom);
  }, [editor, loaded]);
  copyBlockLink.current = (pos: number) => {
    if (!editor) return;
    const block = linkableBlocks(editor.state.doc).find((b) => b.pos === pos);
    if (!block) return;
    let id = validBlockId(block.node.attrs.blockId);
    if (!id && editor.isEditable) {
      id = newBlockId();
      editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "blockId", id).setMeta("addToHistory", false));
    }
    if (!id) return onError(t("Dieser Block lässt sich nicht verlinken.", "This block cannot be linked."));
    void copyOrShow(`${location.origin}${blockLinkHref({ pageId, blockId: id })}`).then((copied) => copied && showToast({ text: t("Link zum Block kopiert", "Link to block copied") }));
  };
  // The writing assistant on the device only (never the server's: encrypted).
  const aiWrite = useAiAvailability("write", pageId, { device: true, encrypted: true });
  const [aiRequest, setAiRequest] = useState<AiWriterRequest | null>(null);
  const openAi = () => {
    if (!editor) return;
    const { from, to, empty, $from } = editor.state.selection;
    if (!empty) return setAiRequest({ kind: "selection", from, to });
    if ($from.parent.textContent.trim()) return setAiRequest({ kind: "selection", from: $from.start(), to: $from.end() });
    setAiRequest({ kind: "prompt", from, to: from });
  };
  // The summary in the page menu reads the decrypted text here.
  useEffect(() => {
    if (!editor) return;
    return registerAiReader(pageId, null, () => (editor.isDestroyed ? "" : selectionText(editor.state.doc, 0, editor.state.doc.content.size)));
  }, [editor, pageId]);

  const decrypt = useCallback(
    async (purpose: e2ee.Purpose, version: number, data: string) => {
      const key = spaceKey(spaceId, version) || (await openSpace(spaceId, true), spaceKey(spaceId, version));
      if (!key) throw new Error(t("Dir fehlt der Schlüssel für diesen Inhalt.", "You do not have the key for this content."));
      return e2ee.decryptContent(key, e2ee.fromBase64(data), e2ee.contentContext(purpose, pageId, version));
    },
    [spaceId, pageId],
  );

  // Changes not on the server yet, kept on this device only as ciphertext
  // (#1561): encrypted with the space key before they are stored, sent in
  // the background once the page is closed (components/unsent-sync.ts).
  const partName = `flowplan-e2ee:${pageId}`;
  const part = useRef<PartWriter<SealedPart> | null>(null);
  // The last change the device holds, and whether the editor is gone.
  const kept = useRef<Uint8Array | undefined>(undefined);
  const gone = useRef(false);

  // The encrypted log since the last complete position.
  const load = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      let log: Log;
      do {
        log = await api<Log>(`/api/e2ee/pages/${pageId}/log?after=${complete.current}`);
        if (log.snapshot) {
          Y.applyUpdate(doc, await decrypt("snapshot", log.snapshot.version, log.snapshot.data), "remote");
          complete.current = Math.max(complete.current, log.snapshot.upto);
        }
        for (const entry of log.updates) {
          Y.applyUpdate(doc, await decrypt("update", entry.version, entry.data), "remote");
          complete.current = Math.max(complete.current, entry.seq);
        }
      } while (log.more);
      if (!ready.current) {
        // Written here earlier and not sent yet (#1561): shown again; the
        // sender in the background sends the ciphertext as it is.
        for (const part of await waitingParts<SealedPart>(partName))
          await decrypt("update", part.content.version, part.content.data).then(
            (update) => Y.applyUpdate(doc, update, "remote"),
            () => {},
          );
        ready.current = true;
        setLoaded(true);
        setFailed(null);
        status("saved");
      }
      // Many updates since the snapshot: store the encrypted full state.
      if (editable && log.pending >= COMPACT_AFTER && !pending.current.length) {
        const key = spaceKey(spaceId);
        if (key)
          await api("/api/command", {
            action: "e2ee.compact",
            pageId,
            upto: complete.current,
            version: key.version,
            data: e2ee.toBase64(await e2ee.encryptContent(key, Y.encodeStateAsUpdate(doc), e2ee.contentContext("snapshot", pageId, key.version))),
          }).catch(() => {});
      }
    } catch (error) {
      // Nothing of one's own is at stake: the next check comes by itself.
      if (ready.current) status("retrying");
      else setFailed(error);
    } finally {
      loading.current = false;
    }
  }, [doc, pageId, spaceId, editable, decrypt, status, partName]);

  // Local changes: merged, encrypted, appended.
  const notSaved = useNotSaved();
  const send = useCallback(async () => {
    if (sending.current || !pending.current.length || !ready.current) return;
    sending.current = true;
    const batch = pending.current.splice(0);
    status("saving");
    try {
      let key = spaceKey(spaceId);
      if (!key) throw new Error(t("Bitte zuerst entsperren.", "Please unlock first."));
      const update = Y.mergeUpdates(batch);
      const append = async (k: e2ee.SpaceKey, again = false) => {
        const data = e2ee.toBase64(await e2ee.encryptContent(k, update, e2ee.contentContext("update", pageId, k.version)));
        if (again || kept.current !== batch.at(-1)) {
          part.current ??= openPartWriter<SealedPart>({ kind: "e2ee", name: partName, pageId, spaceId });
          if (await part.current?.keep({ version: k.version, data })) kept.current = batch.at(-1);
        }
        return await api<{ seq: number }>("/api/command", { action: "e2ee.append", pageId, version: k.version, client: liveId, data }, accountHeaders());
      };
      let result: { seq: number };
      try {
        result = await append(key);
      } catch (error) {
        // A new space key (someone left): fetch or make it, then once more.
        if ((error as { status?: number }).status !== 409) throw error;
        await openSpace(spaceId, true);
        key = spaceKey(spaceId);
        if (!key) throw error;
        result = await append(key, true);
      }
      if (!pending.current.length) void part.current?.drop();
      if (result.seq === complete.current + 1) complete.current = result.seq;
      notSaved.clear();
      status(pending.current.length ? "unsaved" : "saved");
    } catch (error) {
      pending.current.unshift(...batch);
      status(navigator.onLine ? "failed" : "saved-offline");
      if (navigator.onLine) notSaved.show("text", (error as Error).message, () => void send());
    } finally {
      sending.current = false;
      // Closed: what is kept is the sender's now (settle below).
      if (pending.current.length && !(gone.current && part.current)) timer.current = setTimeout(() => void send(), 2000);
    }
  }, [pageId, spaceId, liveId, status, notSaved, partName]);

  // Locking (button or auto-lock) waits for unsaved changes to go out.
  const settle = useCallback(async () => {
    clearTimeout(timer.current);
    // A save still running does not hold what was written since.
    for (let i = 0; sending.current && i < 40; i++) await new Promise((done) => setTimeout(done, 50));
    clearTimeout(timer.current);
    await send();
  }, [send]);
  useEffect(() => beforeLock(settle), [settle]);
  useEffect(() => {
    const listener = (update: Uint8Array, origin: unknown) => {
      if (origin === "remote" || !editable) return;
      pending.current.push(update);
      status("unsaved");
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void send(), 250);
    };
    doc.on("update", listener);
    return () => {
      doc.off("update", listener);
      void settle();
    };
  }, [doc, editable, send, settle, status]);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      void settle().finally(() => {
        if (!gone.current) return;
        part.current?.close();
        part.current = null;
      });
    };
  }, [settle]);

  useEffect(() => {
    status("loading");
    void load();
    // A hidden tab does not ask; shown again, the stream says what it missed.
    const poll = setInterval(() => document.visibilityState !== "hidden" && void load(), 20_000);
    let source: LiveSource | null = null;
    if (typeof EventSource !== "undefined") {
      const params = new URLSearchParams({ page: pageId, generation: "e2ee", client: liveId });
      source = new LiveSource(`/api/documents/live?${params}`);
      source.onmessage = (event) => {
        let message: { type: string } & Partial<LogEntry>;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }
        if (message.type === "ready") void load();
        else if (message.type === "revoked") source?.close();
        else if (message.type === "e2ee" && message.data && message.version && message.seq) {
          const { seq, version, data } = message;
          void decrypt("update", version, data)
            .then((update) => {
              Y.applyUpdate(doc, update, "remote");
              if (seq === complete.current + 1) complete.current = seq;
              else void load();
            })
            .catch(() => void load());
        }
      };
    }
    return () => {
      clearInterval(poll);
      source?.close();
    };
  }, [doc, pageId, liveId, load, decrypt, status]);

  const beginWork = useEditorWork(() => (editor && !editor.isDestroyed ? editor.view.dom : null));
  async function upload(file: File) {
    const key = spaceKey(spaceId);
    if (!key || !editor) return;
    if (file.size > MAX_FILE_BYTES) return fail(t("Maximal 50 MB pro Datei.", "At most 50 MB per file."));
    if (needsConnection()) return;
    setUploading(true);
    const stop = new AbortController();
    const arrived = beginWork({ file: file.name, cancel: () => stop.abort() });
    try {
      // A file that cannot be read (#799): named, not a raw browser error.
      await ensureReadable(file);
      const sealed = await e2ee.encryptFile(key, pageId, { name: file.name, mime: file.type, bytes: new Uint8Array(await file.arrayBuffer()) });
      const form = new FormData();
      form.set("pageId", pageId);
      form.set("purpose", "e2ee");
      form.set("file", new Blob([sealed as Uint8Array<ArrayBuffer>], { type: "application/octet-stream" }), "encrypted.bin");
      const result = await trayUpload<{ id: string }>(form, file.name, stop.signal);
      if (stop.signal.aborted) return;
      // Closed meanwhile, e.g. locked by itself. The editor goes a moment
      // after its page does: in between it would take the file and lose it.
      if (editor.isDestroyed || !editor.view.dom.isConnected)
        return showNotice(t(`„${file.name}“ wurde hochgeladen, aber nicht in die Seite eingefügt. Bitte füge die Datei noch einmal ein.`, `“${file.name}” was uploaded but not added to the page. Please add the file again.`));
      editor
        .chain()
        .focus()
        .insertContent({ type: "encryptedFile", attrs: { fileId: result.id, name: file.name, mime: file.type, size: file.size } })
        .run();
    } catch (error) {
      if (!isCancelled(error) && !stop.signal.aborted) fail((error as Error).message);
    } finally {
      arrived();
      setUploading(false);
    }
  }

  const state = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      e
        ? {
            bold: e.isActive("bold"),
            italic: e.isActive("italic"),
            inlineCode: e.isActive("code"),
            h1: e.isActive("heading", { level: 1 }),
            h2: e.isActive("heading", { level: 2 }),
            bullet: e.isActive("bulletList"),
            ordered: e.isActive("orderedList"),
            task: e.isActive("taskList"),
            quote: e.isActive("blockquote"),
            code: e.isActive("codeBlock"),
          }
        : null,
  });
  const button = (label: string, active: boolean | undefined, run: () => void, icon: React.ReactNode) => (
    <button type="button" className={`icon-button ${active ? "active" : ""}`} title={label} aria-label={label} aria-pressed={!!active} onMouseDown={(e) => e.preventDefault()} onClick={run}>
      {icon}
    </button>
  );
  const chain = () => editor!.chain().focus();
  return (
    <div className="e2ee-document">
      <div ref={toolbarKeys} className="e2ee-toolbar" role="toolbar" aria-label={t("Formatierung", "Formatting")}>
        <span className="e2ee-badge" title={t("Ende-zu-Ende-verschlüsselt: Der Server sieht nur Chiffretext.", "End-to-end encrypted: the server only sees ciphertext.")}>
          <LockKey size={14} weight="fill" />
          {t("Ende-zu-Ende-verschlüsselt", "End-to-end encrypted")}
        </span>
        {editable && editor && state && (
          <>
            {button(t("Fett", "Bold"), state.bold, () => chain().toggleBold().run(), <TextB size={16} />)}
            {button(t("Kursiv", "Italic"), state.italic, () => chain().toggleItalic().run(), <TextItalic size={16} />)}
            {button(t("Inline-Code", "Inline code"), state.inlineCode, () => chain().toggleCode().run(), <CodeSimple size={16} />)}
            {button(t("Überschrift 1", "Heading 1"), state.h1, () => chain().toggleHeading({ level: 1 }).run(), <TextHOne size={16} />)}
            {button(t("Überschrift 2", "Heading 2"), state.h2, () => chain().toggleHeading({ level: 2 }).run(), <TextHTwo size={16} />)}
            {button(t("Aufzählung", "Bulleted list"), state.bullet, () => chain().toggleBulletList().run(), <ListBullets size={16} />)}
            {button(t("Nummerierte Liste", "Numbered list"), state.ordered, () => chain().toggleOrderedList().run(), <ListNumbers size={16} />)}
            {button(t("Aufgabenliste", "Task list"), state.task, () => chain().toggleTaskList().run(), <CheckSquare size={16} />)}
            {button(t("Zitat", "Quote"), state.quote, () => chain().toggleBlockquote().run(), <Quotes size={16} />)}
            {button(t("Codeblock", "Code block"), state.code, () => chain().toggleCodeBlock().run(), <Code size={16} />)}
            {aiWrite === "ok" && button(t("KI auf diesem Gerät", "AI on this device"), !!aiRequest, openAi, <Sparkle size={16} weight="fill" />)}
            {button(
              uploading ? t("Wird verschlüsselt hochgeladen …", "Uploading encrypted …") : t("Datei oder Bild verschlüsselt hinzufügen", "Add an encrypted file or image"),
              false,
              () => uploadRef.current?.click(),
              <FileArrowUp size={16} />,
            )}
            <input
              ref={uploadRef}
              type="file"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void upload(file);
              }}
            />
          </>
        )}
        <span className="e2ee-toolbar-end">
          <button
            type="button"
            className="text-button"
            disabled={!editor || !loaded}
            title={t("Im Browser entschlüsselt als Markdown speichern", "Save decrypted as Markdown, in the browser")}
            onClick={() => editor && download(`${exportName(title) || "flowplan"}.md`, documentMarkdown(editor.getJSON() as JsonNode, title), "text/markdown")}
          >
            <DownloadSimple size={14} /> {t("Markdown (entschlüsselt)", "Markdown (decrypted)")}
          </button>
          <a className="text-button" href={`/api/e2ee/spaces/${spaceId}/archive`} download>
            <DownloadSimple size={14} /> {t("Verschlüsseltes Archiv", "Encrypted archive")}
          </a>
        </span>
      </div>
      {!loaded && (
        <LoadState
          error={failed}
          name={title}
          onRetry={() => {
            setFailed(null);
            void load();
          }}
        >
          <p className="muted">{t("Wird entschlüsselt …", "Decrypting …")}</p>
        </LoadState>
      )}
      <EditorContent editor={editor} />
      <TaskStatusMenu editor={editor} target={statusMenu} onClose={() => setStatusMenu(null)} />
      {aiRequest && editor && (
        <AiWriter key={`${aiRequest.kind}-${aiRequest.from}-${aiRequest.to}`} editor={editor} pageId={pageId} request={aiRequest} encrypted onClose={() => setAiRequest(null)} />
      )}
    </div>
  );
}
