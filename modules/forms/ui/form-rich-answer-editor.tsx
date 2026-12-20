"use client";
// The editor of a formatted answer (#1269), loaded on demand by
// modules/forms/ui/form-rich-answer.tsx: paragraphs, bullet and numbered lists,
// bold, italic, inline code and links – and, where the answer goes into
// the record's document, pictures (chosen, pasted or dropped). It reads
// and writes the dialect of modules/database-model/form-rich-text.ts.
//
// A fixed toolbar above the text (no floating bar, so it works the same
// with a keyboard, a screen reader and on a phone): ⌘/Ctrl B bold, I
// italic, E code, K link; "- " or "1. " at the start of a line starts a
// list. Pictures stay in the browser until the answer is sent
// (modules/forms/ui/form-rich-images.ts); a member's in-app form stores them
// right away (`upload`).
import { useRef, useState, type ReactNode } from "react";
import { useEditor, EditorContent, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Node, type JSONContent } from "@tiptap/core";
import { Code, ImageSquare, LinkSimple, ListBullets, ListNumbers, TextB, TextItalic } from "@phosphor-icons/react";
import { parseInline, safeHref, serializeInline } from "@/modules/shared/inline-markdown";
import { FORM_IMAGES_PER_QUESTION, isFormImageMime, parseRichAnswer, serializeRichAnswer, type RichBlock } from "@/modules/database-model/form-rich-text";
import { FORM_FILE_BYTES } from "@/modules/database-model/form-settings";
import { formatCombo, isMacPlatform, shortcutLetter } from "@/modules/ui/keymap";
import { contentToRuns, runsToContent } from "@/modules/databases/ui/rich-text-editor";
import { keepPicture, pictureSrc } from "./form-rich-images";
import { useT } from "@/modules/i18n/ui/i18n";
import { cn } from "@/modules/ui/cn";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";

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
      getAttrs: (el: HTMLElement) => {
        const ref = el.getAttribute("data-ref") || "";
        const src = pictureSrc(ref);
        return src ? { ref, src, alt: el.getAttribute("alt") || "" } : false;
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

// A button of the toolbar; pressed while its mark or list is on.
function ToolbarButton({ title, icon, active, disabled, onRun }: { title: string; icon: ReactNode; active: boolean; disabled: boolean; onRun: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={title}
      title={title}
      className={cn(
        "inline-grid min-h-9 min-w-9 cursor-pointer place-items-center rounded-[0.375rem] border p-0 text-fixed-lg hover:enabled:bg-hover hover:enabled:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary disabled:cursor-default disabled:opacity-50",
        active ? "border-border bg-hover text-foreground" : "border-transparent bg-transparent text-secondary-text",
      )}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onRun}
    >
      {icon}
    </button>
  );
}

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
  const mac = typeof navigator !== "undefined" && isMacPlatform();
  const key = (combo: string) => formatCombo(combo, mac);
  const saved = useRef(value);
  const live = useLiveRef({ onChange, pictures, upload });
  const [link, setLink] = useState<string | null>(null);
  const [linkError, setLinkError] = useState(false);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const linkInput = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const editorRef = useRef<Editor | null>(null);

  // Pictures chosen, pasted or dropped: checked, then kept (or uploaded).
  const addPictures = async (files: File[]) => {
    const editor = editorRef.current;
    if (!editor || !files.length) return;
    if (!live.current?.pictures) return;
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
        const upload = live.current?.upload;
        const ref = upload ? await upload(file) : `local:${keepPicture(file)}`;
        const src = pictureSrc(ref);
        if (!src) continue;
        editor.chain().focus().insertContent({ type: "formImage", attrs: { ref, src, alt: file.name.slice(0, 200) } }).run();
      }
    } catch (e) {
      setProblem((e instanceof Error && e.message) || t("Upload fehlgeschlagen. Versuche es noch einmal.", "Upload failed. Try again."));
    } finally {
      setBusy(false);
    }
  };
  const imageFiles = (data: DataTransfer | null) => [...(data?.files || [])].filter((f) => f.type.startsWith("image/"));

  // The options once (modules/databases/ui/rich-text-editor.tsx explains why);
  // everything they use is a ref or a state setter.
  const [options] = useState<Parameters<typeof useEditor>[0]>(() => {
    const base = {
      class: "form-rich-text",
      role: "textbox",
      "aria-multiline": "true",
      "aria-label": label,
    };
    const attributes = describedBy ? { ...base, "aria-describedby": describedBy } : base;
    return {
      immediatelyRender: false,
      editable: !disabled,
      content: toContent(value),
      extensions: [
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
        attributes,
        handlePaste: (_view, event) => {
          const files = imageFiles(event.clipboardData);
          if (!files.length) return false;
          event.preventDefault();
          addPictures(files).catch(console.error);
          return true;
        },
        handleDrop: (_view, event) => {
          const files = imageFiles(event.dataTransfer);
          if (!files.length) return false;
          event.preventDefault();
          addPictures(files).catch(console.error);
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
        live.current?.onChange(markdown);
      },
    };
  });
  const editor = useEditor(options, []);

  // A new value from outside (a draft, the form reset) while not typing.
  useLayoutSync(() => {
    if (!editor || editor.isFocused || value === saved.current) return;
    saved.current = value;
    editor.commands.setContent(toContent(value));
  }, [editor, value]);
  useLayoutSync(() => {
    editorRef.current = editor;
    editor?.setEditable(!disabled);
  }, [editor, disabled]);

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

  const off = disabled || !editor;
  const on = (name: string) => !!editor?.isActive(name);
  const chain = () => editor!.chain().focus();
  return (
    <div className={`form-rich-answer${disabled ? " disabled" : ""}`}>
      <div className="flex flex-wrap gap-0.5" role="toolbar" aria-label={t(`${label}: Formatieren`, `${label}: format`)}>
        <ToolbarButton title={`${t("Fett", "Bold")} (${key("Mod-B")})`} icon={<TextB />} active={on("bold")} disabled={off} onRun={() => chain().toggleBold().run()} />
        <ToolbarButton title={`${t("Kursiv", "Italic")} (${key("Mod-I")})`} icon={<TextItalic />} active={on("italic")} disabled={off} onRun={() => chain().toggleItalic().run()} />
        <ToolbarButton title={t("Aufzählung", "Bulleted list")} icon={<ListBullets />} active={on("bulletList")} disabled={off} onRun={() => chain().toggleBulletList().run()} />
        <ToolbarButton title={t("Nummerierte Liste", "Numbered list")} icon={<ListNumbers />} active={on("orderedList")} disabled={off} onRun={() => chain().toggleOrderedList().run()} />
        <ToolbarButton
          title={`${t("Link", "Link")} (${key("Mod-K")})`}
          icon={<LinkSimple />}
          active={on("link") || link !== null}
          disabled={off}
          onRun={() => {
            if (editor) openLink(editor);
          }}
        />
        <ToolbarButton title={`${t("Code", "Code")} (${key("Mod-E")})`} icon={<Code />} active={on("code")} disabled={off} onRun={() => chain().toggleCode().run()} />
        {pictures && (
          <>
            <ToolbarButton title={t("Bild einfügen", "Insert picture")} icon={<ImageSquare />} active={false} disabled={off} onRun={() => picker.current?.click()} />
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
                addPictures(chosen).catch(console.error);
              }}
            />
          </>
        )}
      </div>
      {link !== null && (
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            className="min-w-0 flex-[1_1_12.5rem]"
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
        <small className="muted text-fixed-xs">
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
