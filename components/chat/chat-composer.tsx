"use client";
// Writing a chat message (#951): a text field for Markdown (Enter sends,
// Shift+Enter a new line), "@" for people and @channel, "#" for pages and
// records – shown as "@Name" and "#Title" while typing, sent as tokens
// (lib/chat-client.ts toTokens) –, bold, italic and code around the
// selection, files of the media library (and, where the conversation takes
// them, from the device: chosen, pasted or dropped, #1670), and video clips recorded right here (lib/clips.ts,
// components/clip-recorder.tsx). Used for new messages, replies and edits.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { loadView } from "../load-view";
import dynamic from "next/dynamic";
import { At, Clock, Code, FilmStrip, Hash, Paperclip, PaperPlaneRight, TextB, TextItalic, VideoCamera, X } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { PageIcon } from "../ui";
import { applyChoice, matchPeople, refsIn, toTokens, triggerAt, wrapSelection, type ComposerRef, type Trigger } from "@/lib/chat-client";
import { resolveDropped, takeDropped, takePasted, type Dropped } from "@/lib/dropped-files";
import { FILE_IMAGE_ATTRIBUTE, FILE_IMAGES_ATTRIBUTE, isViewableImage } from "@/lib/file-image-group";
import { draftText, readChatDraft, writeChatDraft } from "@/lib/chat-drafts";
import type { MediaPick } from "../media-picker";
import { QueuedUploads, useUploadQueue } from "../upload-queue";
import { useEditorWork } from "../editor-work";
import { underWay } from "@/lib/upload-queue";
import { isCancelled } from "@/lib/progress-fetch";
import type { ChatUpload } from "./chat-upload";
import { PresenceDot, usePresence } from "./presence";
import { shownPageIcon } from "@/lib/page-link-icons";

// Files of one message, as the server takes them (lib/chat.ts).
const MAX_FILES = 10;

const MediaPickerDialog = dynamic(() => loadView(() => import("../media-picker")), { ssr: false });
const ClipRecorder = dynamic(() => loadView(() => import("../clip-recorder").then((m) => ({ default: m.ClipRecorder }))), { ssr: false });

export type ComposerPage = { id: string; title: string; icon: string; kind: string };
// Made from the id: always an address of this instance, whatever a pick says.
const fileUrl = (f: MediaPick) => `/api/files/${encodeURIComponent(f.id)}`;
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
  instant,
  onCancel,
  extra,
  submitLabel,
  autoFocus,
  draftKey,
  deviceKey,
  schedule,
  allowEmpty,
  online,
  tools = "all",
  onTyping,
  clips,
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
  upload?: ChatUpload;
  disabled?: boolean;
  onSend: (text: string, files: MediaPick[]) => Promise<boolean>;
  // The message stands in the conversation at once and is looked after there,
  // also when it does not go out: the field is free for the next one right
  // away. Waiting for the answer swallowed what was typed meanwhile.
  instant?: boolean;
  onCancel?: () => void;
  extra?: React.ReactNode;
  submitLabel?: string;
  autoFocus?: boolean;
  // Unsent text kept per conversation in this tab.
  draftKey?: string;
  // Where this device keeps it too (lib/chat-drafts.ts). Never given for an
  // encrypted conversation, nor while it is not known whether it is one.
  deviceKey?: string;
  // Sending later (#951): the composer offers a time.
  schedule?: (text: string, files: MediaPick[], at: number) => Promise<boolean>;
  // Sending without text (a call's announcement, components/chat/chat-call.tsx).
  allowEmpty?: boolean;
  // The "@" picker shows who is online, away or in a call.
  online?: boolean;
  // "mention": only the "@" button (a call's one-line announcement).
  tools?: "all" | "mention";
  // "… schreibt" (components/chat/typing.tsx): whether the field has text
  // after a change; false on sending and on leaving the field.
  onTyping?: (active: boolean) => void;
  // "Clip aufnehmen": a video recorded here, uploaded like a file (needs
  // `upload`) and attached as a clip.
  clips?: boolean;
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
  const [sending, setSending] = useState(false);
  // The files on their way up; sending waits for them. One that failed stays
  // with its reason and holds nothing up.
  const { queue, items: uploads } = useUploadQueue<MediaPick>(
    (file, watch) => upload!(file, watch),
    (stored) => setFiles((f) => [...f, stored].slice(0, MAX_FILES)),
  );
  // How many more fit in: what is on its way, or may go again, has its place.
  const room = useRef(MAX_FILES);
  room.current = Math.max(0, MAX_FILES - files.length - uploads.length);
  // A recorded clip, until it is attached and known as a clip. It is nowhere
  // else: leaving the conversation meanwhile asks first.
  const [clipping, setClipping] = useState(false);
  const beginWork = useEditorWork(() => field.current);
  const uploading = underWay(uploads) || clipping;
  const busy = sending || uploading;
  // Enter while a file is still on its way: the composer says what it waits for.
  const [waits, setWaits] = useState(false);
  useEffect(() => {
    if (!uploading) setWaits(false);
  }, [uploading]);
  const [dropping, setDropping] = useState(false);
  // "Später senden": the chosen time (local, datetime-local) while open.
  const [later, setLater] = useState<string | null>(null);
  const [laterWrong, setLaterWrong] = useState(false);
  const laterField = useRef<HTMLInputElement>(null);
  const laterId = useId();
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
  // On its way out: no draft any more, whatever happens to the app meanwhile.
  const leaving = useRef(false);
  useEffect(() => {
    if (!draftKey || leaving.current) return;
    drafts.set(draftKey, text);
    draftRefs.set(draftKey, refs);
  }, [draftKey, text, refs]);
  const loaded = useRef<string | null>(null);
  useEffect(() => {
    if (!deviceKey || leaving.current) return;
    if (draftKey) kept.set(deviceKey, draftKey);
    if (loaded.current !== deviceKey) {
      loaded.current = deviceKey;
      const draft = text ? null : readChatDraft(deviceKey);
      if (draft) {
        setText(draft.text);
        setRefs(draft.refs);
        return;
      }
    }
    writeChatDraft(deviceKey, { text, refs });
  }, [draftKey, deviceKey, text, refs]);
  // Sent or emptied in another tab: not a draft here either.
  useEffect(() => {
    if (!deviceKey) return;
    const other = (e: StorageEvent) => {
      if (e.key !== deviceKey || e.newValue !== null || !e.oldValue || leaving.current) return;
      const gone = draftText(e.oldValue);
      setText((now) => (now === gone ? "" : now));
    };
    window.addEventListener("storage", other);
    return () => window.removeEventListener("storage", other);
  }, [deviceKey]);
  useEffect(() => {
    if (autoFocus) field.current?.focus();
  }, [autoFocus]);

  const followed = usePresence(online ? workspaceId : null);
  const presence = online ? followed : undefined;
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
      .map((p) => ({ key: p.id, label: `#${p.title || t("Ohne Titel", "Untitled")}`, token: `<#page:${p.id}>`, icon: <PageIcon name={shownPageIcon(p.icon, p.kind)} /> }));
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
    if (uploading) return setWaits(true);
    if ((!body && !files.length && !allowEmpty) || busy || disabled) return;
    const at = later ? new Date(later).getTime() : NaN;
    if (later !== null && schedule && !(at > Date.now())) {
      setLaterWrong(true);
      return laterField.current?.focus();
    }
    onTyping?.(false);
    if (instant && later === null) {
      setText("");
      setRefs([]);
      setTrigger(null);
      setFiles([]);
      field.current?.focus();
      await onSend(body, files);
      return;
    }
    setSending(true);
    leaving.current = true;
    if (draftKey) {
      drafts.delete(draftKey);
      draftRefs.delete(draftKey);
    }
    if (deviceKey) writeChatDraft(deviceKey, { text: "", refs: [] });
    let gone = false;
    try {
      if (await (later !== null && schedule ? schedule(body, files, at) : onSend(body, files))) {
        gone = true;
        setLater(null);
        // Only what went out: text and files added meanwhile stay for the next one.
        setText((now) => (now.startsWith(text) ? now.slice(text.length) : now));
        setRefs([]);
        setFiles((all) => all.filter((f) => !files.includes(f)));
      }
    } finally {
      leaving.current = false;
      // Not taken (a time that did not work out): a draft again.
      if (!gone) {
        const now = field.current?.value ?? text;
        if (draftKey) {
          drafts.set(draftKey, now);
          draftRefs.set(draftKey, refs);
        }
        if (deviceKey) writeChatDraft(deviceKey, { text: now, refs });
      }
      setSending(false);
      field.current?.focus();
    }
  };
  const tooMany = async () => {
    const { reportError } = await import("../ui");
    reportError(new Error(t(`Höchstens ${MAX_FILES} Dateien je Nachricht. Schick die übrigen in einer weiteren.`, `At most ${MAX_FILES} files per message. Send the others in another one.`)));
  };
  const fromDevice = async (list: Iterable<File> | null) => {
    if (!list || !upload) return;
    const all = [...list];
    const picked = all.slice(0, room.current);
    if (picked.length < all.length) await tooMany();
    queue.add(picked);
  };
  // Pasted or dropped: a package (a Pages document that is a folder) goes up
  // zipped, another folder gets a message (#799).
  const fromTransfer = async (dropped: Dropped) => {
    const { files: found, errors } = await resolveDropped(dropped);
    void fromDevice(found);
    if (!errors.length) return;
    const { reportError } = await import("../ui");
    for (const error of errors) reportError(error);
  };
  const takesFiles = !!upload && !disabled;
  const dragged = (e: React.DragEvent) => takesFiles && e.dataTransfer.types.includes("Files");
  return (
    <div
      data-toast-above
      data-takes-files
      className={`chat-composer${disabled ? " disabled" : ""}${tools === "all" ? "" : " compact"}`}
      data-dropping={dropping ? "" : undefined}
      onDragOver={(e) => {
        if (!dragged(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "copy";
        setDropping(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(e) => {
        setDropping(false);
        if (!dragged(e)) return;
        e.preventDefault();
        e.stopPropagation();
        void fromTransfer(takeDropped(e.dataTransfer));
        field.current?.focus();
      }}
    >
      {(files.length > 0 || uploads.length > 0) && (
        // Pictures as thumbnails (#1692), each a link that opens the viewer with
        // all attached pictures (components/file-image-viewer.tsx).
        <ul
          className="chat-composer-files"
          aria-label={t("Angehängte Dateien", "Attached files")}
          {...{ [FILE_IMAGES_ATTRIBUTE]: JSON.stringify(files.filter((f) => isViewableImage(f.mime)).map((f) => ({ src: fileUrl(f), alt: f.name }))) }}
        >
          {files.map((f) =>
            isViewableImage(f.mime) ? (
              <li key={f.id} className="chat-composer-image">
                <a href={fileUrl(f)} target="_blank" rel="noopener noreferrer" aria-label={f.name} title={f.name} {...{ [FILE_IMAGE_ATTRIBUTE]: "" }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={fileUrl(f)} alt="" />
                </a>
                <button type="button" className="icon-button" aria-label={t(`${f.name} entfernen`, `Remove ${f.name}`)} onClick={() => setFiles((all) => all.filter((x) => x.id !== f.id))}>
                  <X size={12} />
                </button>
              </li>
            ) : (
              <li key={f.id} className="chip">
                {clipIds.has(f.id) ? <FilmStrip size={12} aria-hidden="true" /> : <Paperclip size={12} aria-hidden="true" />}
                <span>{f.name}</span>
                <button type="button" className="icon-button" aria-label={t(`${f.name} entfernen`, `Remove ${f.name}`)} onClick={() => setFiles((all) => all.filter((x) => x.id !== f.id))}>
                  <X size={12} />
                </button>
              </li>
            ),
          )}
          <QueuedUploads items={uploads} onCancel={queue.cancel} onAgain={queue.again} back={() => field.current} />
        </ul>
      )}
      <p className="chat-composer-waits" role="status">
        {waits && t("Bitte warte, bis die Anhänge hochgeladen sind.", "Please wait until the attachments are uploaded.")}
      </p>
      <div className="chat-composer-field">
        <textarea
          ref={field}
          rows={1}
          value={text}
          disabled={disabled}
          aria-label={label}
          placeholder={placeholder}
          // A text of several lines stays a text field (no combobox).
          aria-controls={open ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={open ? `${listId}-${active}` : undefined}
          maxLength={8000}
          onChange={(e) => {
            setText(e.target.value);
            look(e.target.value, e.target.selectionStart);
            onTyping?.(!!e.target.value.trim());
          }}
          onPaste={(e) => {
            if (!takesFiles) return;
            const pasted = takePasted(e.clipboardData);
            if (!pasted.length) return;
            e.preventDefault();
            void fromTransfer(pasted);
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
          <ul className="chat-suggest" id={listId} role="listbox" aria-label={trigger?.kind === "@" ? t("Personen", "People") : t("Seiten", "Pages")}>
            {options.map((o, i) => (
              <li
                key={o.key}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className={i === active ? "active" : ""}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(o);
                }}
                onMouseMove={() => setActive(i)}
              >
                <span className="chat-suggest-icon" aria-hidden="true">
                  {o.icon}
                </span>
                <span className="chat-suggest-label">{o.label}</span>
                {o.hint && <span className="chat-suggest-hint">{o.hint}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="chat-composer-bar">
        <span className="chat-composer-tools" role="group" aria-label={t("Formatieren und einfügen", "Format and insert")}>
          {tools === "all" && (
            <>
              <button type="button" className="icon-button chat-format" disabled={disabled} aria-label={t("Fett", "Bold")} title={t("Fett", "Bold")} onClick={() => wrap("**")}>
                <TextB size={16} />
              </button>
              <button type="button" className="icon-button chat-format" disabled={disabled} aria-label={t("Kursiv", "Italic")} title={t("Kursiv", "Italic")} onClick={() => wrap("_")}>
                <TextItalic size={16} />
              </button>
              <button type="button" className="icon-button chat-format" disabled={disabled} aria-label={t("Code", "Code")} title={t("Code", "Code")} onClick={() => wrap("`")}>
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
            <button type="button" className="icon-button" disabled={disabled || sending} aria-label={t("Datei anhängen", "Attach a file")} title={t("Datei anhängen", "Attach a file")} onClick={() => (attach ? setPicking(true) : deviceInput.current?.click())}>
              <Paperclip size={16} />
            </button>
          )}
          {clips && upload && (
            <button type="button" className="icon-button" disabled={disabled || busy} aria-label={t("Clip aufnehmen", "Record a clip")} title={t("Clip aufnehmen", "Record a clip")} onClick={() => (room.current ? setRecording(true) : void tooMany())}>
              <VideoCamera size={16} />
            </button>
          )}
          {upload && <input ref={deviceInput} type="file" multiple hidden onChange={(e) => void fromDevice(e.target.files).finally(() => (e.target.value = ""))} />}
        </span>
        {extra}
        {schedule && later !== null && (
          <label className="chat-later">
            <span>{t("Senden am", "Send on")}</span>
            <input
              ref={laterField}
              type="datetime-local"
              value={later}
              min={localInput(Date.now() + 60_000)}
              aria-invalid={laterWrong || undefined}
              aria-describedby={laterWrong ? laterId : undefined}
              onChange={(e) => {
                setLater(e.target.value);
                setLaterWrong(false);
              }}
            />
          </label>
        )}
        {schedule && later !== null && laterWrong && (
          <p id={laterId} className="field-error" role="alert">
            {t("Bitte einen Zeitpunkt in der Zukunft wählen.", "Please choose a time in the future.")}
          </p>
        )}
        <span className="chat-composer-send">
          {schedule && (
            <button
              type="button"
              className="icon-button"
              aria-pressed={later !== null}
              disabled={disabled}
              aria-label={t("Später senden", "Send later")}
              title={t("Später senden", "Send later")}
              onClick={() => {
                setLater(later === null ? localInput(Date.now() + 3_600_000) : null);
                setLaterWrong(false);
              }}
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
          // Its chip shows the share; given up or failed, the recording is back.
          aside
          onUse={async (clip) => {
            setClipping(true);
            const over = beginWork({ file: clip.file.name, only: true, cancel: () => {} });
            try {
              const { registerClip } = await import("../clip-client");
              const picked = await queue.one(clip.file);
              setFiles((f) => [...f, picked].slice(0, MAX_FILES));
              if (await registerClip(picked.id, clip.seconds, clip.source)) setClipIds((ids) => new Set([...ids, picked.id]));
              setRecording(false);
              requestAnimationFrame(() => field.current?.focus());
            } catch (e) {
              if (isCancelled(e)) return;
              const { reportError } = await import("../ui");
              reportError(e);
            } finally {
              over();
              setClipping(false);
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
            if (!room.current && !files.some((x) => x.id === file.id)) void tooMany();
            else setFiles((f) => [...f.filter((x) => x.id !== file.id), file]);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
          onUpload={upload ? () => deviceInput.current?.click() : undefined}
        />
      )}
    </div>
  );
}
// A time for <input type="datetime-local"> (local, to the minute).
function localInput(ms: number) {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}
// Unsent texts of this tab, per conversation (and thread).
const drafts = new Map<string, string>();
const draftRefs = new Map<string, ComposerRef[]>();
// Which of them this device keeps under which key: sent or emptied in another
// tab, a conversation that is not open here forgets it as well.
const kept = new Map<string, string>();
if (typeof window !== "undefined")
  window.addEventListener("storage", (e) => {
    if (!e.key || e.newValue !== null || !e.oldValue) return;
    const draftKey = kept.get(e.key);
    if (!draftKey || drafts.get(draftKey) !== draftText(e.oldValue)) return;
    drafts.delete(draftKey);
    draftRefs.delete(draftKey);
  });
