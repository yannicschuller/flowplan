"use client";
// Writing a chat message (#951): a text field for Markdown (Enter sends,
// Shift+Enter a new line), "@" for people and @channel, "#" for pages and
// records – shown as "@Name" and "#Title" while typing, sent as tokens
// (modules/chat/chat-client.ts toTokens) –, bold, italic and code around the
// selection, files of the media library (and, where the conversation takes
// them, from the device: chosen, pasted or dropped, #1670), and video clips recorded right here (modules/calls/clips.ts,
// modules/files/ui/clip-recorder.tsx). Used for new messages, replies and edits.
import { DatePart } from "@/modules/ui/ui/date-part";
import { useDocumentListener } from "@/modules/ui/ui/browser-effects";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import dynamic from "@/modules/ui/ui/lazy-view";
import { At, CircleNotch, Clock, Code, FilmStrip, Hash, Paperclip, PaperPlaneRight, TextB, TextItalic, VideoCamera, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { PageIcon, reportError } from "@/modules/ui/ui/ui";
import { applyChoice, CHAT_LIMITS, matchPeople, refsIn, toTokens, triggerAt, wrapSelection, type ComposerRef, type Trigger } from "@/modules/chat/chat-client";
import { resolveDropped, takeDropped, takePasted, type Dropped } from "@/modules/files/dropped-files";
import { FILE_IMAGE_ATTRIBUTE, FILE_IMAGES_ATTRIBUTE, isViewableImage } from "@/modules/files/file-image-group";
import type { MediaPick } from "@/modules/files/ui/media-picker";
import type { PersonPresence } from "@/modules/chat/chat-presence";
import { PresenceDot } from "./presence";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { cn } from "@/modules/ui/cn";

// Where the composer sits: below a conversation or a thread, in a message
// being edited, or in the card that starts a channel's call (one bordered
// field there, the "@" list below it).
export type ComposerPlace = "conversation" | "message" | "call";
const BOX = "rounded-control border border-border bg-surface focus-within:border-ring focus-within:shadow-field-focus";
// Files are dragged over it.
const DROPPING = "data-dropping:border-primary data-dropping:bg-blue-light";
// "Tastatur ausblenden" floats at the right above the keyboard, right on the
// send button: the row ends before it while it shows, and the tools scroll
// sideways where they do not fit.
const DOCKED_BAR = "[html.keyboard-docked:has(.hide-keyboard-fab)_.chat-composer:focus-within_&]:pr-[calc(var(--control-touch)+var(--space-3))]";
const DOCKED_TOOLS =
  "[html.keyboard-docked:has(.hide-keyboard-fab)_.chat-composer:focus-within_&]:min-w-0 [html.keyboard-docked:has(.hide-keyboard-fab)_.chat-composer:focus-within_&]:overflow-x-auto [html.keyboard-docked:has(.hide-keyboard-fab)_.chat-composer:focus-within_&]:[scrollbar-width:none]";

const MediaPickerDialog = dynamic(() => import("@/modules/files/ui/media-picker"), { ssr: false });
const ClipRecorder = dynamic(() => import("@/modules/files/ui/clip-recorder").then((m) => ({ default: m.ClipRecorder })), { ssr: false });
const loadClipClient = () => import("@/modules/files/ui/clip-client");

export type ComposerPage = { id: string; title: string; icon: string; kind: string };
// Made from the id: always an address of this instance, whatever a pick says.
const fileUrl = (f: MediaPick) => `/api/files/${encodeURIComponent(f.id)}`;
type Option = { key: string; label: string; token: string; icon: React.ReactNode; hint?: string };

type Draft = { text: string; refs: ComposerRef[] };
type ComposerProps = {
  label: string;
  placeholder: string;
  initial?: Draft;
  people: readonly { id: string; name: string }[];
  channelMention: boolean;
  pages: readonly ComposerPage[];
  workspaceId: string;
  // Files of the media library may be attached (not in encrypted spaces).
  attach: boolean;
  // Files from the device (stored with the conversation), when given.
  upload?: (file: File) => Promise<MediaPick>;
  disabled?: boolean;
  onSend: (text: string, files: MediaPick[]) => Promise<boolean>;
  onCancel?: () => void;
  extra?: React.ReactNode;
  submitLabel?: string;
  autoFocus?: boolean;
  // Unsent text kept per conversation in this tab.
  draftKey?: string;
  // Sending later (#951): the composer offers a time.
  schedule?: (text: string, files: MediaPick[], at: number) => Promise<boolean>;
  // Sending without text (a call's announcement, modules/chat/ui/chat-call.tsx).
  allowEmpty?: boolean;
  // Who is online, away or in a call – shown in the "@" picker.
  presence?: Readonly<Record<string, PersonPresence>>;
  // "mention": only the "@" button (a call's one-line announcement).
  tools?: "all" | "mention";
  // "… schreibt" (modules/chat/ui/typing.tsx): whether the field has text
  // after a change; false on sending and on leaving the field.
  onTyping?: (active: boolean) => void;
  // "Clip aufnehmen": a video recorded here, uploaded like a file (needs
  // `upload`) and attached as a clip.
  clips?: boolean;
  place?: ComposerPlace;
};

export function useComposerDraft(initial?: Draft, draftKey?: string) {
  const [draft, setDraft] = useState<Draft>(() => {
    const saved = draftKey ? drafts.get(draftKey) : undefined;
    return { text: initial?.text ?? saved?.text ?? "", refs: initial?.refs ?? saved?.refs ?? [] };
  });
  const field = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const pending = useRef<{ prefix: string; latest: Draft; before?: number; deferred?: () => void } | null>(null);
  const onCompositionEnd = () => {
    composing.current = false;
    pending.current?.deferred?.();
  };
  const bindField = (node: HTMLTextAreaElement | null) => {
    field.current = node;
    if (!node) onCompositionEnd();
  };
  useLayoutSync(() => {
    if (field.current && draftKey) drafts.set(draftKey, draft);
  }, [draftKey, draft]);
  // Where the caret goes once the text changed by a choice, an insert or a
  // wrap is in the field: right after React writes it, before the next key
  // (a frame later, keys typed meanwhile would land behind the caret).
  const [caret, setCaret] = useState<{ start: number; end: number; focus?: boolean } | null>(null);
  useLayoutSync(() => {
    const el = field.current;
    if (!el || !caret) return;
    if (caret.focus !== false) el.focus();
    el.setSelectionRange(caret.start, caret.end);
  }, [caret]);

  useDocumentListener("beforeinput", (event) => {
    const el = field.current;
    if (el && event.target === el && pending.current) pending.current.before = el.selectionStart;
  }, true);
  const onInput = (event: React.InputEvent<HTMLTextAreaElement>) => {
    const sent = pending.current;
    if (!sent) return;
    const start = sent.before ?? event.currentTarget.selectionStart - (event.nativeEvent.data?.length ?? 0);
    sent.before = undefined;
    if (start < sent.prefix.length) pending.current = null;
  };
  const edit = (next: Draft, start: number) => {
    const sent = pending.current;
    if (sent) {
      if (start < sent.prefix.length || !next.text.startsWith(sent.prefix)) pending.current = null;
      else sent.latest = next;
    }
    setDraft(next);
  };
  const beginSend = () => {
    if (composing.current || pending.current) return false;
    pending.current = { prefix: draft.text, latest: draft };
    return true;
  };
  const clearSent = (adjustTrigger?: (offset: number) => void) => {
    const sent = pending.current;
    if (!sent) return;
    const apply = () => {
      pending.current = null;
      const el = field.current;
      const value = sent.deferred && el ? el.value : sent.latest.text;
      if (!value.startsWith(sent.prefix)) return;
      const offset = sent.prefix.length;
      const text = value.slice(offset);
      const next = { text, refs: refsIn(text, sent.latest.refs) };
      if (draftKey && drafts.get(draftKey) === sent.latest) {
        if (text) drafts.set(draftKey, next);
        else drafts.delete(draftKey);
      }
      if (!el) {
        setDraft(next);
        return;
      }
      flushSync(() => {
        if (text) setCaret({
          start: Math.max(0, el.selectionStart - offset),
          end: Math.max(0, el.selectionEnd - offset),
          focus: false,
        });
        setDraft(next);
        adjustTrigger?.(offset);
      });
    };
    if (composing.current) sent.deferred = apply;
    else apply();
  };
  const endSend = () => {
    if (!pending.current?.deferred) pending.current = null;
  };
  const inputProps = {
    ref: bindField,
    onInput,
    onCompositionStart: () => { composing.current = true; },
    onCompositionEnd,
  };
  return { draft, field, inputProps, composing, setCaret, edit, beginSend, clearSent, endSend };
}

export function ChatComposer(props: ComposerProps) {
  return <DraftComposer key={props.draftKey} {...props} />;
}

function DraftComposer({
  label,
  placeholder,
  initial,
  people,
  channelMention,
  pages,
  workspaceId,
  attach,
  upload,
  disabled,
  onSend,
  onCancel,
  extra,
  submitLabel,
  autoFocus,
  draftKey,
  schedule,
  allowEmpty,
  presence,
  tools = "all",
  onTyping,
  clips,
  place = "conversation",
}: ComposerProps) {
  // The "Senden am" field's earliest time reads the clock; the compiler would
  // cache it on `later` and let it fall behind while the composer stays open.
  "use no memo";
  const t = useT();
  const { draft, field, inputProps, composing, setCaret, edit, beginSend, clearSent, endSend } = useComposerDraft(initial, draftKey);
  const { text, refs } = draft;
  const [files, setFiles] = useState<MediaPick[]>([]);
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [active, setActive] = useState(0);
  const [picking, setPicking] = useState(false);
  const [recording, setRecording] = useState(false);
  // Which attached files are clips (their chip shows a film strip).
  const [clipIds, setClipIds] = useState<ReadonlySet<string>>(new Set());
  const [sending, setSending] = useState(false);
  // Names of the files on their way up; sending waits for them.
  const [uploading, setUploading] = useState<string[]>([]);
  const busy = sending || uploading.length > 0;
  const [dropping, setDropping] = useState(false);
  // "Später senden": the chosen time (local, datetime-local) while open.
  const [later, setLater] = useState<string | null>(null);
  const deviceInput = useRef<HTMLInputElement>(null);
  const listId = useId();
  useLayoutSync(() => {
    if (autoFocus) field.current?.focus();
  }, [autoFocus, field]);

  const options: Option[] = (() => {
    if (!trigger) return [];
    if (trigger.kind === "@") {
      const found: Option[] = matchPeople(people, trigger.query).map((p) => {
        const status = presence?.[p.id]?.status;
        return {
          key: p.id,
          label: `@${p.name}`,
          token: `<@${p.id}>`,
          icon: presence ? <PresenceDot presence={presence[p.id]} /> : <At size={14} />,
          hint: status ? [status.emoji, status.text].filter(Boolean).join(" ") : undefined,
        };
      });
      if (channelMention && "channel".startsWith(trigger.query.toLowerCase()))
        found.push({ key: "channel", label: "@channel", token: "<!channel>", icon: <At size={14} />, hint: t("Alle in der Unterhaltung", "Everyone in the conversation") });
      return found;
    }
    const q = trigger.query.toLocaleLowerCase();
    return pages
      .filter((p) => (p.title || "").toLocaleLowerCase().includes(q))
      .slice(0, 8)
      .map((p) => ({ key: p.id, label: `#${p.title || t("Ohne Titel", "Untitled")}`, token: `<#page:${p.id}>`, icon: <PageIcon name={shownPageIcon(p.icon, p.kind)} /> }));
  })();
  const open = !!trigger && options.length > 0;

  const look = (value: string, caret: number) => {
    setTrigger(triggerAt(value, caret));
    setActive(0);
  };
  const choose = (option: Option) => {
    const el = field.current;
    if (!el || !trigger) return;
    const next = applyChoice(text, trigger, el.selectionStart, option.label);
    edit({ text: next.text, refs: [...refs.filter((x) => x.label !== option.label), { label: option.label, token: option.token }] }, trigger.start);
    setTrigger(null);
    setCaret({ start: next.caret, end: next.caret });
  };
  const insert = (what: string) => {
    const el = field.current;
    if (!el) return;
    const at = el.selectionStart;
    const before = at > 0 && !/\s/.test(text[at - 1]) ? " " : "";
    const value = `${text.slice(0, at)}${before}${what}${text.slice(el.selectionEnd)}`;
    const end = at + before.length + what.length;
    edit({ text: value, refs }, at);
    setCaret({ start: end, end });
    look(value, end);
  };
  const wrap = (marker: string) => {
    const el = field.current;
    if (!el) return;
    const next = wrapSelection(text, el.selectionStart, el.selectionEnd, marker);
    edit({ text: next.text, refs }, el.selectionStart);
    setCaret({ start: next.start, end: next.end });
  };
  const send = async () => {
    const body = toTokens(text.trim(), refsIn(text, refs));
    if ((!body && !files.length && !allowEmpty) || busy || disabled || !beginSend()) return;
    setSending(true);
    const work = async () => {
      onTyping?.(false);
      const at = later ? new Date(later).getTime() : NaN;
      if (later !== null && schedule && !(at > Date.now())) return;
      if (await (later !== null && schedule ? schedule(body, files, at) : onSend(body, files))) {
        setLater(null);
        clearSent((offset) => {
          setTrigger((current) => current && current.start >= offset ? { ...current, start: current.start - offset } : null);
        });
        // Only what went out: a file pasted meanwhile stays for the next one.
        setFiles((all) => all.filter((f) => !files.includes(f)));
      }
    };
    await work().finally(() => {
      endSend();
      setSending(false);
      if (!composing.current) field.current?.focus();
    });
  };
  const tooMany = () =>
    reportError(new Error(t(`Höchstens ${CHAT_LIMITS.attachments} Dateien je Nachricht. Schick die übrigen in einer weiteren.`, `At most ${CHAT_LIMITS.attachments} files per message. Send the others in another one.`)));
  const fromDevice = async (list: Iterable<File> | null) => {
    if (!list || !upload) return;
    const all = [...list];
    const picked = all.slice(0, Math.max(0, CHAT_LIMITS.attachments - files.length - uploading.length));
    if (picked.length < all.length) tooMany();
    if (!picked.length) return;
    setUploading((now) => [...now, ...picked.map((file) => file.name)]);
    let done = 0;
    try {
      for (const file of picked) {
        const stored = await upload(file);
        done++;
        setFiles((f) => [...f, stored].slice(0, CHAT_LIMITS.attachments));
        setUploading((now) => without(now, [file.name]));
      }
    } catch (e) {
      setUploading((now) => without(now, picked.slice(done).map((file) => file.name)));
      reportError(e);
    }
  };
  // Pasted or dropped: a package (a Pages document that is a folder) goes up
  // zipped, another folder gets a message (#799).
  const fromTransfer = async (dropped: Dropped) => {
    const { files: found, errors } = await resolveDropped(dropped);
    fromDevice(found).catch(reportError);
    for (const error of errors) reportError(error);
  };
  const takesFiles = !!upload && !disabled;
  const dragged = (e: React.DragEvent) => takesFiles && e.dataTransfer.types.includes("Files");
  return (
    <div
      className={cn(
        "chat-composer",
        place === "conversation" && cn(BOX, DROPPING, "mx-4 mt-0 mb-3 chat-narrow:mx-2 chat-narrow:mb-2"),
        place === "message" && cn(BOX, DROPPING, "mx-0 my-1"),
        place === "call" && "m-0 rounded-none [border:0] [background:none]",
      )}
      data-dropping={dropping ? "" : undefined}
      onDragOver={(e) => {
        if (!dragged(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "copy";
        setDropping(true);
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setDropping(false);
      }}
      onDrop={(e) => {
        setDropping(false);
        if (!dragged(e)) return;
        e.preventDefault();
        e.stopPropagation();
        fromTransfer(takeDropped(e.dataTransfer)).catch(reportError);
        field.current?.focus();
      }}
    >
      {(files.length > 0 || uploading.length > 0) && (
        // Pictures as thumbnails (#1692), each a link that opens the viewer with
        // all attached pictures (modules/databases/ui/file-image-viewer.tsx).
        <ul
          className="chat-composer-files m-0 flex list-none flex-wrap gap-1 px-2 pt-2 pb-0"
          aria-label={t("Angehängte Dateien", "Attached files")}
          {...{ [FILE_IMAGES_ATTRIBUTE]: JSON.stringify(files.filter((f) => isViewableImage(f.mime)).map((f) => ({ src: fileUrl(f), alt: f.name }))) }}
        >
          {files.map((f) =>
            isViewableImage(f.mime) ? (
              <li key={f.id} className="relative flex-none">
                <a
                  className="block size-16 overflow-hidden rounded-control border border-border bg-surface hover:border-ring focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
                  href={fileUrl(f)}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={f.name}
                  title={f.name}
                  {...{ [FILE_IMAGE_ATTRIBUTE]: "" }}
                >
                  <img className="block h-full w-full object-cover" src={fileUrl(f)} alt="" />
                </a>
                <button type="button" className="icon-button absolute top-0.5 right-0.5 border border-border bg-surface" aria-label={t(`${f.name} entfernen`, `Remove ${f.name}`)} onClick={() => setFiles((all) => all.filter((x) => x.id !== f.id))}>
                  <X size={12} />
                </button>
              </li>
            ) : (
              <li key={f.id} className="chip inline-flex items-center gap-1">
                {clipIds.has(f.id) ? <FilmStrip size={12} aria-hidden="true" /> : <Paperclip size={12} aria-hidden="true" />}
                <span>{f.name}</span>
                <button type="button" className="icon-button" aria-label={t(`${f.name} entfernen`, `Remove ${f.name}`)} onClick={() => setFiles((all) => all.filter((x) => x.id !== f.id))}>
                  <X size={12} />
                </button>
              </li>
            ),
          )}
          {uploading.map((name, i) => (
            <li key={`uploading-${i}`} className="chip inline-flex items-center gap-1" title={t("Wird hochgeladen …", "Uploading …")}>
              <CircleNotch size={12} className="animate-spinner" aria-label={t("Wird hochgeladen …", "Uploading …")} />
              <span>{name}</span>
            </li>
          ))}
        </ul>
      )}
      <div className={cn("relative", place === "call" && "rounded-[0.375rem] border border-border bg-background focus-within:border-ring focus-within:shadow-field-focus")}>
        <textarea
          className={cn(
            "block max-h-[40vh] min-h-10 w-full resize-none [border:0] [background:transparent] px-3 pt-2.5 pb-1 font-inherit text-foreground outline-none field-sizing-content focus:shadow-off",
            place === "call" && "min-h-9.5 px-2.75 py-2",
          )}
          {...inputProps}
          rows={1}
          value={text}
          disabled={disabled}
          aria-label={label}
          placeholder={placeholder}
          role="combobox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={open ? `${listId}-${active}` : undefined}
          maxLength={CHAT_LIMITS.text}
          onChange={(e) => {
            edit({ text: e.target.value, refs }, e.target.selectionStart);
            look(e.target.value, e.target.selectionStart);
            onTyping?.(!!e.target.value.trim());
          }}
          onPaste={(e) => {
            if (!takesFiles) return;
            const pasted = takePasted(e.clipboardData);
            if (!pasted.length) return;
            e.preventDefault();
            fromTransfer(pasted).catch(reportError);
          }}
          onSelect={(e) => look(e.currentTarget.value, e.currentTarget.selectionStart)}
          onBlur={() => {
            window.setTimeout(() => setTrigger(null), 150);
            onTyping?.(false);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || composing.current) return;
            if (open) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => (a + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                choose(options[Math.min(active, options.length - 1)]);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setTrigger(null);
                return;
              }
            }
            if (e.key === "Escape" && onCancel) {
              e.preventDefault();
              e.stopPropagation();
              onCancel();
              return;
            }
            if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (e.key === "b" || e.key === "i")) {
              e.preventDefault();
              wrap(e.key === "b" ? "**" : "_");
              return;
            }
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send().catch(reportError);
            }
          }}
        />
        {open && (
          <div
            className={cn(
              "absolute bottom-full left-2 z-5 mx-0 mt-0 mb-1 max-h-65 max-w-[calc(100%-1rem)] min-w-60 list-none overflow-auto rounded-md border border-border bg-popover p-1 shadow-raised",
              place === "call" && "top-full bottom-auto mt-1 mb-0",
            )}
           id={listId} role="listbox" aria-label={trigger?.kind === "@" ? t("Personen", "People") : t("Seiten", "Pages")}>
            {options.map((o, i) => (
              <div
                key={o.key}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className={cn("flex cursor-pointer items-center gap-2 rounded-control px-2 py-1.5", i === active && "bg-hover")}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(o);
                }}
                onMouseMove={() => setActive(i)}
              >
                <span aria-hidden="true">
                  {o.icon}
                </span>
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {o.hint && <span className="text-xs text-muted-foreground">{o.hint}</span>}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className={cn("flex flex-wrap items-center gap-1.5 px-1.5 pt-0.5 pb-1.5", DOCKED_BAR, place === "call" && "gap-2 px-0 pt-3 pb-0")}>
        <span className={cn("flex flex-1 gap-0.5", DOCKED_TOOLS, place === "call" && "-ms-1.5")} role="group" aria-label={t("Formatieren und einfügen", "Format and insert")}>
          {tools === "all" && (
            <>
              <button type="button" className="icon-button" disabled={disabled} aria-label={t("Fett", "Bold")} title={t("Fett", "Bold")} onClick={() => wrap("**")}>
                <TextB size={16} />
              </button>
              <button type="button" className="icon-button" disabled={disabled} aria-label={t("Kursiv", "Italic")} title={t("Kursiv", "Italic")} onClick={() => wrap("_")}>
                <TextItalic size={16} />
              </button>
              <button type="button" className="icon-button" disabled={disabled} aria-label={t("Code", "Code")} title={t("Code", "Code")} onClick={() => wrap("`")}>
                <Code size={16} />
              </button>
            </>
          )}
          <button type="button" className="icon-button" disabled={disabled} aria-label={t("Person erwähnen", "Mention someone")} title={t("Person erwähnen", "Mention someone")} onClick={() => insert("@")}>
            <At size={16} />
          </button>
          {tools === "all" && (
            <button type="button" className="icon-button" disabled={disabled} aria-label={t("Seite verlinken", "Link a page")} title={t("Seite verlinken", "Link a page")} onClick={() => insert("#")}>
              <Hash size={16} />
            </button>
          )}
          {(attach || upload) && (
            <button type="button" className="icon-button" disabled={disabled || busy} aria-label={t("Datei anhängen", "Attach a file")} title={t("Datei anhängen", "Attach a file")} onClick={() => (attach ? setPicking(true) : deviceInput.current?.click())}>
              <Paperclip size={16} />
            </button>
          )}
          {clips && upload && (
            <button type="button" className="icon-button" disabled={disabled || busy} aria-label={t("Clip aufnehmen", "Record a clip")} title={t("Clip aufnehmen", "Record a clip")} onClick={() => setRecording(true)}>
              <VideoCamera size={16} />
            </button>
          )}
          {upload && <input ref={deviceInput} type="file" multiple hidden onChange={(e) => fromDevice(e.target.files).finally(() => (e.target.value = ""))} />}
        </span>
        {extra}
        {schedule && later !== null && (
          <label className="flex flex-row items-center gap-1.5 text-sm text-secondary-text">
            <span>{t("Senden am", "Send on")}</span>
            <DatePart
              className="w-auto rounded-control border border-border [background:var(--bg)] px-1 py-0.5 font-inherit text-foreground"
             type="datetime-local" value={later} min={localInput(Date.now() + 60_000)} onChange={(e) => setLater(e.target.value)} />
          </label>
        )}
        <span className="order-1 ml-auto flex items-center gap-1.5">
          {schedule && (
            <button
              type="button"
              className="icon-button"
              aria-pressed={later !== null}
              disabled={disabled}
              aria-label={t("Später senden", "Send later")}
              title={t("Später senden", "Send later")}
              onClick={() => setLater(later === null ? localInput(Date.now() + 3_600_000) : null)}
            >
              <Clock size={16} />
            </button>
          )}
          {onCancel && (
            <button type="button" className="button compact" onClick={onCancel}>
              {t("Abbrechen", "Cancel")}
            </button>
          )}
          <button type="button" className="button primary compact" disabled={disabled || busy || (!text.trim() && !files.length && !allowEmpty)} onClick={() => send().catch(reportError)} aria-label={submitLabel ?? t("Senden", "Send")}>
            {submitLabel ?? <PaperPlaneRight size={16} />}
          </button>
        </span>
      </div>
      {recording && upload && (
        <ClipRecorder
          open
          useLabel={t("Clip anhängen", "Attach clip")}
          onClose={() => setRecording(false)}
          onUse={async (clip) => {
            try {
              const picked = await upload(clip.file);
              const { registerClip } = await loadClipClient();
              if (await registerClip(picked.id, clip.seconds, clip.source)) setClipIds((ids) => new Set([...ids, picked.id]));
              setFiles((f) => [...f, picked].slice(0, CHAT_LIMITS.attachments));
              setRecording(false);
              requestAnimationFrame(() => field.current?.focus());
            } catch (e) {
              reportError(e);
            }
          }}
        />
      )}
      {picking && (
        <MediaPickerDialog
          open
          workspaceId={workspaceId}
          pageId=""
          choose={async (item) => ({ id: item.id, url: `/api/files/${item.id}`, name: item.name, mime: item.mime, size: item.size })}
          onPick={(file) => {
            if (files.length >= CHAT_LIMITS.attachments && !files.some((x) => x.id === file.id)) tooMany();
            setFiles((f) => [...f.filter((x) => x.id !== file.id), file].slice(0, CHAT_LIMITS.attachments));
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
          onUpload={upload ? () => deviceInput.current?.click() : undefined}
        />
      )}
    </div>
  );
}
// The list without one of each of the given names.
function without(names: string[], gone: string[]) {
  const left = [...names];
  for (const name of gone) {
    const at = left.indexOf(name);
    if (at >= 0) left.splice(at, 1);
  }
  return left;
}
// A time for <DatePart type="datetime-local"> (local, to the minute).
function localInput(ms: number) {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}
// Unsent texts of this tab, per conversation (and thread).
const drafts = new Map<string, Draft>();
