"use client";
// Writing a comment or reply (page, record and text comments, #314/#450):
// formatting, "@" for people and for pages and records, attachments (button,
// drag & drop, paste) and previews of the first links.
import { commentKeySends } from "@/modules/editor-kit/comment-keys";
import { checkEditorResponse, editorFailure } from "./editor-refusal";
import { useSubscription, useLayoutSync } from "@/modules/ui/ui/effects";
import { UnreadableFile } from "@/modules/ui/unreadable-file";
import { isCancelled, postUpload } from "@/modules/ui/upload-progress";
import { resolveDropped, takeDropped, type Dropped } from "@/modules/files/dropped-files";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import { serverMessage } from "@/modules/i18n/server-message";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Node, Extension, isAndroid, isiOS } from "@tiptap/core";
import { Plugin, Selection } from "@tiptap/pm/state";
import {
  useRef,
  useState,
  useId,
  type ReactNode,
} from "react";
import {
  TextB,
  TextItalic,
  TextUnderline,
  TextStrikethrough,
  Code,
  ListBullets,
  ListNumbers,
  Quotes,
  Link,
  At,
  Paperclip,
  TextAa,
} from "@phosphor-icons/react";
import {
  attachmentFileId,
  normalizeCommentContent,
  plainCommentContent,
  commentText,
  safeCommentLink,
  MAX_COMMENT_ATTACHMENTS,
  MAX_COMMENT_PREVIEWS,
  type CommentAttachment,
  type CommentLinkPreview,
  type CommentNode,
  type CommentPageChoice,
  type CommentPersonChoice,
} from "@/modules/document-model/comment-content";
import { idempotencyHeaders } from "@/modules/platform/idempotency-key";
import { CommentFiles, CommentPreviews } from "./comment-body";
import { PageIcon } from "@/modules/ui/ui/ui";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { AutoLinkRules } from "@/modules/editor-kit/auto-link-plugin";
import { EmojiSuggest, useEmojiSuggest } from "@/modules/ui/ui/emoji-suggest";
const Mention = Node.create({
  name: "mention",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return { userId: { default: null }, label: { default: "" } };
  },
  parseHTML: () => [
    {
      tag: "span[data-comment-mention]",
      getAttrs: (el) => ({
        userId:
          el.getAttribute("data-comment-mention") || null,
        label: el.textContent?.replace(/^@/, ""),
      }),
    },
  ],
  renderHTML: ({ node }) => [
    "span",
    {
      "data-comment-mention": node.attrs.userId || "",
      class: "comment-mention",
    },
    "@" + node.attrs.label,
  ],
});
// A page or record named with "@" (#450); shown as its title, stored by id.
const PageMention = Node.create({
  name: "pageMention",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return { pageId: { default: null }, rowId: { default: null }, label: { default: "" }, noAccess: { default: false } };
  },
  parseHTML: () => [
    {
      tag: "span[data-comment-page]",
      getAttrs: (el) => ({
        pageId: el.getAttribute("data-comment-page"),
        rowId: el.getAttribute("data-comment-row") || null,
        label: el.textContent || "",
      }),
    },
  ],
  renderHTML: ({ node }) => [
    "span",
    {
      "data-comment-page": node.attrs.pageId || "",
      ...(!!node.attrs.rowId && { "data-comment-row": node.attrs.rowId }),
      class: `comment-page-mention${node.attrs.noAccess ? " no-access" : ""}`,
    },
    node.attrs.noAccess ? "🔒" : node.attrs.label || "…",
  ],
});
type PersonChoice = CommentPersonChoice;
type PageChoice = CommentPageChoice;
type MentionChoice = ({ kind: "person" } & PersonChoice) | ({ kind: "page"; id: string; pageKind: string } & Omit<PageChoice, "kind">);
// The http(s) links of a comment, in order (for the previews).
function contentLinks(node: CommentNode, out: string[] = []) {
  for (const mark of node.marks || [])
    if (mark.type === "link" && /^https?:/i.test(mark.attrs?.href || "") && !out.includes(mark.attrs!.href)) out.push(mark.attrs!.href);
  node.content?.forEach((c) => contentLinks(c, out));
  return out;
}
const withoutAttrs = (node: CommentNode): CommentNode => {
  const rest = { ...node };
  delete rest.attrs;
  return rest;
};
type MentionRange = {
  from: number;
  to: number;
  query: string;
  manual: boolean;
};
// A plain field typed into while the composer loaded (modules/comments/ui/page-comment-field.tsx):
// once the editor exists, it takes the field's latest text, and its focus
// when the field had it, in one task – so no key is left without a target.
// Not while an IME composition runs or the caret is not at the text's end:
// the field calls the attempt again then (`bind`).
export type FieldTakeOver = {
  field: { current: HTMLTextAreaElement | null };
  composing: { current: boolean };
  done: () => void;
  bind: (attempt: () => void) => void;
};
export function CommentComposer({
  body,
  content,
  onChange,
  label,
  pageId,
  rowId,
  autoFocus = false,
  disabled = false,
  attachments = true,
  initialFiles,
  compact = false,
  trailing,
  onEscape,
  placeholder,
  takeOver,
}: {
  takeOver?: FieldTakeOver;
  body: string;
  content?: CommentNode | null;
  onChange: (body: string, content: CommentNode) => void;
  label: string;
  pageId: string;
  rowId?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  // Files can be attached (#450); off where uploads are not possible.
  attachments?: boolean;
  // Dropped or pasted on the plain field before (modules/files/dropped-files.ts).
  initialFiles?: Dropped;
  // The compact field of the comments panel: one line that grows with the text,
  // no label or formatting row (the "Aa" button brings it back), the icons
  // for files and mentions under the text with `trailing` (the send button).
  compact?: boolean;
  trailing?: ReactNode;
  onEscape?: () => void;
  // The grey text of the empty compact field ("Reply …").
  placeholder?: string;
}) {
  const t = useT();
  const keyHints = useKeyboardHints();
  const [formatting, setFormatting] = useState(false);
  const listId = useId();
  const [error, setError] = useState(""),
    [mention, setMention] = useState<MentionRange | null>(null),
    [choices, setChoices] = useState<MentionChoice[]>([]),
    [choice, setChoice] = useState(0),
    [loading, setLoading] = useState(false),
    [searchError, setSearchError] = useState(""),
    [link, setLink] = useState<string | null>(null),
    [, render] = useState(0);
  // Attachments and link previews live in the doc node's attrs (#450).
  const files = content?.attrs?.attachments || [],
    previews = content?.attrs?.previews || [];
  const [uploading, setUploading] = useState<string[]>([]);
  const dismissed = useRef(new Set<string>());
  const fileInput = useRef<HTMLInputElement>(null);
  const live = useRef({ onChange, onEscape, mention, choices, choice, files, previews, content });
  live.current = { onChange, onEscape, mention, choices, choice, files, previews, content };
  const emit = (doc: CommentNode, next: { files?: CommentAttachment[]; previews?: CommentLinkPreview[] } = {}) => {
    const attachments = next.files ?? live.current.files,
      shown = next.previews ?? live.current.previews;
    const value: CommentNode = {
      ...withoutAttrs(doc),
      ...((!!attachments.length || !!shown.length) &&
        { attrs: { ...(!!attachments.length && { attachments }), ...(!!shown.length && { previews: shown }) } }),
    };
    live.current.content = value;
    live.current.files = attachments;
    live.current.previews = shown;
    live.current.onChange(commentText(value), value);
  };
  const field = useRef<HTMLFieldSetElement>(null);
  const selectMention = useRef<(person: MentionChoice) => void>(() => {});
  // Emoji suggestions after ":" (#388), as in the document.
  const emojiSuggest = useEmojiSuggest();
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
        horizontalRule: false,
        link: { openOnClick: false, isAllowedUri: safeCommentLink },
      }),
      Mention,
      PageMention,
      // The workspace's automatic links (#202), as long as comments allow them.
      AutoLinkRules.configure({ allow: safeCommentLink }),
      emojiSuggest.extension,
      Extension.create({
        name: "commentLimits",
        addProseMirrorPlugins() {
          return [
            new Plugin({
              filterTransaction(transaction) {
                if (!transaction.docChanged) return true;
                try {
                  normalizeCommentContent(transaction.doc.toJSON());
                  return true;
                } catch (e) {
                  queueMicrotask(() => setError(e instanceof Error && e.constructor === Error ? serverMessage(e.message) : editorFailure(e)));
                  return false;
                }
              },
            }),
          ];
        },
      }),
    ],
    immediatelyRender: false,
    content: content || plainCommentContent(body),
    editable: !disabled,
    editorProps: {
      attributes: {
        class: "comment-input",
        role: "textbox",
        "aria-autocomplete": "list",
        "aria-expanded": mention ? "true" : "false",
        ...(!!mention && { "aria-controls": listId }),
        ...(!!mention && !!choices[choice] &&
          { "aria-activedescendant": `${listId}-${choices[choice].id}` }),
        "aria-label": label,
        "aria-multiline": "true",
      },
      // Files dropped or pasted into the text become attachments (#450).
      // A dropped package (a Pages document that is a folder) goes up
      // zipped, another folder gets a message (#799).
      handlePaste(_view, event) {
        const pasted = takeDropped(event.clipboardData);
        if (!pasted.length || !attachments) return false;
        uploadDropped.current(pasted);
        return true;
      },
      handleDrop(_view, event) {
        const dropped = takeDropped(event.dataTransfer);
        if (!dropped.length || !attachments) return false;
        event.preventDefault();
        uploadDropped.current(dropped);
        return true;
      },
      handleKeyDown(view, event) {
        if (event.isComposing) return false;
        // The emoji row after ":" (#388) takes its keys first.
        if (emojiSuggest.controller.keyDown(view, event)) return true;
        const state = live.current;
        if (
          state.mention &&
          ["ArrowDown", "ArrowUp", "Enter", "Escape"].includes(event.key)
        ) {
          if (event.key === "Escape") {
            setMention(null);
            return true;
          }
          if (state.choices.length && event.key === "Enter") {
            selectMention.current(
              state.choices[state.choice] || state.choices[0],
            );
            return true;
          }
          if (
            state.choices.length &&
            ["ArrowDown", "ArrowUp"].includes(event.key)
          ) {
            setChoice(
              (n) =>
                (n +
                  (event.key === "ArrowDown" ? 1 : -1) +
                  state.choices.length) %
                state.choices.length,
            );
            return true;
          }
          if (compact && event.key === "Enter") return true;
        }
        if (event.key === "Escape" && state.onEscape) {
          state.onEscape();
          return true;
        }
        if (commentKeySends(event, compact)) {
          view.dom.closest("form")?.requestSubmit();
          return true;
        }
        return false;
      },
    },
    onCreate: ({ editor }) => {
      editor.view.dom.classList.remove("tiptap");
      if (takeOver) {
        const attempt = () => {
          const el = takeOver.field.current;
          if (editor.isDestroyed || !el) return;
          const focused = document.activeElement === el;
          if (takeOver.composing.current || (focused && (el.selectionStart !== el.value.length || el.selectionEnd !== el.value.length))) return;
          editor.commands.setContent(plainCommentContent(el.value), { emitUpdate: true });
          editor.view.dispatch(editor.view.state.tr.setSelection(Selection.atEnd(editor.view.state.doc)));
          takeOver.done();
          if (focused) editor.view.focus();
        };
        takeOver.bind(attempt);
        attempt();
        return;
      }
      // The caret at the end, the focus a frame later (the field may only
      // just have been placed, e.g. in the margin) – as Tiptap's
      // focus("end"), except that a field focused in the meantime keeps
      // its selection: focus("end") put the caret back at the end over it,
      // and all of an edited comment selected to type it anew became text
      // added at its end.
      const { view } = editor;
      if (!autoFocus || view.hasFocus()) return;
      view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)));
      // Phones need the focus right away for their keyboard (as in Tiptap).
      if (isiOS() || isAndroid()) view.focus();
      requestAnimationFrame(() => {
        if (editor.isDestroyed || view.hasFocus()) return;
        view.focus();
        editor.commands.scrollIntoView();
      });
    },
    onUpdate: ({ editor }) => {
      emit(normalizeCommentContent(editor.getJSON()));
      setError("");
    },
    onMount: ({ editor }) => {
      editor.view.dom.classList.remove("tiptap");
    },
    onTransaction: ({ editor, transaction }) => {
      render((n) => n + 1);
      const pending = live.current.mention;
      if (pending?.manual) {
        if (
          transaction.docChanged ||
          (editor.isFocused &&
            (editor.state.selection.from !== pending.from ||
              editor.state.selection.to !== pending.to))
        )
          setMention(null);
        return;
      }
      const { $from, empty } = editor.state.selection;
      const match =
        empty &&
        /(?:^|\s)@([\p{L}\p{M}\p{N} ._-]{0,80})$/u.exec(
          $from.parent.textBetween(0, $from.parentOffset, "", "\uFFFC"),
        );
      setMention(
        match
          ? {
              from: $from.pos - match[1].length - 1,
              to: $from.pos,
              query: match[1],
              manual: false,
            }
          : null,
      );
    },
  });
  selectMention.current = (picked) => {
    const range = live.current.mention;
    if (!editor || !range || disabled) return;
    editor
      .chain()
      .focus()
      .insertContentAt({ from: range.from, to: range.to }, [
        picked.kind === "page"
          ? { type: "pageMention", attrs: { pageId: picked.pageId, rowId: picked.rowId || null, label: (picked.title || "").slice(0, 200) } }
          : { type: "mention", attrs: { userId: picked.id, label: picked.name.slice(0, 200) } },
        { type: "text", text: " " },
      ])
      .run();
    setMention(null);
    setChoices([]);
  };
  useLayoutSync(() => {
    if (!editor || editor.isDestroyed || !field.current) return;
    const next = withoutAttrs(content || plainCommentContent(body));
    if (
      JSON.stringify(withoutAttrs(normalizeCommentContent(editor.getJSON()))) !==
      JSON.stringify(next)
    )
      editor.commands.setContent(next, { emitUpdate: false });
  }, [editor, body, content]);
  // Uploads go one after the other to the comment's page (POST /api/upload,
  // purpose=comment): the same checks and limits as every upload.
  const uploadScope = useRef<{ pageId: string; rowId?: string; signal: AbortSignal } | null>(null);
  const reserved = useRef(0);
  useLayoutSync(() => {
    const controller = new AbortController();
    uploadScope.current = attachments ? { pageId, rowId, signal: controller.signal } : null;
    reserved.current = 0;
    return () => controller.abort();
  }, [pageId, rowId, attachments]);
  const uploadFailed = t("Die Datei konnte nicht hochgeladen werden. Versuche es noch einmal.", "The file could not be uploaded. Try again.");
  const uploadDropped = useRef<(dropped: Dropped) => void>(() => {});
  uploadDropped.current = (dropped) => {
    const scope = uploadScope.current;
    if (!scope || scope.signal.aborted || disabled) return;
    const { signal } = scope;
    setError("");
    resolveDropped(dropped)
      .then(({ files, errors }) => {
        if (signal.aborted) return;
        if (errors.length) setError(errors.map((e) => e instanceof Error ? e.message : uploadFailed).join(" "));
        return upload(files, scope);
      })
      .catch(() => {
        if (!signal.aborted) setError(uploadFailed);
      });
  };
  async function upload(picked: File[], scope = uploadScope.current) {
    if (!editor || editor.isDestroyed || !scope || scope.signal.aborted || disabled || !picked.length) return;
    const { pageId, rowId, signal } = scope;
    const room = MAX_COMMENT_ATTACHMENTS - live.current.files.length - reserved.current;
    if (picked.length > room) {
      setError(t(`Höchstens ${MAX_COMMENT_ATTACHMENTS} Anhänge pro Kommentar.`, `At most ${MAX_COMMENT_ATTACHMENTS} attachments per comment.`));
      picked = picked.slice(0, Math.max(0, room));
    }
    reserved.current += picked.length;
    setUploading((now) => [...now, ...picked.map((file) => file.name)]);
    for (const file of picked) {
      try {
        if (signal.aborted || editor.isDestroyed) continue;
        const form = new FormData();
        form.set("pageId", pageId);
        if (rowId) form.set("rowId", rowId);
        form.set("purpose", "comment");
        form.set("file", file);
        const response = await postUpload(form, { headers: idempotencyHeaders(), signal });
        await checkEditorResponse(response);
        const data = await response.json();
        if (signal.aborted || editor.isDestroyed) continue;
        const id = attachmentFileId(data?.url);
        if (!id || live.current.files.some((file) => attachmentFileId(file.src) === id)) {
          setError(uploadFailed);
          continue;
        }
        const attachment: CommentAttachment = { src: data.url, name: data.name || file.name, mime: data.mime || file.type, size: file.size };
        emit(normalizeCommentContent(editor.getJSON()), { files: [...live.current.files, attachment] });
      } catch (e) {
        if (!signal.aborted && !isCancelled(e)) setError(e instanceof UnreadableFile ? e.message : editorFailure(e, uploadFailed));
      } finally {
        if (!signal.aborted) reserved.current--;
        setUploading((now) => {
          const at = now.indexOf(file.name);
          return at < 0 ? now : [...now.slice(0, at), ...now.slice(at + 1)];
        });
      }
    }
  }
  const initialDrop = useRef<{ pageId: string; rowId?: string; started: boolean } | null>(null);
  useSubscription(() => {
    const scope = uploadScope.current;
    if (!editor || !scope || !initialFiles?.length || !attachments || disabled) return () => {};
    const drop = initialDrop.current ??= { pageId, rowId, started: false };
    if (drop.pageId !== pageId || drop.rowId !== rowId || drop.started) return () => {};
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || scope.signal.aborted || drop.started) return;
      drop.started = true;
      uploadDropped.current(initialFiles);
    });
    return () => {
      cancelled = true;
    };
  }, [editor, initialFiles, attachments, disabled, pageId, rowId]);
  const removeFile = (index: number) => {
    if (!editor) return;
    emit(normalizeCommentContent(editor.getJSON()), { files: live.current.files.filter((_, i) => i !== index) });
  };
  // Previews of the first links (#450): what GET /api/embed finds for them
  // (server-side and SSRF-safe, modules/document-model/oembed.ts); a removed one stays away.
  const links = contentLinks(content || plainCommentContent(body)).join("\n");
  useSubscription(() => {
    if (!editor) return () => {};
    const wanted = links ? links.split("\n").filter((url) => !dismissed.current.has(url)).slice(0, MAX_COMMENT_PREVIEWS) : [];
    const kept = live.current.previews.filter((p) => wanted.includes(p.url));
    if (kept.length !== live.current.previews.length) emit(normalizeCommentContent(editor.getJSON()), { previews: kept });
    const missing = wanted.filter((url) => !kept.some((p) => p.url === url));
    if (!missing.length) return () => {};
    let active = true;
    const loadPreviews = async () => {
      const found: CommentLinkPreview[] = [];
      for (const url of missing) {
        if (!active || editor.isDestroyed) return;
        try {
          const response = await fetch(`/api/embed?url=${encodeURIComponent(url)}`, { cache: "no-store" });
          if (!response.ok) continue;
          const card = await response.json();
          const host = new URL(url).hostname;
          found.push(
            card.kind === "card"
              ? { url, title: String(card.title || ""), site: String(card.provider || host), description: String(card.description || ""), image: String(card.image || "") }
              : { url, title: String(card.provider || host), site: host, description: "", image: "" },
          );
        } catch {
          continue;
        }
      }
      if (!active || editor.isDestroyed || !found.length) return;
      const now = contentLinks(normalizeCommentContent(editor.getJSON()));
      const next = [...live.current.previews, ...found.filter((p) => now.includes(p.url) && !live.current.previews.some((q) => q.url === p.url))]
        .sort((a, b) => now.indexOf(a.url) - now.indexOf(b.url))
        .slice(0, MAX_COMMENT_PREVIEWS);
      emit(normalizeCommentContent(editor.getJSON()), { previews: normalizeCommentContent({ type: "doc", content: [{ type: "paragraph" }], attrs: { previews: next } }).attrs?.previews || [] });
    };
    const timer = setTimeout(() => {
      loadPreviews().catch((error) => {
        if (active && !editor.isDestroyed) setError(editorFailure(error));
      });
    }, 700);
    return () => {
      active = false;
      clearTimeout(timer);
    };
    // oxlint-disable-next-line react/exhaustive-deps
  }, [editor, links, pageId, rowId]);
  const removePreview = (url: string) => {
    if (!editor) return;
    dismissed.current.add(url);
    emit(normalizeCommentContent(editor.getJSON()), { previews: live.current.previews.filter((p) => p.url !== url) });
  };
  useLayoutSync(() => {
    if (field.current && editor && !editor.isDestroyed) editor.setEditable(!disabled);
  }, [editor, disabled]);
  const mentionQuery = mention?.query;
  useSubscription(() => {
    if (mentionQuery === undefined) {
      setChoices([]);
      return () => {};
    }
    const controller = new AbortController();
    setLoading(true);
    setSearchError("");
    setChoice(0);
    setChoices([]);
    const timeout = setTimeout(() => {
      controller.abort();
      setLoading(false);
      setSearchError(t("Die Personensuche hat zu lange gedauert. Bitte erneut suchen.", "The person search took too long. Please search again."));
    }, 8000);
    const timer = setTimeout(() => {
      const query = `page=${pageId}${rowId ? `&row=${rowId}` : ""}&q=${encodeURIComponent(mentionQuery)}`;
      const load = async <T,>(path: string): Promise<T> => {
        const r = await fetch(`${path}?${query}`, { signal: controller.signal, cache: "no-store" });
        await checkEditorResponse(r);
        return await r.json();
      };
      // People with access, then pages and records the author may read (#450).
      Promise.allSettled([
        load<PersonChoice[]>("/api/threads/mentions"),
        load<PageChoice[]>("/api/threads/pages"),
      ])
        .then(([people, pages]) => {
          if (controller.signal.aborted) return;
          const failures: string[] = [];
          if (people.status === "rejected") failures.push(editorFailure(people.reason, t("Personen konnten nicht geladen werden.", "People could not be loaded.")));
          if (pages.status === "rejected") failures.push(editorFailure(pages.reason, t("Seiten konnten nicht geladen werden.", "Pages could not be loaded.")));
          setSearchError(failures.join(" "));
          setChoices([
            ...(people.status === "fulfilled" ? people.value : []).map((p) => ({ kind: "person" as const, ...p })),
            ...(pages.status === "fulfilled" ? pages.value : []).map(({ kind, ...p }) => ({ ...p, kind: "page" as const, pageKind: kind, id: p.rowId ? `${p.pageId}-${p.rowId}` : p.pageId })),
          ]);
        })
        .catch((error) => {
          if (!controller.signal.aborted) setSearchError(editorFailure(error));
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
          clearTimeout(timeout);
        });
    }, 150);
    return () => {
      controller.abort();
      clearTimeout(timer);
      clearTimeout(timeout);
    };
  }, [mentionQuery, pageId, rowId, t]);
  const actions = editor
    ? [
        {
          name: t("Fett", "Bold"),
          icon: TextB,
          active: editor.isActive("bold"),
          run: () => editor.chain().focus().toggleBold().run(),
        },
        {
          name: t("Kursiv", "Italic"),
          icon: TextItalic,
          active: editor.isActive("italic"),
          run: () => editor.chain().focus().toggleItalic().run(),
        },
        {
          name: t("Unterstreichen", "Underline"),
          icon: TextUnderline,
          active: editor.isActive("underline"),
          run: () => editor.chain().focus().toggleUnderline().run(),
        },
        {
          name: t("Durchstreichen", "Strikethrough"),
          icon: TextStrikethrough,
          active: editor.isActive("strike"),
          run: () => editor.chain().focus().toggleStrike().run(),
        },
        {
          name: t("Inline-Code", "Inline code"),
          icon: Code,
          active: editor.isActive("code"),
          run: () => editor.chain().focus().toggleCode().run(),
        },
        {
          name: t("Aufzählung", "Bulleted list"),
          icon: ListBullets,
          active: editor.isActive("bulletList"),
          run: () => editor.chain().focus().toggleBulletList().run(),
        },
        {
          name: t("Nummerierte Liste", "Numbered list"),
          icon: ListNumbers,
          active: editor.isActive("orderedList"),
          run: () => editor.chain().focus().toggleOrderedList().run(),
        },
        {
          name: t("Zitat", "Quote"),
          icon: Quotes,
          active: editor.isActive("blockquote"),
          run: () => editor.chain().focus().toggleBlockquote().run(),
        },
        {
          name: t("Codeblock", "Code block"),
          icon: Code,
          active: editor.isActive("codeBlock"),
          run: () => editor.chain().focus().toggleCodeBlock().run(),
        },
      ]
    : [];
  const mentionButton = (
    <button
      type="button"
      aria-label={t("Person oder Seite erwähnen", "Mention a person or page")}
      title={t("Person oder Seite erwähnen (@)", "Mention a person or page (@)")}
      disabled={!editor || disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        if (editor) {
          setLink(null);
          const { from, to } = editor.state.selection;
          setMention({ from, to, query: "", manual: true });
        }
      }}
    >
      <At />
    </button>
  );
  const attachButtons = attachments && (
      <>
        <button
          type="button"
          aria-label={t("Datei anhängen", "Attach file")}
          title={t("Dateien oder Bilder anhängen (auch per Ziehen oder Einfügen)", "Attach files or images (also by dragging or pasting)")}
          disabled={!editor || disabled || files.length + uploading.length >= MAX_COMMENT_ATTACHMENTS}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => fileInput.current?.click()}
        >
          <Paperclip />
        </button>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          aria-label={t("Dateien zum Anhängen", "Files to attach")}
          onChange={(e) => {
            const picked = [...(e.target.files || [])];
            e.target.value = "";
            if (picked.length) setError("");
            upload(picked).catch(() => setError(uploadFailed));
          }}
        />
      </>
  );
  return (
    <fieldset
      ref={field}
      className={compact ? `comment-composer compact${body.length || files.length || uploading.length ? " filled" : ""}` : "comment-composer"}
      style={compact && placeholder ? ({ "--comment-placeholder": JSON.stringify(placeholder) } as React.CSSProperties) : undefined}
      disabled={disabled}
    >
      <span className={compact ? "sr-only" : "comment-input-label block p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)_theme(--spacing-fixed-4)] [font-size:var(--text-sm)] [font-weight:600]"}>{label}</span>
      {(!compact || formatting) && (
      <div
        className="comment-format-tools flex flex-wrap gap-(--action-gap) p-[theme(--spacing-fixed-4)_theme(--spacing-fixed-8)] [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)]"
        role="toolbar"
        aria-label={`${label}: Formatierung`}
      >
        {actions.map(({ name, icon: Icon, active, run }) => (
          <button
            type="button"
            key={name}
            aria-label={t(`Kommentar: ${name}`, `Comment: ${name}`)}
            title={name}
            aria-pressed={active}
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={run}
          >
            <Icon />
          </button>
        ))}
        <button
          type="button"
          aria-label={t("Kommentar: Link", "Comment: link")}
          title="Link"
          disabled={!editor || disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setMention(null);
            setLink(editor?.getAttributes("link").href || "");
          }}
        >
          <Link />
        </button>
        {!compact && mentionButton}
        {!compact && attachButtons}
      </div>
      )}
      {link !== null && (
        <div className="comment-link-editor">
          <label>
            {t("Linkadresse", "Link address")}
            <input
              aria-label={t("Kommentar-Linkadresse", "Comment link address")}
              value={link}
              onChange={(e) => setLink(e.target.value)}
              autoFocus
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") e.preventDefault();
                if (e.key === "Escape") setLink(null);
              }}
            />
          </label>
          <button
            type="button"
            className="button compact"
            onClick={() => {
              if (!editor) return;
              if (!safeCommentLink(link)) {
                setError(
                  t("Bitte einen gültigen HTTP-, HTTPS- oder E-Mail-Link eingeben.", "Please enter a valid HTTP, HTTPS or e-mail link."),
                );
                return;
              }
              const chain = editor.chain().focus();
              if (editor.state.selection.empty && !editor.isActive("link"))
                chain.insertContent({
                  type: "text",
                  text: link,
                  marks: [{ type: "link", attrs: { href: link } }],
                });
              else chain.extendMarkRange("link").setLink({ href: link });
              chain.run();
              setLink(null);
              setError("");
            }}
          >
            {t("Link übernehmen", "Apply link")}
          </button>
          <button
            type="button"
            className="text-button"
            onClick={() => {
              editor?.chain().focus().extendMarkRange("link").unsetLink().run();
              setLink(null);
            }}
          >
            {t("Link entfernen", "Remove link")}
          </button>
          <button
            type="button"
            className="text-button"
            onClick={() => setLink(null)}
          >
            {t("Abbrechen", "Cancel")}
          </button>
        </div>
      )}
      <div
        className="comment-drop min-w-[0]"
        onDragOver={(e) => {
          if (attachments && !disabled && e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
        onDrop={(e) => {
          if (!attachments || disabled || !e.dataTransfer.files.length || e.defaultPrevented) return;
          e.preventDefault();
          uploadDropped.current(takeDropped(e.dataTransfer));
        }}
      >
        <EditorContent
          editor={editor}
          ref={(host) => {
            // A remounted comment must not inherit document styles or lookups.
            if (host && editor && !editor.isDestroyed) editor.view.dom.classList.remove("tiptap");
          }}
        />
      </div>
      <EmojiSuggest suggest={emojiSuggest} />
      {(files.length > 0 || uploading.length > 0) && <CommentFiles files={files} pending={uploading} onRemove={disabled ? undefined : removeFile} />}
      {previews.length > 0 && <CommentPreviews previews={previews} onRemove={disabled ? undefined : removePreview} />}
      {/* Sending waits for the uploads: the form does not submit meanwhile. */}
      <input
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        value=""
        readOnly={!uploading.length}
        required={uploading.length > 0}
        onChange={() => {}}
        ref={(el) => el?.setCustomValidity(uploading.length ? t("Bitte warte, bis die Anhänge hochgeladen sind.", "Please wait until the attachments are uploaded.") : "")}
      />
      {mention && (
        <div className="comment-mention-picker">
          {mention.manual && (
            <label>
              {t("Person oder Seite suchen", "Search person or page")}
              <input
                aria-label={t("Person oder Seite suchen", "Search person or page")}
                role="combobox"
                aria-expanded="true"
                aria-controls={listId}
                aria-activedescendant={
                  choices[choice]
                    ? `${listId}-${choices[choice].id}`
                    : undefined
                }
                value={mention.query}
                autoFocus
                onChange={(e) =>
                  setMention({
                    ...mention,
                    query: e.target.value.slice(0, 100),
                  })
                }
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (
                    choices.length &&
                    ["ArrowDown", "ArrowUp"].includes(e.key)
                  ) {
                    e.preventDefault();
                    setChoice(
                      (n) =>
                        (n +
                          (e.key === "ArrowDown" ? 1 : -1) +
                          choices.length) %
                        choices.length,
                    );
                  }
                  if (e.key === "Escape") {
                    setMention(null);
                    editor?.commands.focus();
                  }
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (choices[choice]) selectMention.current(choices[choice]);
                  }
                }}
              />
            </label>
          )}
          <div
            id={listId}
            role="listbox"
            aria-label={t("Personen und Seiten", "People and pages")}
          >
            {choices.map((item, index) => (
              <button
                type="button"
                role="option"
                id={`${listId}-${item.id}`}
                aria-selected={choice === index}
                key={`${item.kind}-${item.id}`}
                className={item.kind === "page" ? "comment-mention-page" : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => selectMention.current(item)}
              >
                {item.kind === "page" ? (
                  <>
                    <span>
                      <PageIcon name={shownPageIcon(item.icon, item.rowId ? "record" : item.pageKind)} size={14} />
                      {item.title || t("Ohne Titel", "Untitled")}
                    </span>
                    <small>{item.pageTitle || (item.rowId ? t("Eintrag", "Record||database noun") : t("Seite", "Page"))}</small>
                  </>
                ) : (
                  <>
                    <span>{item.name}</span>
                    <small>{item.email}</small>
                  </>
                )}
              </button>
            ))}
          </div>
          {loading ? (
            <p role="status">{t("Personen und Seiten werden geladen …", "Loading people and pages …")}</p>
          ) : !choices.length && !searchError ? (
            <p role="status">{t("Keine Person oder Seite gefunden.", "No person or page found.")}</p>
          ) : null}
          {searchError && <p role="alert">{searchError}</p>}
          <button
            type="button"
            className="text-button"
            onClick={() => setMention(null)}
          >
            {t("Erwähnung abbrechen", "Cancel mention")}
          </button>
        </div>
      )}
      {error && (
        <p className="inline-comment-error text-comment-error" role="alert">
          {error}
        </p>
      )}
      {compact && (
        <div className="comment-compact-row">
          <button
            type="button"
            aria-label={t("Formatierung", "Formatting")}
            title={t("Formatierung", "Formatting")}
            aria-pressed={formatting}
            disabled={!editor || disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setFormatting((on) => !on)}
          >
            <TextAa />
          </button>
          {attachButtons}
          {mentionButton}
          {trailing}
        </div>
      )}
      <small className={compact && body.length < 4500 ? "sr-only" : "comment-input-hint p-[theme(--spacing-fixed-4)_theme(--spacing-fixed-12)_theme(--spacing-fixed-10)] text-secondary-text"}>
        {body.length.toLocaleString(LOCALE_TAG)} / 5.000
        {!compact && keyHints.visible && ` · ${t(`${keyHints.keys("Mod+Enter")} zum Senden`, `${keyHints.keys("Mod+Enter")} to send`)}`}
      </small>
    </fieldset>
  );
}
