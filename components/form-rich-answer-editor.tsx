"use client";
// The editor of a formatted answer (#1269), loaded on demand by
// components/form-rich-answer.tsx: paragraphs, bullet and numbered lists,
// bold, italic, inline code and links – and, where the answer goes into
// the record's document, pictures (chosen, pasted or dropped). It reads
// and writes the dialect of lib/form-rich-text.ts.
//
// A fixed toolbar above the text (no floating bar, so it works the same
// with a keyboard, a screen reader and on a phone): ⌘/Ctrl B bold, I
// italic, E code, K link; "- " or "1. " at the start of a line starts a
// list. Pictures stay in the browser until the answer is sent
// (components/form-rich-images.ts); a member's in-app form stores them
// right away (`upload`).
import { useEffect, useMemo, useRef, useState } from "react";
import { useEditor, EditorContent, type Editor } from "@tiptap/react";
import { PlainTextCopy } from "@/lib/block-plain-text";
import { NativeUndo } from "@/lib/native-undo";
import StarterKit from "@tiptap/starter-kit";
import { SafeCommands } from "@/lib/safe-commands";
import { Node, type JSONContent } from "@tiptap/core";
import { Code, ImageSquare, LinkSimple, ListBullets, ListNumbers, TextB, TextItalic } from "@phosphor-icons/react";
import { parseInline, safeHref, serializeInline } from "@/lib/inline-markdown";
import { FORM_IMAGES_PER_QUESTION, isFormImageMime, parseRichAnswer, serializeRichAnswer, type RichBlock } from "@/lib/form-rich-text";
import { FORM_FILE_BYTES } from "@/lib/form-settings";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { shortcutLetter } from "@/lib/keymap";
import { contentToRuns, runsToContent } from "./rich-text-editor";
import { keepPicture, pictureSrc } from "./form-rich-images";
import { useT } from "./i18n";
import { useToolbarKeys } from "./toolbar-keys";
import { useSendAsTyped } from "./use-send-as-typed";

// A picture of the answer: a block with its ref (never an outside
// address: pasted HTML pictures are not read).
const FormImage = Node.create({
  name: "formImage",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return { ref: { default: "" }, src: { default: "" }, alt: { default: "" } };
  },
  parseHTML: () => [
    {
      tag: "img[data-form-image]",
      getAttrs: (el) => {
        const ref = (el as HTMLElement).getAttribute("data-ref") || "";
        const src = pictureSrc(ref);
        return src ? { ref, src, alt: (el as HTMLElement).getAttribute("alt") || "" } : false;
      },
    },
  ],
  renderHTML: ({ node }) => ["img", { src: node.attrs.src, alt: node.attrs.alt, "data-form-image": "", "data-ref": node.attrs.ref, class: "form-rich-image" }],
});

const inlineContent = (text: string) => runsToContent(parseInline(text)).content?.[0]?.content || [];
const paragraph = (text: string): JSONContent => {
  const content = inlineContent(text);
  return content.length ? { type: "paragraph", content } : { type: "paragraph" };
};

function toContent(markdown: string): JSONContent {
  const content: JSONContent[] = [];
  for (const block of parseRichAnswer(markdown)) {
    if (block.kind === "p") content.push(paragraph(block.text));
    else if (block.kind === "img") {
      const src = pictureSrc(block.ref);
      if (src) content.push({ type: "formImage", attrs: { ref: block.ref, src, alt: block.alt } });
    } else
      content.push({
        type: block.kind === "ul" ? "bulletList" : "orderedList",
        content: block.items.map((item) => ({ type: "listItem", content: [paragraph(item)] })),
      });
  }
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
}

// Inline Markdown of a node's paragraphs ("\n" between them).
const inlineOf = (nodes: JSONContent[]) => serializeInline(contentToRuns({ type: "doc", content: nodes }));

// A list's items; lists nested in an item become items of their own.
function listItems(list: JSONContent): string[] {
  const items: string[] = [];
  for (const item of list.content || []) {
    items.push(inlineOf((item.content || []).filter((n) => n.type === "paragraph")));
    for (const nested of item.content || []) if (nested.type === "bulletList" || nested.type === "orderedList") items.push(...listItems(nested));
  }
  return items;
}

function toMarkdown(doc: JSONContent): string {
  const blocks: RichBlock[] = [];
  for (const node of doc.content || []) {
    if (node.type === "paragraph") blocks.push({ kind: "p", text: inlineOf([node]) });
    else if (node.type === "bulletList" || node.type === "orderedList") blocks.push({ kind: node.type === "bulletList" ? "ul" : "ol", items: listItems(node) });
    else if (node.type === "formImage" && node.attrs?.ref) blocks.push({ kind: "img", ref: String(node.attrs.ref), alt: String(node.attrs.alt || "") });
  }
  return serializeRichAnswer(blocks);
}

const countImages = (editor: Editor) => {
  let n = 0;
  editor.state.doc.descendants((node) => {
    if (node.type.name === "formImage") n++;
  });
  return n;
};

export default function FormRichAnswerEditor({
  value,
  onChange,
  label,
  pictures,
  upload,
  disabled = false,
  describedBy,
}: {
  value: string;
  onChange: (markdown: string) => void;
  label: string;
  pictures: boolean;
  upload?: (file: File) => Promise<string>;
  disabled?: boolean;
  describedBy?: string;
}) {
  const t = useT();
  const toolbarKeys = useToolbarKeys<HTMLDivElement>();
  const keyHints = useKeyboardHints();
  const saved = useRef(value);
  const live = useRef({ onChange, pictures, upload });
  live.current = { onChange, pictures, upload };
  const [link, setLink] = useState<string | null>(null);
  const [linkError, setLinkError] = useState(false);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const linkInput = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const editorRef = useRef<Editor | null>(null);

  const typed = useSendAsTyped(() => live.current.onChange(saved.current));

  // Pictures chosen, pasted or dropped: checked, then kept (or uploaded).
  const addPictures = async (files: File[]) => {
    const editor = editorRef.current;
    if (!editor || !files.length) return;
    if (!live.current.pictures) return;
    const room = FORM_IMAGES_PER_QUESTION - countImages(editor);
    const wrongType = files.find((f) => !isFormImageMime(f.type));
    const tooLarge = files.find((f) => isFormImageMime(f.type) && f.size > FORM_FILE_BYTES);
    const usable = files.filter((f) => isFormImageMime(f.type) && f.size <= FORM_FILE_BYTES).slice(0, Math.max(0, room));
    setProblem(
      wrongType
        ? t(`${wrongType.name}: nur PNG, JPEG, GIF oder WebP.`, `${wrongType.name}: only PNG, JPEG, GIF or WebP.`)
        : tooLarge
          ? t(`${tooLarge.name}: maximal 10 MB pro Datei.`, `${tooLarge.name}: at most 10 MB per file.`)
          : usable.length < files.length
            ? t(`Höchstens ${FORM_IMAGES_PER_QUESTION} Bilder pro Antwort.`, `At most ${FORM_IMAGES_PER_QUESTION} pictures per answer.`)
            : "",
    );
    if (!usable.length) return;
    setBusy(true);
    try {
      for (const file of usable) {
        const ref = live.current.upload ? await live.current.upload(file) : `local:${keepPicture(file)}`;
        const src = pictureSrc(ref);
        if (!src) continue;
        editor.chain().focus().insertContent({ type: "formImage", attrs: { ref, src, alt: file.name.slice(0, 200) } }).run();
      }
    } catch (e) {
      setProblem((e as Error).message || t("Upload fehlgeschlagen. Versuche es noch einmal.", "Upload failed. Try again."));
    } finally {
      setBusy(false);
    }
  };
  const imageFiles = (data: DataTransfer | null) => [...(data?.files || [])].filter((f) => f.type.startsWith("image/"));

  // The options once (components/rich-text-editor.tsx explains why);
  // everything they use is a ref or a state setter.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const options = useMemo<Parameters<typeof useEditor>[0]>(() => ({
    immediatelyRender: false,
    editable: !disabled,
    content: toContent(value),
    extensions: [
      SafeCommands,
      PlainTextCopy,
      NativeUndo,
      StarterKit.configure({
        heading: false,
        blockquote: false,
        codeBlock: false,
        horizontalRule: false,
        underline: false,
        strike: false,
        trailingNode: false,
        link: {
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          defaultProtocol: "https",
          isAllowedUri: (url) => !!safeHref(url),
          shouldAutoLink: (url) => !!safeHref(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`),
          HTMLAttributes: { target: "_blank", rel: "noopener noreferrer", class: null },
        },
      }),
      FormImage,
    ],
    editorProps: {
      attributes: {
        class: "form-rich-text",
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": label,
        ...(describedBy ? { "aria-describedby": describedBy } : {}),
      },
      handlePaste: (_view, event) => {
        const files = imageFiles(event.clipboardData);
        if (!files.length) return false;
        event.preventDefault();
        void addPictures(files);
        return true;
      },
      handleDrop: (_view, event) => {
        const files = imageFiles((event as DragEvent).dataTransfer);
        if (!files.length) return false;
        event.preventDefault();
        void addPictures(files);
        return true;
      },
      handleKeyDown: (_view, event) => {
        // ⌘/Ctrl K: the link field (not the app's quick search).
        if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || shortcutLetter(event) !== "k") return false;
        const current = editorRef.current;
        if (!current) return false;
        openLink(current);
        event.preventDefault();
        event.stopPropagation();
        return true;
      },
    },
    onUpdate: ({ editor }) => {
      const markdown = toMarkdown(editor.getJSON());
      if (markdown === saved.current) return;
      saved.current = markdown;
      typed.current = true;
      live.current.onChange(markdown);
    },
  }), []);
  const editor = useEditor(options, []);
  editorRef.current = editor;

  // A new value from outside (a draft, the form reset) while not typing.
  useEffect(() => {
    if (!editor || editor.isFocused || value === saved.current) return;
    saved.current = value;
    typed.current = false;
    editor.commands.setContent(toContent(value));
  }, [editor, value, typed]);
  useEffect(() => {
    editor?.setEditable(!disabled);
  }, [editor, disabled]);
  // The error under the question comes later than the editor's options.
  useEffect(() => {
    const dom = editor?.view?.dom;
    if (!dom) return;
    dom.setAttribute("aria-label", label);
    if (describedBy) dom.setAttribute("aria-describedby", describedBy);
    else dom.removeAttribute("aria-describedby");
  }, [editor, label, describedBy]);

  function openLink(current: Editor) {
    setLink(String(current.getAttributes("link").href || ""));
    setLinkError(false);
    requestAnimationFrame(() => linkInput.current?.focus());
  }
  const applyLink = () => {
    if (!editor) return;
    const raw = (link || "").trim();
    if (!raw) editor.chain().focus().extendMarkRange("link").unsetLink().run();
    else {
      const href = safeHref(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(raw) ? `mailto:${raw}` : `https://${raw}`);
      if (!href) {
        setLinkError(true);
        return;
      }
      if (editor.state.selection.empty && !editor.isActive("link")) editor.chain().focus().insertContent({ type: "text", text: raw, marks: [{ type: "link", attrs: { href } }] }).run();
      else editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    }
    setLink(null);
  };

  const button = (name: string, label: string, icon: React.ReactNode, run: () => void, combo = "", active = !!editor?.isActive(name)) => (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      aria-keyshortcuts={combo ? keyHints.aria(combo) : undefined}
      title={label + keyHints.suffix(combo)}
      className={active ? "active" : ""}
      disabled={disabled || !editor}
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
    >
      {icon}
    </button>
  );
  const chain = () => editor!.chain().focus();
  return (
    <div className={`form-rich-answer${disabled ? " disabled" : ""}`}>
      <div ref={toolbarKeys} className="form-rich-toolbar" role="toolbar" aria-label={t(`${label}: Formatieren`, `${label}: format`)}>
        {button("bold", t("Fett", "Bold"), <TextB />, () => chain().toggleBold().run(), "Mod+B")}
        {button("italic", t("Kursiv", "Italic"), <TextItalic />, () => chain().toggleItalic().run(), "Mod+I")}
        {button("bulletList", t("Aufzählung", "Bulleted list"), <ListBullets />, () => chain().toggleBulletList().run())}
        {button("orderedList", t("Nummerierte Liste", "Numbered list"), <ListNumbers />, () => chain().toggleOrderedList().run())}
        {button("link", t("Link", "Link"), <LinkSimple />, () => editor && openLink(editor), "Mod+K", !!editor?.isActive("link") || link !== null)}
        {button("code", t("Code", "Code"), <Code />, () => chain().toggleCode().run(), "Mod+E")}
        {pictures && (
          <>
            {button("formImage", t("Bild einfügen", "Insert picture"), <ImageSquare />, () => picker.current?.click(), "", false)}
            <input
              ref={picker}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              multiple
              hidden
              tabIndex={-1}
              disabled={disabled}
              onChange={(event) => {
                const chosen = [...(event.target.files || [])];
                event.target.value = "";
                void addPictures(chosen);
              }}
            />
          </>
        )}
      </div>
      {link !== null && (
        <div className="form-rich-link">
          <input
            ref={linkInput}
            type="url"
            inputMode="url"
            aria-label={t("Linkadresse", "Link address")}
            placeholder="https://…"
            value={link}
            onChange={(e) => {
              setLink(e.target.value);
              setLinkError(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applyLink();
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setLink(null);
                editor?.commands.focus();
              }
            }}
          />
          <button type="button" className="button compact primary" onClick={applyLink}>
            {t("Übernehmen", "Apply")}
          </button>
          <button
            type="button"
            className="button compact"
            onClick={() => {
              setLink(null);
              editor?.commands.focus();
            }}
          >
            {t("Abbrechen", "Cancel")}
          </button>
          {linkError && (
            <span className="error small" role="alert">
              {t("Nur http-, https- und mailto-Links.", "Only http, https and mailto links.")}
            </span>
          )}
        </div>
      )}
      <EditorContent editor={editor} />
      {pictures && (
        <small className="muted form-rich-hint">
          {busy
            ? t("Bild wird hinzugefügt …", "Adding picture …")
            : t(`Bilder über den Knopf, aus der Zwischenablage oder per Ziehen hinzufügen – bis zu ${FORM_IMAGES_PER_QUESTION}, je maximal 10 MB.`, `Add pictures with the button, by pasting or by dropping them – up to ${FORM_IMAGES_PER_QUESTION}, at most 10 MB each.`)}
        </small>
      )}
      {problem && (
        <p className="error small" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
