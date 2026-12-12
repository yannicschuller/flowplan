"use client";
// Writing a chat message (#951): a text field for Markdown (Enter sends,
// Shift+Enter a new line), "@" for people and @channel, "#" for pages and
// records – shown as "@Name" and "#Title" while typing, sent as tokens
// (modules/chat/chat-client.ts toTokens) –, bold, italic and code around the
// selection, files of the media library (and, where the conversation takes
// them, from the device), and video clips recorded right here (modules/calls/clips.ts,
// modules/files/ui/clip-recorder.tsx). Used for new messages, replies and edits.
import { DatePart } from "@/modules/ui/ui/date-part";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { At, Clock, Code, FilmStrip, Hash, Paperclip, PaperPlaneRight, TextB, TextItalic, VideoCamera, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { PageIcon } from "@/modules/ui/ui/ui";
import { applyChoice, CHAT_LIMITS, matchPeople, refsIn, toTokens, triggerAt, wrapSelection, type ComposerRef, type Trigger } from "@/modules/chat/chat-client";
import type { MediaPick } from "@/modules/files/ui/media-picker";
import type { PersonPresence } from "@/modules/chat/chat-presence";
import { PresenceDot } from "./presence";
import { cn } from "@/modules/ui/cn";

// Where the composer sits: below a conversation or a thread, in a message
// being edited, or in the card that starts a channel's call (one bordered
// field there, the "@" list below it).
export type ComposerPlace = "conversation" | "message" | "call";
const BOX = "rounded-control border border-border bg-surface focus-within:border-ring focus-within:shadow-field-focus";

const MediaPickerDialog = dynamic(() => import("@/modules/files/ui/media-picker"), { ssr: false });
const ClipRecorder = dynamic(() => import("@/modules/files/ui/clip-recorder").then((m) => ({ default: m.ClipRecorder })), { ssr: false });

export type ComposerPage = { id: string; title: string; icon: string; kind: string };
type Option = { key: string; label: string; token: string; icon: React.ReactNode; hint?: string };

export function ChatComposer({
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
}: {
  label: string;
  placeholder: string;
  initial?: { text: string; refs: ComposerRef[] };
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
}) {
  const t = useT();
  const [text, setText] = useState(initial?.text ?? (draftKey ? (drafts.get(draftKey) ?? "") : ""));
  const [refs, setRefs] = useState<ComposerRef[]>(initial?.refs ?? (draftKey ? (draftRefs.get(draftKey) ?? []) : []));
  const [files, setFiles] = useState<MediaPick[]>([]);
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [active, setActive] = useState(0);
  const [picking, setPicking] = useState(false);
  const [recording, setRecording] = useState(false);
  // Which attached files are clips (their chip shows a film strip).
  const [clipIds, setClipIds] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  // "Später senden": the chosen time (local, datetime-local) while open.
  const [later, setLater] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const deviceInput = useRef<HTMLInputElement>(null);
  // Where the caret goes once the text changed by a choice, an insert or a
  // wrap is in the field: right after React writes it, before the next key
  // (a frame later, keys typed meanwhile would land behind the caret).
  const caret = useRef<{ start: number; end: number } | null>(null);
  useLayoutEffect(() => {
    const el = field.current,
      want = caret.current;
    if (!el || !want) return;
    caret.current = null;
    el.focus();
    el.setSelectionRange(want.start, want.end);
  });
  const listId = useId();
  useEffect(() => {
    if (!draftKey) return;
    drafts.set(draftKey, text);
    draftRefs.set(draftKey, refs);
  }, [draftKey, text, refs]);
  useEffect(() => {
    if (autoFocus) field.current?.focus();
  }, [autoFocus]);

  const options = useMemo<Option[]>(() => {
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
      .map((p) => ({ key: p.id, label: `#${p.title || t("Ohne Titel", "Untitled")}`, token: `<#page:${p.id}>`, icon: <PageIcon name={p.icon} /> }));
  }, [trigger, people, pages, channelMention, presence, t]);
  const open = !!trigger && options.length > 0;

  const look = (value: string, caret: number) => {
    setTrigger(triggerAt(value, caret));
    setActive(0);
  };
  const choose = (option: Option) => {
    const el = field.current;
    if (!el || !trigger) return;
    const next = applyChoice(text, trigger, el.selectionStart, option.label);
    setText(next.text);
    setRefs((r) => [...r.filter((x) => x.label !== option.label), { label: option.label, token: option.token }]);
    setTrigger(null);
    caret.current = { start: next.caret, end: next.caret };
  };
  const insert = (what: string) => {
    const el = field.current;
    if (!el) return;
    const at = el.selectionStart;
    const before = at > 0 && !/\s/.test(text[at - 1]) ? " " : "";
    const value = `${text.slice(0, at)}${before}${what}${text.slice(el.selectionEnd)}`;
    const end = at + before.length + what.length;
    setText(value);
    caret.current = { start: end, end };
    look(value, end);
  };
  const wrap = (marker: string) => {
    const el = field.current;
    if (!el) return;
    const next = wrapSelection(text, el.selectionStart, el.selectionEnd, marker);
    setText(next.text);
    caret.current = { start: next.start, end: next.end };
  };
  const send = async () => {
    const body = toTokens(text.trim(), refsIn(text, refs));
    if ((!body && !files.length && !allowEmpty) || busy || disabled) return;
    setBusy(true);
    onTyping?.(false);
    try {
      const at = later ? new Date(later).getTime() : NaN;
      if (later !== null && schedule && !(at > Date.now())) return;
      if (await (later !== null && schedule ? schedule(body, files, at) : onSend(body, files))) {
        setLater(null);
        setText("");
        setRefs([]);
        setFiles([]);
        if (draftKey) {
          drafts.delete(draftKey);
          draftRefs.delete(draftKey);
        }
      }
    } finally {
      setBusy(false);
      field.current?.focus();
    }
  };
  const fromDevice = async (list: FileList | null) => {
    if (!list || !upload) return;
    setBusy(true);
    try {
      for (const file of [...list].slice(0, CHAT_LIMITS.attachments)) {
        const picked = await upload(file);
        setFiles((f) => [...f, picked].slice(0, CHAT_LIMITS.attachments));
      }
    } catch (e) {
      const { reportError } = await import("@/modules/ui/ui/ui");
      reportError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className={cn(
        "chat-composer",
        place === "conversation" && cn(BOX, "mx-4 mt-0 mb-3 chat-narrow:mx-2 chat-narrow:mb-2"),
        place === "message" && cn(BOX, "mx-0 my-1"),
        place === "call" && "m-0 rounded-none [border:0] [background:none]",
      )}
    >
      {files.length > 0 && (
        <ul className="chat-composer-files m-0 flex list-none flex-wrap gap-1 px-2 pt-2 pb-0" aria-label={t("Angehängte Dateien", "Attached files")}>
          {files.map((f) => (
            <li key={f.id} className="chip gap-1">
              {clipIds.has(f.id) ? <FilmStrip size={12} aria-hidden="true" /> : <Paperclip size={12} aria-hidden="true" />}
              <span>{f.name}</span>
              <button type="button" className="icon-button" aria-label={t(`${f.name} entfernen`, `Remove ${f.name}`)} onClick={() => setFiles((all) => all.filter((x) => x.id !== f.id))}>
                <X size={12} />
              </button>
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
          ref={field}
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
            setText(e.target.value);
            look(e.target.value, e.target.selectionStart);
            onTyping?.(!!e.target.value.trim());
          }}
          onSelect={(e) => look(e.currentTarget.value, e.currentTarget.selectionStart)}
          onBlur={() => {
            window.setTimeout(() => setTrigger(null), 150);
            onTyping?.(false);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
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
              void send();
            }
          }}
        />
        {open && (
          <ul
            className={cn(
              "absolute bottom-full left-2 z-5 mx-0 mt-0 mb-1 max-h-65 max-w-[calc(100%-1rem)] min-w-60 list-none overflow-auto rounded-md border border-border bg-popover p-1 shadow-raised",
              place === "call" && "top-full bottom-auto mt-1 mb-0",
            )}
           id={listId} role="listbox" aria-label={trigger?.kind === "@" ? t("Personen", "People") : t("Seiten", "Pages")}>
            {options.map((o, i) => (
              <li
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
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className={cn("flex flex-wrap items-center gap-1.5 px-1.5 pt-0.5 pb-1.5", place === "call" && "gap-2 px-0 pt-3 pb-0")}>
        <span className={cn("flex flex-1 gap-0.5", place === "call" && "-ms-1.5")} role="group" aria-label={t("Formatieren und einfügen", "Format and insert")}>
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
          {upload && <input ref={deviceInput} type="file" multiple hidden onChange={(e) => void fromDevice(e.target.files).finally(() => (e.target.value = ""))} />}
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
          <button type="button" className="button primary compact" disabled={disabled || busy || (!text.trim() && !files.length && !allowEmpty)} onClick={() => void send()} aria-label={submitLabel ?? t("Senden", "Send")}>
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
              const { registerClip } = await import("@/modules/files/ui/clip-client");
              if (await registerClip(picked.id, clip.seconds, clip.source)) setClipIds((ids) => new Set([...ids, picked.id]));
              setFiles((f) => [...f, picked].slice(0, CHAT_LIMITS.attachments));
              setRecording(false);
              requestAnimationFrame(() => field.current?.focus());
            } catch (e) {
              const { reportError } = await import("@/modules/ui/ui/ui");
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
// A time for <DatePart type="datetime-local"> (local, to the minute).
function localInput(ms: number) {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}
// Unsent texts of this tab, per conversation (and thread).
const drafts = new Map<string, string>();
const draftRefs = new Map<string, ComposerRef[]>();
