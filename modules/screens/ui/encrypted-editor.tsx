"use client";
// The editor of a page in an end-to-end encrypted space (docs/e2ee-design.md).
// It syncs on its own path: every local Yjs update is encrypted with the
// space key before it leaves the browser and appended to the page's log;
// updates of others arrive as ciphertext (live channel or poll) and are
// decrypted here. From time to time the browser stores the encrypted full
// state as a snapshot so the log stays short. Nothing is cached on the
// device: no IndexedDB copy, no HTML to the server, no AI of the server, no
// comments. In the Flowplan apps on Apple devices the writing assistant and
// the summary run on the device (modules/ai/device.ts) – the decrypted text
// never leaves it.
import { postUpload } from "@/modules/ui/upload-progress";
import { ensureReadable, UnreadableFile } from "@/modules/ui/unreadable-file";
import { useEffectEvent, useMemo, useRef, useState } from "react";
import { useInterval } from "@/modules/ui/ui/browser-effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useEditor, EditorContent, useEditorState } from "@tiptap/react";
import { HeadingFolds } from "@/modules/editor-kit/heading-folds-plugin";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import { FlowTaskItem } from "@/modules/document-model/document-schema";
import { TaskStatusMenu, type TaskStatusTarget } from "@/modules/editor-kit/ui/task-status-menu";
import Placeholder from "@tiptap/extension-placeholder";
import Highlight from "@tiptap/extension-highlight";
import { FlowCode } from "@/modules/document-model/text-marks";
import { textLoaded } from "@/modules/editor-kit/typed-ahead";
import Collaboration from "@tiptap/extension-collaboration";
import { RemoteSelection } from "@/modules/editor-kit/remote-selection";
import { TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { SharedTable } from "@/modules/document-model/table-repair";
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
import { api, ApiError, download, needsConnection } from "@/modules/ui/ui/ui";
import { useT } from "@/modules/i18n/ui/i18n";
import * as e2ee from "@/modules/auth/e2ee";
import { documentMarkdown } from "@/modules/auth/e2ee-markdown";
import { exportName } from "@/modules/shared/export-name";
import type { SaveStatus } from "@/modules/document-model/save-status";
import { AuthNotice, authAction, authMessage } from "@/modules/auth/ui/auth-action";
import { beforeLock, openSpace, spaceKey } from "@/modules/auth/ui/e2ee-store";
import { ACCOUNT_HEADER } from "@/modules/shared/account-header";
import { accountHeaders, openPartWriter, waitingParts, type PartWriter, type SealedPart } from "@/modules/unsent/ui/unsent-store";
import { idempotencyHeaders } from "@/modules/platform/idempotency-key";
import { aiTargetPlugin } from "@/modules/editor-kit/target";
import { aiInsertedPlugin, selectionText } from "@/modules/ai/insert";
import { registerAiReader } from "@/modules/editor-kit/editor-bridge";
import { AiWriter, type AiWriterRequest } from "@/modules/ai/ui/ai-writer";
import { useAiAvailability } from "@/modules/ui/ui/ai-context";
import { BlockIdAttribute, blockLinkHref, linkableBlockAt, linkableBlocks, newBlockId, validBlockId } from "@/modules/document-model/block-ids";
import { BlockIds, HeadingLinks } from "@/modules/document-model/block-ids-plugin";
import { showToast } from "@/modules/ui/ui/toast";
import { shortcutLetter } from "@/modules/ui/keymap";

type LogEntry = { seq: number; version: number; data: string };
type Log = { keyVersion: number; snapshot: { upto: number; version: number; data: string } | null; updates: LogEntry[]; more: boolean; pending: number };
// Compact once this many updates pile up behind the snapshot.
const COMPACT_AFTER = 200;
const MAX_FILE_BYTES = 50 * 1024 * 1024;

// A file of the page: stored encrypted, opened in the browser. Images show
// inline; other files download decrypted.
function encryptedFileNode(spaceId: string, pageId: string) {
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
        let destroyed = false;
        const name = String(node.attrs.name || "");
        const mime = String(node.attrs.mime || "");
        let url = "";
        const fetchPlain = async () => {
          const response = await fetch(`/api/files/${node.attrs.fileId}`, { cache: "no-store" });
          if (!response.ok) throw new Error(String(response.status));
          const file = await e2ee.decryptFile((v) => spaceKey(spaceId, v), pageId, new Uint8Array(await response.arrayBuffer()));
          return new Blob([file.bytes], { type: file.mime || "application/octet-stream" });
        };
        if (mime.startsWith("image/")) {
          const img = document.createElement("img");
          img.alt = name;
          dom.append(img);
          fetchPlain()
            .then((blob) => {
              if (destroyed) return;
              url = URL.createObjectURL(blob);
              img.src = url;
            })
            .catch(() => dom.classList.add("failed"));
        } else {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "e2ee-file-download";
          button.textContent = `🔒 ${name}`;
          button.onclick = () => {
            dom.classList.remove("failed");
            fetchPlain().then((blob) => {
              if (destroyed) return;
              const link = document.createElement("a");
              link.href = URL.createObjectURL(blob);
              link.download = name || "file";
              setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
              link.click();
            }).catch(() => dom.classList.add("failed"));
          };
          dom.append(button);
        }
        return {
          dom,
          destroy() {
            destroyed = true;
            if (url) URL.revokeObjectURL(url);
          },
        };
      };
    },
  });
}

// Block links work inside encrypted pages too (#88); the server cannot
// show a preview of them, and only people with the key can give a block
// its id.
function encryptedSession(spaceId: string, pageId: string) {
  let copy: ((pos: number) => void) | null = null;
  return {
    doc: new Y.Doc(),
    liveId: crypto.randomUUID(),
    // The account that writes here, also for what is sent while closing.
    account: accountHeaders(),
    fileNode: encryptedFileNode(spaceId, pageId),
    async decrypt(purpose: e2ee.Purpose, version: number, data: string, t: ReturnType<typeof useT>) {
      const key = spaceKey(spaceId, version) || (await openSpace(spaceId, true), spaceKey(spaceId, version));
      if (!key) throw new AuthNotice(t("Dir fehlt der Schlüssel für diesen Inhalt.", "You do not have the key for this content."));
      return e2ee.decryptContent(key, e2ee.fromBase64(data), e2ee.contentContext(purpose, pageId, version));
    },
    copyBlockLink: (pos: number) => copy?.(pos),
    bindCopyLink(handler: (pos: number) => void) {
      copy = handler;
      return () => { copy = null; };
    },
  };
}

// `keep` gets the ciphertext before it is sent; `again`: under a new key.
type KeepSealed = (sealed: SealedPart, again: boolean) => Promise<void>;
async function appendBatch(batch: Uint8Array[], spaceId: string, pageId: string, liveId: string, account: Record<string, string>, t: ReturnType<typeof useT>, keep: KeepSealed) {
  const key = spaceKey(spaceId);
  if (!key) throw new AuthNotice(t("Bitte zuerst entsperren.", "Please unlock first."));
  const update = Y.mergeUpdates(batch);
  const append = async (k: e2ee.SpaceKey, again = false) => {
    const data = e2ee.toBase64(await e2ee.encryptContent(k, update, e2ee.contentContext("update", pageId, k.version)));
    await keep({ version: k.version, data }, again);
    return api<{ seq: number }>("/api/command", { action: "e2ee.append", pageId, version: k.version, client: liveId, data }, account);
  };
  try {
    return await append(key);
  } catch (error) {
    // A new space key (someone left): fetch or make it, then once more.
    if (!(error instanceof ApiError) || error.status !== 409) throw error;
    await openSpace(spaceId, true);
    const nextKey = spaceKey(spaceId);
    if (!nextKey) throw error;
    return append(nextKey, true);
  }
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
  // The callbacks change with every render of the page; the sync keeps
  // the latest without reconnecting.
  const report = useLiveRef({ onStatus, onError });
  const status = (value: SaveStatus) => report.current?.onStatus(value);
  const fail = (message: string) => report.current?.onError(message);
  const { doc, liveId, account, fileNode, decrypt, copyBlockLink, bindCopyLink } = useMemo(
    () => encryptedSession(spaceId, pageId),
    [spaceId, pageId],
  );
  // `complete`: every update up to this sequence number is applied here.
  const complete = useRef(0),
    pending = useRef<Uint8Array[]>([]),
    sending = useRef<Promise<boolean> | null>(null),
    loading = useRef<AbortController | null>(null),
    ready = useRef(false),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [loaded, setLoaded] = useState(false);
  const [uploading, setUploading] = useState(false);
  const uploadRef = useRef<HTMLInputElement>(null);
  const [statusMenu, setStatusMenu] = useState<TaskStatusTarget | null>(null);

  const editor = useEditor(
    {
      immediatelyRender: false,
      editable,
      extensions: [
        StarterKit.configure({ code: false, undoRedo: false, link: { openOnClick: false, HTMLAttributes: { rel: "noopener noreferrer", spellcheck: "false" } } }),
        FlowCode,
        TaskList,
        // The states of a task and Ctrl/Cmd+L (#201), as in other documents.
        FlowTaskItem.configure({ nested: true, translate: t, onStatusMenu: (pos, anchor) => setStatusMenu({ pos, anchor }) }),
        Highlight,
        SharedTable.configure({ resizable: false }),
        TableRow,
        TableHeader,
        TableCell,
        Placeholder.configure({ placeholder: t("Schreibe etwas – nur Mitglieder mit Schlüssel können es lesen …", "Write something – only members with the key can read it …") }),
        fileNode,
        Extension.create({ name: "aiTarget", addProseMirrorPlugins: () => [aiTargetPlugin, aiInsertedPlugin] }),
        HeadingFolds.configure({ pageId }),
        BlockIdAttribute,
        BlockIds,
        HeadingLinks.configure({ copy: copyBlockLink }),
        Collaboration.configure({ document: doc }),
        RemoteSelection,
      ],
      editorProps: {
        handleKeyDown: (view, event) => {
          if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && shortcutLetter(event) === "l") {
            event.preventDefault();
            const block = linkableBlockAt(view.state.doc, view.state.selection.from);
            if (block) copyBlockLink(block.pos);
            return true;
          }
          return false;
        },
        attributes: { class: "document-editor e2ee-editor", "aria-label": t("Verschlüsselter Dokumentinhalt", "Encrypted document content") } },
    },
    [doc, editable],
  );
  // Mounted anew, the text is another element.
  useSubscription(() => {
    const mark = () => {
      if (editor && loaded) textLoaded(editor.view.dom);
    };
    mark();
    editor?.on("mount", mark);
    return () => {
      editor?.off("mount", mark);
    };
  }, [editor, loaded]);
  useSubscription(() => bindCopyLink((pos) => {
    if (!editor) return;
    const block = linkableBlocks(editor.state.doc).find((b) => b.pos === pos);
    if (!block) return;
    let id = validBlockId(block.node.attrs.blockId);
    if (!id && editor.isEditable) {
      id = newBlockId();
      editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "blockId", id).setMeta("addToHistory", false));
    }
    if (!id) return report.current?.onError(t("Dieser Block lässt sich nicht verlinken.", "This block cannot be linked."));
    navigator.clipboard
      ?.writeText(`${location.origin}${blockLinkHref({ pageId, blockId: id })}`)
      .then(() => showToast({ text: t("Link zum Block kopiert", "Link to block copied") }))
      .catch(() => report.current?.onError(t("Der Link konnte nicht kopiert werden. Bitte erlaube den Zugriff auf die Zwischenablage.", "The link could not be copied. Please allow access to the clipboard.")));
  }), [bindCopyLink, editor, report, pageId, t]);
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
  useSubscription(() => {
    const unregister = editor && registerAiReader(pageId, null, () => (editor.isDestroyed ? "" : selectionText(editor.state.doc, 0, editor.state.doc.content.size)));
    return () => unregister?.();
  }, [editor, pageId]);

  // Changes not on the server yet, kept on this device only as ciphertext
  // (#1561): encrypted with the space key before they are stored, sent in
  // the background once the page is closed (modules/unsent/ui/unsent-sync.ts).
  const partName = `flowplan-e2ee:${pageId}`;
  const part = useRef<PartWriter<SealedPart> | null>(null);
  // The last change the device holds, and whether the editor is gone.
  const kept = useRef<Uint8Array | undefined>(undefined);
  const gone = useRef(false);
  const release = () => {
    part.current?.close();
    part.current = null;
  };

  // Local changes: merged, encrypted, appended.
  const saveBatch = async () => {
    const batch = pending.current.splice(0);
    status("saving");
    try {
      const result = await appendBatch(batch, spaceId, pageId, liveId, account, t, async (sealed, again) => {
        if (!again && kept.current === batch.at(-1)) return;
        // Someone else signed in meanwhile: nothing goes under their name.
        if (accountHeaders()[ACCOUNT_HEADER] !== account[ACCOUNT_HEADER]) return;
        const writer = part.current ?? openPartWriter<SealedPart>({ kind: "e2ee", name: partName, pageId, spaceId });
        part.current = writer;
        if (await writer?.keep(sealed)) kept.current = batch.at(-1);
      });
      if (!pending.current.length) part.current?.drop().catch(() => console.warn("Kept changes could not be cleared"));
      if (result.seq === complete.current + 1) complete.current = result.seq;
      status(pending.current.length ? "unsaved" : "saved");
      return true;
    } catch (error) {
      pending.current.unshift(...batch);
      status(navigator.onLine ? "failed" : "saved-offline");
      fail(authMessage(error));
      return false;
    }
  };

  const send = function sendBatch(): Promise<boolean> {
    if (sending.current) return sending.current;
    if (!pending.current.length || !ready.current) return Promise.resolve(false);
    clearTimeout(timer.current);
    sending.current = saveBatch().finally(() => {
      sending.current = null;
      // Closed: what the device holds is the background sender's now.
      if (pending.current.length && !(gone.current && kept.current === pending.current.at(-1))) {
        clearTimeout(timer.current);
        timer.current = setTimeout(authAction(async () => {
          await sendBatch();
          if (gone.current) release();
        }, fail), 2000);
      }
    });
    return sending.current;
  };

  // Locking (button or auto-lock) waits for unsaved changes to go out.
  const flush = useEffectEvent(async () => {
    clearTimeout(timer.current);
    while (sending.current || pending.current.length) {
      // A save already running does not hold what was written since.
      const running = !!sending.current;
      if (!(await send()) && !running) break;
    }
  });
  useSubscription(() => beforeLock(() => flush()), []);
  const localChange = useEffectEvent((update: Uint8Array) => {
    if (!editable) return;
    pending.current.push(update);
    status("unsaved");
    clearTimeout(timer.current);
    timer.current = setTimeout(authAction(send, fail), 250);
  });
  const finish = useEffectEvent(() => {
    gone.current = true;
    flush().catch((error) => fail(authMessage(error))).finally(() => {
      if (gone.current) release();
    });
  });
  useSubscription(() => {
    gone.current = false;
    const listener = (update: Uint8Array, origin: Y.Transaction["origin"]) => {
      if (origin !== "remote") localChange(update);
    };
    doc.on("update", listener);
    return () => {
      doc.off("update", listener);
      finish();
      doc.destroy();
    };
  }, [doc]);

  // The encrypted log since the last complete position.
  const load = async (canCompact: boolean, signal: AbortSignal) => {
    try {
      let log: Log;
      do {
        log = await api<Log>(`/api/e2ee/pages/${pageId}/log?after=${complete.current}`, undefined, {}, signal);
        if (signal.aborted) return;
        if (log.snapshot) {
          const update = await decrypt("snapshot", log.snapshot.version, log.snapshot.data, t);
          if (signal.aborted) return;
          Y.applyUpdate(doc, update, "remote");
          complete.current = Math.max(complete.current, log.snapshot.upto);
        }
        for (const entry of log.updates) {
          const update = await decrypt("update", entry.version, entry.data, t);
          if (signal.aborted) return;
          Y.applyUpdate(doc, update, "remote");
          complete.current = Math.max(complete.current, entry.seq);
        }
      } while (log.more);
      if (!ready.current) {
        // Written here earlier and not sent yet (#1561): shown again; the
        // sender in the background sends the ciphertext as it is.
        for (const { content } of await waitingParts<SealedPart>(partName))
          await decrypt("update", content.version, content.data, t).then(
            (update) => Y.applyUpdate(doc, update, "remote"),
            () => console.warn("Kept changes could not be opened"),
          );
        if (signal.aborted) return;
        ready.current = true;
        setLoaded(true);
        if (pending.current.length) await send();
        else status("saved");
      }
      // Many updates since the snapshot: store the encrypted full state.
      if (!signal.aborted && canCompact && log.pending >= COMPACT_AFTER && !pending.current.length && !sending.current) {
        const key = spaceKey(spaceId);
        if (!key) return;
        const upto = complete.current;
        try {
          const data = await e2ee.encryptContent(key, Y.encodeStateAsUpdate(doc), e2ee.contentContext("snapshot", pageId, key.version));
          if (signal.aborted) return;
          await api("/api/command", { action: "e2ee.compact", pageId, upto, version: key.version, data: e2ee.toBase64(data) });
        } catch {
          if (!signal.aborted) fail(t("Momentaufnahme konnte nicht gespeichert werden.", "Could not save the snapshot."));
        }
      }
    } catch (error) {
      if (signal.aborted) return;
      fail(authMessage(error));
      status("failed");
    }
  };

  const refresh = useEffectEvent((canCompact: boolean, reason?: "connect") => {
    if (reason === "connect" && !ready.current) status("loading");
    if (loading.current) return;
    const controller = new AbortController();
    loading.current = controller;
    load(canCompact, controller.signal).finally(() => {
      if (loading.current === controller) loading.current = null;
    }).catch((error) => fail(authMessage(error)));
  });
  useInterval(() => refresh(editable), 20_000);
  useSubscription(() => {
    refresh(editable, "connect");
    let source: EventSource | null = null;
    if (globalThis.EventSource) {
      const params = new URLSearchParams({ page: pageId, generation: "e2ee", client: liveId });
      source = new EventSource(`/api/documents/live?${params}`);
      source.onmessage = (event) => {
        let message: { type: string } & Partial<LogEntry>;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }
        if (message?.type === "ready") refresh(editable);
        else if (message?.type === "revoked") {
          source?.close();
          source = null;
        } else if (message?.type === "e2ee" && message.data && message.version && message.seq) {
          const { seq, version, data } = message;
          decrypt("update", version, data, t)
            .then((update) => {
              if (!source) return;
              Y.applyUpdate(doc, update, "remote");
              if (seq === complete.current + 1) complete.current = seq;
              else refresh(editable);
            })
            .catch(() => { if (source) refresh(editable); });
        }
      };
    }
    return () => {
      loading.current?.abort();
      loading.current = null;
      source?.close();
      source = null;
    };
  }, [doc, pageId, liveId, editable, decrypt, t]);

  const upload = authAction(async (file: File) => {
    const key = spaceKey(spaceId);
    if (!key || !editor) return;
    if (file.size > MAX_FILE_BYTES) return fail(t("Maximal 50 MB pro Datei.", "At most 50 MB per file."));
    if (needsConnection()) return;
    const attach = async () => {
      // A file that cannot be read (#799): named, not a raw browser error.
      await ensureReadable(file);
      const sealed = await e2ee.encryptFile(key, pageId, { name: file.name, mime: file.type, bytes: new Uint8Array(await file.arrayBuffer()) });
      const form = new FormData();
      form.set("pageId", pageId);
      form.set("purpose", "e2ee");
      form.set("file", new Blob([sealed], { type: "application/octet-stream" }), "encrypted.bin");
      const response = await postUpload(form, { headers: idempotencyHeaders() });
      if (!response.ok) return fail(t("Hochladen fehlgeschlagen. Versuche es noch einmal.", "Upload failed. Try again."));
      const result = await response.json();
      if (editor.isDestroyed || !report.current) return;
      editor
        .chain()
        .focus()
        .insertContent({ type: "encryptedFile", attrs: { fileId: result.id, name: file.name, mime: file.type, size: file.size } })
        .run();
    };
    setUploading(true);
    await attach().catch((error) => {
      fail(error instanceof UnreadableFile ? t("Datei nicht lesbar.", "Could not read the file.") : t("Hochladen fehlgeschlagen.", "Upload failed."));
    }).finally(() => {
      if (report.current) setUploading(false);
    });
  }, fail);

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
  const uploadLabel = uploading ? t("Wird verschlüsselt hochgeladen …", "Uploading encrypted …") : t("Datei oder Bild verschlüsselt hinzufügen", "Add an encrypted file or image");
  return (
    <div className="e2ee-document">
      <div className="e2ee-toolbar position-sticky top-[0] z-2 flex flex-wrap items-center gap-fixed-4 mb-fixed-12 p-[theme(--spacing-fixed-6)_0] [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)] [background:var(--bg)]" role="toolbar" aria-label={t("Formatierung", "Formatting")}>
        <span className="e2ee-badge mr-fixed-8 p-[theme(--spacing-fixed-2)_theme(--spacing-fixed-8)] rounded-control" title={t("Ende-zu-Ende-verschlüsselt: Der Server sieht nur Chiffretext.", "End-to-end encrypted: the server only sees ciphertext.")}>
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
            <button type="button" className="icon-button" title={uploadLabel} aria-label={uploadLabel} aria-pressed={false} onMouseDown={(e) => e.preventDefault()} onClick={() => uploadRef.current?.click()}>
              <FileArrowUp size={16} />
            </button>
            <input
              ref={uploadRef}
              type="file"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) upload(file);
              }}
            />
          </>
        )}
        <span className="e2ee-toolbar-end flex flex-wrap gap-fixed-8">
          <button
            type="button"
            className="text-button"
            disabled={!editor || !loaded}
            title={t("Im Browser entschlüsselt als Markdown speichern", "Save decrypted as Markdown, in the browser")}
            onClick={() => editor && download(`${exportName(title) || "flowplan"}.md`, documentMarkdown(editor.getJSON(), title), "text/markdown")}
          >
            <DownloadSimple size={14} /> {t("Markdown (entschlüsselt)", "Markdown (decrypted)")}
          </button>
          <a className="text-button" href={`/api/e2ee/spaces/${spaceId}/archive`} download>
            <DownloadSimple size={14} /> {t("Verschlüsseltes Archiv", "Encrypted archive")}
          </a>
        </span>
      </div>
      {!loaded && <p className="muted">{t("Wird entschlüsselt …", "Decrypting …")}</p>}
      <EditorContent editor={editor} />
      <TaskStatusMenu editor={editor} target={statusMenu} onClose={() => setStatusMenu(null)} />
      {aiRequest && editor && (
        <AiWriter key={`${aiRequest.kind}-${aiRequest.from}-${aiRequest.to}`} editor={editor} pageId={pageId} request={aiRequest} encrypted onClose={() => setAiRequest(null)} />
      )}
    </div>
  );
}
