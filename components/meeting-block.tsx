"use client";
// The meeting block (#199, "/meet"): header (calendar event, title, date,
// attendees, full page, settings), recording (microphone and – in the
// desktop app – the call's sound), and the tabs Zusammenfassung · Notizen ·
// Transkript. Summary, notes and transcript are document content
// (lib/meeting-schema.ts); this view only shows one of them at a time,
// links the citation chips ("08:17", the time of their passage) to their
// transcript passage (hover shows it, a click opens the transcript there
// and plays the kept audio) and
// talks to /api/meetings (lib/meetings.ts, lib/meeting-recorder.ts).
//
// #229: settings, attendees and the calendar event open anchored menus
// that float above the content (components/block-menu.tsx,
// components/meeting-popover.tsx) – nothing pushes the block down. One
// prominent action per state: before = start, during = stop, after = none
// (a failure: process again); "continue recording" lives in the menu.
import { clockOptions } from "@/lib/clock";
import { prefersReducedMotion } from "@/lib/motion";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, Fragment, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import {
  ArrowClockwise,
  ArrowLeft,
  ArrowsClockwise,
  ArrowsOut,
  CalendarBlank,
  CaretDown,
  CaretRight,
  ChatCircleText,
  Eye,
  EyeSlash,
  Gear,
  Globe,
  Link as LinkIcon,
  LockSimple,
  LockSimpleOpen,
  MagnifyingGlass,
  Microphone,
  NotePencil,
  Pause,
  Play,
  Plus,
  ShieldCheck,
  SpeakerHigh,
  Stop,
  Trash,
  UploadSimple,
  UserPlus,
  UsersThree,
  Warning,
  Waveform,
  X,
  BellRinging,
  ListChecks,
} from "@phosphor-icons/react";
import { useLocale, useT } from "./i18n";
import { Button } from "./ui-kit";
import { choiceKeys, tabStop } from "./choice-keys";
import { confirmAsk, confirmDanger } from "./confirm-dialog";
import { serverMessage } from "@/lib/server-message";
import { useEditorEditable } from "./editor-editable";
import { Meeting, MeetingCite, MeetingTranscript } from "@/lib/meeting-schema";
import { BROWSER_CAPTURE_HINT, MEETING_LANGUAGES, MEETING_LANGUAGE_NAMES, MEETING_PRESETS, MEETING_PRESET_LABELS, citeAria, citeLabel, meetingSegmentIndex, type CitedSegment, type MeetingLanguage, type MeetingPreset, type MeetingTrack } from "@/lib/meeting-core";
import { isCancelled } from "@/lib/progress-fetch";
import { UploadBar } from "./upload-bar";
import { MeetingRecorder, activeRecorder, getJson, postJson, systemAudioSupport, uploadMeetingFiles, type RecorderState } from "@/lib/meeting-recorder";
import {
  calmState,
  canRetranscribe,
  chosenTitle,
  errorDetail,
  glossaryOf,
  groupEvents,
  guestName,
  matchMembers,
  normalizeLevels,
  silentSourceOf,
  transcribingText,
  transcriptEditableByDefault,
  withGlossaryEntry,
  type TranscriptionProgress,
} from "@/lib/meeting-ui";
import {
  clearTranscript,
  onTranscriptLocks,
  replaceInTranscript,
  segmentCounts,
  setTranscriptUnlocked,
  transcriptEditPlugin,
  transcriptMatches,
  transcriptUnlocked,
} from "@/lib/meeting-transcript-edit";
import { minutesLeftText, minutesUsedUp, type TranscriptionQuotaInfo } from "@/lib/transcription-quota-text";
import { formatTimestamp } from "@/lib/transcript";
import { tr } from "@/lib/locale-tag";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { localeTag, textLocale } from "@/lib/i18n";
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import { streamAiFrom } from "@/lib/ai/client";
import { BlockMenu, type BlockMenuClose, type BlockMenuItem, type BlockMenuView } from "./block-menu";
import { AnchoredPopover } from "./meeting-popover";
import { escapeForLayer, layerHost } from "./layer-host";
import { openLayerCount } from "@/lib/back-layers";
import { LoadState } from "./load-state";
import { MeetingLevels } from "./meeting-levels";
import { Avatar, endedSession, Modal } from "./ui";
import { useAnnounced } from "./focus-after";
import { useKeepFocus } from "./dialog-focus";
import { useBackLayer } from "./use-back-layer";
import { useLoad } from "./use-load";
import { AiMarkdown } from "./ai-markdown";
import { AiResultsPanel, type AiResultsRequest } from "./ai-results";
import { useAiAvailability } from "./ai-context";
import type { User } from "@/lib/types";

export type MeetingContext = {
  userId: string;
  pageId: string;
  rowId?: string;
  workspaceId: string;
  members: User[];
  editable: boolean;
  onError: (message: string) => void;
  // "Link zur Besprechung kopieren": the block's link (components/editor.tsx).
  copyLink?: (pos: number) => void;
};
type Status = {
  status: string;
  error: string | null;
  durationMs: number;
  sessions: { n: number; offsetMs: number; state: string; by?: string; byName: string }[];
  audio: { session: number; track: MeetingTrack; url: string }[];
  audioUntil: number | null;
  summarizedAt?: number | null;
  // People the AI summary gave a task to who are not told yet.
  pendingAssignees?: { id: string; name: string }[];
  // Results prepared after processing wait for this person (#1317).
  resultsReady?: boolean;
  consentRequired: boolean;
  transcription: boolean;
  progress?: TranscriptionProgress | null;
  [key: string]: unknown;
};
type Settings = {
  consentRequired: boolean;
  consentText: string;
  defaultConsentText: string;
  transcription: boolean;
  languages?: MeetingLanguage[];
  // Results from transcripts (#1317): off, on a button, automatically.
  results?: { mode: "off" | "button" | "auto" };
  // The reader's transcription minutes (#817).
  transcriptionQuota?: TranscriptionQuotaInfo;
  [key: string]: unknown;
};
type Attendee = { id?: string; name: string };
type Tab = "summary" | "agenda" | "transcript";
type DayEvent = {
  title: string;
  start: string;
  end?: string;
  timed: boolean;
  source?: string;
  calendar?: boolean;
  rowId?: string;
  pageId?: string;
  // Titled by a linked record (lib/journal-extras.ts).
  linked?: boolean;
  uid?: string;
  attendees?: { email: string; name: string }[];
};

const parseAttendees = (raw: unknown): Attendee[] => {
  try {
    const list = JSON.parse(String(raw || "[]"));
    return Array.isArray(list) ? list.filter((a) => a && typeof a.name === "string") : [];
  } catch {
    return [];
  }
};
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const BUSY = new Set(["transcribing", "summarizing"]);
// The separators of a menu level without empty groups.
const tidy = (items: (BlockMenuItem | false | null | undefined)[]): BlockMenuItem[] => {
  const out: BlockMenuItem[] = [];
  for (const item of items) {
    if (!item) continue;
    if (item === "separator" && (!out.length || out[out.length - 1] === "separator")) continue;
    out.push(item);
  }
  while (out[out.length - 1] === "separator") out.pop();
  return out;
};

// A level above this counts as sound again (RMS, 0–1).
const SOUND = 0.02;
// Per person and device: record everyone through the browser (Chrome/Edge),
// and microphone and call as one track.
const PREF_BROWSER = "flowplan-meeting-capture-all";
const PREF_MIX = "flowplan-meeting-mix";
const readPref = (key: string) => {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
};
const writePref = (key: string, on: boolean) => {
  try {
    if (on) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {}
};
const useTranscriptUnlocked = (meetingId: string) =>
  useSyncExternalStore(
    onTranscriptLocks,
    () => transcriptUnlocked(meetingId),
    () => false,
  );

function MeetingView({ node, updateAttributes, editor, extension, getPos }: NodeViewProps) {
  const t = useT();
  const keyHints = useKeyboardHints();
  const locale = useLocale();
  const context = (extension.options as { context: () => MeetingContext }).context();
  const hostEditable = useEditorEditable(editor);
  const canEdit = hostEditable && context.editable;
  const meetingId = String(node.attrs.meetingId || "");
  const attendees = parseAttendees(node.attrs.attendees);
  const [tab, setTab] = useState<Tab>("summary");
  const tabsId = useId();
  const [expanded, setExpanded] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [menu, setMenu] = useState<DOMRect | null>(null);
  const [picker, setPicker] = useState<"" | "attendees" | "events">("");
  const [consentOpen, setConsentOpen] = useState(false);
  // Files chosen for upload that wait for the consent; none: it is about recording.
  const [waiting, setWaiting] = useState<File[]>([]);
  const [askOpen, setAskOpen] = useState(false);
  const [consent, setConsent] = useState(false);
  const [recorder, setRecorder] = useState<MeetingRecorder | null>(null);
  const [recording, setRecording] = useState<RecorderState | null>(null);
  const [silent, setSilent] = useState<MeetingTrack | null>(null);
  const [notice, setNotice] = useState("");
  const [upload, setUpload] = useState<number | null>(null);
  const uploading = useRef<AbortController | null>(null);
  const [hover, setHover] = useState<{ text: string; label: string; x: number; y: number } | null>(null);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<{ text: string; sids: string[] } | null>(null);
  const [asking, setAsking] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [toGlossary, setToGlossary] = useState(false);
  const [focus, setFocus] = useState("");
  const focusTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const root = useRef<HTMLDivElement>(null);
  // As a full page the block covers everything: "Zurück" at its top left
  // (#2099), Escape and back make it small again, and the focus stays in it
  // until then.
  const sizeButton = useRef<HTMLButtonElement>(null);
  const backBar = useRef<HTMLDivElement>(null);
  const collapse = useCallback(() => setExpanded(false), []);
  // The button that was used goes with the change, the one for the way back
  // has the focus then. Closing, someone writing in the block keeps the caret.
  const wasExpanded = useRef(false);
  useLayoutEffect(() => {
    if (expanded === wasExpanded.current) return;
    wasExpanded.current = expanded;
    if (expanded) return backBar.current?.querySelector("button")?.focus({ preventScroll: true });
    const now = document.activeElement;
    if (!(now instanceof HTMLElement && (now.isContentEditable || now.matches("input, textarea")))) sizeButton.current?.focus();
  }, [expanded]);
  useBackLayer(expanded, collapse);
  useKeepFocus(root, expanded);
  useEffect(() => {
    if (!expanded) return;
    // A menu or dialog opened since then takes Escape first. The editor marks
    // every Escape in its text as handled.
    const layers = openLayerCount();
    let mine = false;
    const before = (e: KeyboardEvent) => (mine = e.key === "Escape" && !e.isComposing && openLayerCount() <= layers);
    const key = (e: KeyboardEvent) => {
      const text = e.target instanceof HTMLElement && e.target.isContentEditable;
      if (!mine || (e.defaultPrevented && !text && !escapeForLayer(e))) return;
      e.preventDefault();
      collapse();
    };
    window.addEventListener("keydown", before, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", before, true);
      window.removeEventListener("keydown", key);
    };
  }, [expanded, collapse]);
  const audio = useRef<HTMLAudioElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const gear = useRef<HTMLButtonElement>(null);
  const plus = useRef<HTMLButtonElement>(null);
  const calendar = useRef<HTMLButtonElement>(null);
  const system = useMemo(() => systemAudioSupport(), []);
  const unlocked = useTranscriptUnlocked(meetingId);
  const language = (MEETING_LANGUAGES as readonly string[]).includes(String(node.attrs.language)) ? (node.attrs.language as MeetingLanguage) : null;
  // The language menu offers the workspace's meeting languages (#778; all
  // when it has none), and the block's own one.
  const workspaceLanguages = settings?.languages;
  const offeredLanguages = workspaceLanguages?.length ? MEETING_LANGUAGES.filter((l) => workspaceLanguages.includes(l) || l === language) : MEETING_LANGUAGES;
  // The spoken language: Traditional Chinese (zh-Hant, #1057) speaks "zh", Brazilian Portuguese "pt".
  const spoken = language || textLocale(locale).split("-")[0];
  const position = () => (typeof getPos === "function" ? getPos() : undefined);

  // A block without id (old paste) or a copy of another block: its own id.
  const renew = useCallback(() => updateAttributes({ meetingId: crypto.randomUUID() }), [updateAttributes]);
  useEffect(() => {
    if (!/^[0-9a-f-]{36}$/i.test(meetingId) && canEdit) renew();
  }, [meetingId, canEdit, renew]);

  const load = useCallback(async () => {
    if (!/^[0-9a-f-]{36}$/i.test(meetingId)) return;
    try {
      // A block nobody recorded with yet answers an empty status ("new").
      setStatus(await getJson<Status>(`/api/meetings/${meetingId}`));
    } catch {
      setStatus(null);
    }
  }, [meetingId]);
  useEffect(() => void load(), [load]);
  const loadSettings = useCallback(
    () =>
      void getJson<Settings>(`/api/meetings/settings?workspaceId=${context.workspaceId}`)
        .then(setSettings)
        .catch(() => {}),
    [context.workspaceId],
  );
  useEffect(loadSettings, [loadSettings]);
  // The workspace may open transcripts for editing by default.
  const defaulted = useRef(false);
  useEffect(() => {
    if (!settings || defaulted.current) return;
    defaulted.current = true;
    if (transcriptEditableByDefault(settings)) setTranscriptUnlocked(meetingId, true);
  }, [settings, meetingId]);
  // While the server works: ask again every few seconds.
  useEffect(() => {
    if (!status || !BUSY.has(status.status)) return;
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [status, load]);
  // A recording that runs on while this view is drawn again.
  useEffect(() => {
    const running = recorder || activeRecorder(meetingId);
    if (!running) return;
    if (!recorder) setRecorder(running);
    return running.subscribe(setRecording);
  }, [recorder, meetingId]);
  // A source that stays silent (the warning goes once that source has sound
  // again); the levels themselves: components/meeting-levels.tsx.
  useEffect(() => {
    if (!recorder) return;
    return recorder.subscribeLevels(
      (next) => {
        const read = normalizeLevels(next);
        setSilent((quiet) => (quiet && (read[quiet] || 0) > SOUND ? null : quiet));
      },
      (source) => setSilent(source),
    );
  }, [recorder]);

  // ---- Citation chips: hover, focus and click (they are document content) ----
  const segmentElement = useCallback((sid: string) => root.current?.querySelector<HTMLElement>(`[data-meeting-part="transcript"] [data-segment="${CSS.escape(sid)}"]`) || null, []);
  const openSegment = useCallback(
    (sid: string) => {
      setTab("transcript");
      requestAnimationFrame(() => {
        const el = segmentElement(sid);
        if (!el) return;
        // A hidden line (invented in silence) is shown when it is cited.
        if (el.hasAttribute("data-hallucination")) setShowHidden(true);
        el.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
        // Highlighted by a rule, not a class: the editor owns the passage's DOM.
        setFocus(sid);
        clearTimeout(focusTimer.current);
        focusTimer.current = setTimeout(() => setFocus(""), 2600);
        // Kept audio plays from there.
        const session = Number(el.getAttribute("data-session")) || 1;
        const track = (el.getAttribute("data-track") || "me") as MeetingTrack;
        const kept = status?.audio.find((a) => a.session === session && a.track === track) || status?.audio.find((a) => a.session === session);
        if (kept && audio.current) {
          // The file of a later session starts at that session's offset.
          const at = Math.max(0, Number(el.getAttribute("data-start")) - sessionOffset(session));
          if (!audio.current.src.endsWith(kept.url)) audio.current.src = kept.url;
          audio.current.currentTime = at;
          void audio.current.play().catch(() => {});
        }
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [status, segmentElement],
  );
  // Where each session's audio starts in the transcript's time.
  const sessionOffset = (n: number) => (status?.sessions.find((s) => s.n === n)?.offsetMs || 0) / 1000;
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const chip = (target: EventTarget | null) => (target as HTMLElement | null)?.closest?.<HTMLElement>("sup[data-meeting-cite]") || null;
    const over = (event: Event) => {
      const c = chip(event.target);
      if (!c) return setHover(null);
      const segment = segmentElement(c.getAttribute("data-meeting-cite") || "");
      const box = c.getBoundingClientRect(),
        host = el.getBoundingClientRect();
      setHover({
        text: segment?.textContent || t("Diese Stelle ist nicht mehr im Transkript.", "This passage is no longer in the transcript."),
        // "08:17 · Ada"; the chip's own text when the passage is gone.
        label: segment?.getAttribute("data-label") || c.textContent || "",
        x: box.left - host.left + box.width / 2,
        y: box.bottom - host.top + 6,
      });
    };
    const click = (event: MouseEvent) => {
      const c = chip(event.target);
      if (!c) return;
      event.preventDefault();
      event.stopPropagation();
      setHover(null);
      openSegment(c.getAttribute("data-meeting-cite") || "");
      // By key: the chip goes with its tab, the focus to the open one.
      if (!event.detail) requestAnimationFrame(() => el.querySelector<HTMLElement>('.meeting-tabs [role="tab"][aria-selected="true"]')?.focus({ preventScroll: true }));
    };
    const left = (event: FocusEvent) => {
      if (chip(event.target)) setHover(null);
    };
    el.addEventListener("mouseover", over);
    el.addEventListener("focusin", over);
    el.addEventListener("focusout", left);
    el.addEventListener("click", click, true);
    return () => {
      el.removeEventListener("mouseover", over);
      el.removeEventListener("focusin", over);
      el.removeEventListener("focusout", left);
      el.removeEventListener("click", click, true);
    };
  }, [segmentElement, openSegment, t]);

  // ---- Recording ----
  const consentText = settings?.consentText?.trim() || settings?.defaultConsentText || "";
  const transcription = settings?.transcription ?? status?.transcription ?? true;
  const owner = (context.members.find((m) => m.id === context.userId) as (User & { role?: string }) | undefined)?.role;
  const mayChangeWorkspace = owner === undefined || owner === "owner";
  const handle = (error: unknown) => {
    const e = error as Error & { code?: string };
    if (e.code === "copy") {
      renew();
      context.onError(t("Dieser Block war eine Kopie und hat eine eigene Aufnahme bekommen. Bitte erneut starten.", "This block was a copy and got a recording of its own. Please start again."));
      return;
    }
    context.onError(e.message);
  };
  // In Chrome/Edge everyone can be recorded through the screen sharing's
  // sound; elsewhere in a browser only the microphone.
  const browserAll = !system.supported && !!system.browser?.supported;
  const [captureAll, setCaptureAll] = useState(false);
  const [mix, setMix] = useState(false);
  useEffect(() => {
    setCaptureAll(readPref(PREF_BROWSER));
    setMix(readPref(PREF_MIX));
  }, []);
  const begin = async (everyone = browserAll && captureAll) => {
    if (settings?.consentRequired && !consent) {
      setWaiting([]);
      return setConsentOpen(true);
    }
    setConsentOpen(false);
    setNotice("");
    if (browserAll) {
      setCaptureAll(everyone);
      writePref(PREF_BROWSER, everyone);
    }
    const next = new MeetingRecorder({
      meetingId,
      pageId: context.pageId,
      rowId: context.rowId,
      consent,
      system: system.supported,
      capture: browserAll && everyone ? "browser" : "desktop",
      mix,
      language: { tag: spoken, chosen: !!language },
      onError: context.onError,
    });
    try {
      setSilent(null);
      await next.start();
      setRecorder(next);
      // The call's sound was wanted but is not there: why.
      if ((system.supported || (browserAll && everyone)) && next.systemReason) setNotice(systemNotice(next.systemReason));
      else if (!system.supported && system.reason !== "browser") setNotice(systemNotice(system.reason));
      await load();
    } catch (error) {
      setRecording(null);
      handle(error);
    }
  };
  const systemNotice = (reason?: string) =>
    reason === "permission"
      ? t(
          "Kein Zugriff auf den Systemton: Systemeinstellungen → Datenschutz & Sicherheit → Bildschirm- & Systemaudioaufnahme, Flowplan erlauben und neu starten. Es wird nur das Mikrofon aufgenommen.",
          "No access to the system sound: System Settings → Privacy & Security → Screen & System Audio Recording, allow Flowplan and restart it. Only the microphone is recorded.",
        )
      : reason === "update"
        ? t("Desktop-App aktualisieren, um Systemton aufzunehmen.", "Update the desktop app to record the system sound.")
        : reason === "cancelled"
          ? t("Keine Freigabe gewählt – es wird nur das Mikrofon aufgenommen.", "No sharing chosen – only the microphone is recorded.")
          : reason === "no-audio"
            ? t(
                "Die Freigabe hat keinen Ton – beim nächsten Mal „Tab-Audio teilen“ bzw. „Systemaudio teilen“ ankreuzen. Es wird nur das Mikrofon aufgenommen.",
                "The sharing has no sound – next time tick “Share tab audio” or “Share system audio”. Only the microphone is recorded.",
              )
            : reason === "no-sound-server"
              ? t(
                  "Kein Soundserver für den Systemton gefunden (PulseAudio oder PipeWire) – es wird nur das Mikrofon aufgenommen.",
                  "No sound server found for the system sound (PulseAudio or PipeWire) – only the microphone is recorded.",
                )
              : t("Systemton ist auf diesem System nicht verfügbar – es wird nur das Mikrofon aufgenommen.", "System sound is not available on this system – only the microphone is recorded.");
  const stop = async (atLimit = false) => {
    if (!recorder) return;
    // Ending means: transcribe, summarise, done – asked once (not when the
    // longest recording is reached, #817).
    if (!atLimit && !(await confirmAsk(t("Besprechung beenden? Danach wird transkribiert und zusammengefasst.", "End the meeting? It is then transcribed and summarised."), t("Beenden", "End||meeting")))) return;
    try {
      await recorder.stop(spoken);
    } catch (error) {
      handle(error);
    }
    setRecorder(null);
    setRecording(null);
    setSilent(null);
    await load();
    setTab("transcript");
  };
  // The longest recording reached (#817): ended without asking.
  const ending = useRef(false);
  useEffect(() => {
    if (!recording || recording.phase !== "recording" || !recording.limitMs || recording.elapsedMs < recording.limitMs || ending.current) return;
    ending.current = true;
    context.onError(t("Die längste mögliche Aufnahme ist erreicht – die Besprechung wird beendet.", "The longest possible recording is reached – the meeting is being ended."));
    void stop(true).finally(() => (ending.current = false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording]);
  const quota = settings?.transcriptionQuota;
  const quotaText = quota ? minutesLeftText(quota, t) : null;
  const quotaUsedUp = minutesUsedUp(quota);
  const uploadFiles = async (picked: File[]) => {
    if (!picked.length) return;
    if (settings?.consentRequired && !consent) {
      setWaiting(picked);
      return setConsentOpen(true);
    }
    setConsentOpen(false);
    // Two files: the first is the microphone, the second the call.
    const chosen: Partial<Record<MeetingTrack, File>> = picked.length === 2 ? { me: picked[0], others: picked[1] } : { mixed: picked[0] };
    const control = new AbortController();
    uploading.current = control;
    setUpload(0);
    try {
      await uploadMeetingFiles({ meetingId, pageId: context.pageId, rowId: context.rowId, consent, language: spoken, files: chosen }, { signal: control.signal, onProgress: setUpload, onStatus: (status) => endedSession("/api/meetings", status) });
    } catch (error) {
      // The block is as it was before, also without a connection.
      setUpload(null);
      if (!isCancelled(error)) handle(error);
    }
    await load();
    // Not that of another file chosen meanwhile.
    if (uploading.current === control) setUpload(null);
  };
  const playConsent = () => {
    if (typeof speechSynthesis === "undefined") return;
    const utterance = new SpeechSynthesisUtterance(consentText);
    utterance.lang = locale === "de" ? "de-DE" : locale === "pl" ? "pl-PL" : locale === "pt" ? "pt-PT" : locale === "pt-BR" ? "pt-BR" : locale === "es" ? "es-ES" : locale === "hi" ? "hi-IN" : locale === "ko" ? "ko-KR" : locale === "fr" ? "fr-FR" : locale === "zh" ? "zh-CN" : locale === "zh-Hant" ? "zh-TW" : locale === "ru" ? "ru-RU" : "en-US";
    speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
  };
  const saveSettings = async (patch: Record<string, unknown>) => {
    try {
      setSettings(await postJson<Settings>("/api/meetings/settings", { workspaceId: context.workspaceId, settings: patch }));
    } catch (error) {
      handle(error);
    }
  };
  const regenerate = async (instructions?: MeetingPreset) => {
    try {
      setStatus((s) => (s ? { ...s, status: "summarizing" } : s));
      await postJson(`/api/meetings/${meetingId}/summarize`, { instructions: instructions ?? node.attrs.instructions, prompt: node.attrs.prompt, language: spoken });
      setTab("summary");
    } catch (error) {
      handle(error);
    }
    await load();
  };
  // Results (#1317, components/ai-results.tsx): the summary's tasks and
  // decisions and what else the meeting led to, in one panel – where the
  // summary's people are notified, too, once the workspace switched it on.
  const [resultsRequest, setResultsRequest] = useState<AiResultsRequest | null>(null);
  const aiActions = useAiAvailability("actions", context.pageId);
  const resultsOn = canEdit && !!settings?.results && settings.results.mode !== "off" && aiActions === "ok";
  const openResults = () => setResultsRequest({ source: { kind: "meeting", meetingId } });
  // The summary's tasks tell their people only once someone here confirms
  // (the AI chose them from what was said).
  const [telling, setTelling] = useState(false);
  const names = (people: { name: string }[]) => new Intl.ListFormat(localeTag(locale), { type: "conjunction" }).format(people.map((p) => p.name));
  const confirmAssignees = async (notify: boolean) => {
    setTelling(true);
    try {
      setStatus(await postJson<Status>(`/api/meetings/${meetingId}/assignees`, { notify }));
    } catch (error) {
      handle(error);
    }
    setTelling(false);
  };
  const retry = async () => {
    try {
      await postJson(`/api/meetings/${meetingId}/retry`, { language: spoken });
    } catch (error) {
      handle(error);
    }
    await load();
  };
  // Transcribing the kept audio again: the server first says how many
  // passages people corrected; those stay unless they are to be replaced.
  const [corrected, setCorrected] = useState(0);
  const retranscribe = async (force?: boolean) => {
    if (force === undefined) {
      try {
        const { edited } = await postJson<{ edited?: number }>(`/api/meetings/${meetingId}/retranscribe`, { language: spoken, dryRun: true });
        if (edited) return setCorrected(edited);
      } catch (error) {
        return handle(error);
      }
      if (!(await confirmAsk(t("Erneut transkribieren? Transkript und Zusammenfassung werden neu erstellt.", "Transcribe again? The transcript and the summary are created anew."), t("Erneut transkribieren", "Transcribe again")))) return;
    }
    setCorrected(0);
    try {
      setStatus((s) => (s ? { ...s, status: "transcribing" } : s));
      await postJson(`/api/meetings/${meetingId}/retranscribe`, { language: spoken, ...(force ? { force: true } : {}) });
    } catch (error) {
      handle(error);
    }
    await load();
  };
  const deleteAudio = async () => {
    if (!(await confirmDanger(t("Audio jetzt löschen? Transkript und Zusammenfassung bleiben erhalten.", "Delete the audio now? The transcript and the summary are kept."), t("Löschen", "Delete")))) return;
    try {
      await postJson(`/api/meetings/${meetingId}/audio/delete`, {});
    } catch (error) {
      handle(error);
    }
    await load();
  };
  const undoKeys = keyHints.suffix("Mod+Z");
  const deleteTranscript = async () => {
    if (!(await confirmDanger(`${t("Transkript löschen? Die Zusammenfassung bleibt; ihre Quellenverweise zeigen dann ins Leere.", "Delete the transcript? The summary stays; its source references then point nowhere.")} ${t(`Das lässt sich rückgängig machen${undoKeys}.`, `This can be undone${undoKeys}.`)}`, t("Löschen", "Delete"))))
      return;
    const pos = position();
    if (pos === undefined) return;
    const change = clearTranscript(editor.state, pos);
    if (change) editor.view.dispatch(change);
  };

  // ---- "Frag diese Besprechung" ----
  const ask = async () => {
    if (!question.trim() || asking) return;
    setAsking(true);
    // The answer below belongs to the question above it.
    setAnswer(null);
    let sids: string[] = [];
    try {
      const text = await streamAiFrom(
        `/api/meetings/${meetingId}/ask`,
        { question },
        {
          onResponse: (r) => {
            try {
              sids = JSON.parse(atob(r.headers.get("X-Flowplan-Segments") || "") || "[]");
            } catch {}
          },
          onText: (_piece, all) => setAnswer({ text: all, sids }),
        },
      );
      setAnswer({ text, sids });
    } catch (error) {
      handle(error);
    } finally {
      setAsking(false);
    }
  };
  const answerParts = (text: string, sids: string[]) =>
    text.split(/(\[S\d+\])/g).map((part, i) => {
      const m = /^\[S(\d+)\]$/.exec(part);
      const sid = m ? sids[Number(m[1]) - 1] : "";
      if (!sid) return <span key={i}>{part}</span>;
      // The passage's time, as the summary's chips show it.
      const segment = segmentElement(sid);
      const label = citeLabel({ n: m![1] }, segment ? { start: Number(segment.getAttribute("data-start")) || 0 } : null);
      return (
        <button
          key={i}
          type="button"
          className="meeting-cite-button"
          onClick={() => openSegment(sid)}
          title={t("Im Transkript zeigen", "Show in transcript")}
          aria-label={citeAria(label, segment?.textContent, t("Quelle", "Source"))}
        >
          {label}
        </button>
      );
    });

  // ---- Calendar event ----
  const date = String(node.attrs.date || "");
  const chooseEvent = (event: DayEvent) => {
    const byMail = new Map(context.members.filter((m) => m.email).map((m) => [m.email.toLowerCase(), m]));
    const people: Attendee[] = [...attendees];
    for (const a of event.attendees || []) {
      const member = byMail.get(a.email.toLowerCase());
      const entry = member ? { id: member.id, name: member.name } : { name: a.name || a.email };
      if (!people.some((p) => (entry.id ? p.id === entry.id : p.name === entry.name))) people.push(entry);
    }
    const key = event.rowId ? `row:${event.rowId}@${event.start.slice(0, 10)}` : `ics:${event.uid || event.title}@${event.start.slice(0, 10)}`;
    updateAttributes({
      title: chosenTitle(event, String(node.attrs.title || "")),
      date: event.start.slice(0, 10) || date,
      attendees: JSON.stringify(people),
      event: key,
      eventStart: event.start,
    });
    setPicker("");
    calendar.current?.focus({ preventScroll: true });
    // The reminder when the event starts goes to whoever linked it.
    void postJson(`/api/meetings/${meetingId}/event`, {
      pageId: context.pageId,
      rowId: context.rowId || null,
      event: key,
      title: event.title || String(node.attrs.title || ""),
      start: event.start,
      timed: event.timed,
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }).catch(handle);
  };
  const addAttendee = (a: Attendee) => {
    if (attendees.some((p) => (a.id ? p.id === a.id : p.name === a.name))) return;
    updateAttributes({ attendees: JSON.stringify([...attendees, a]) });
  };
  const removeAttendee = (index: number) => updateAttributes({ attendees: JSON.stringify(attendees.filter((_, i) => i !== index)) });

  const live = !!recording && recording.phase !== "done";
  const busy = !!status && BUSY.has(status.status);
  const dateLabel = date
    ? new Intl.DateTimeFormat(localeTag(locale), { weekday: "short", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`))
    : t("Ohne Datum", "No date");
  const instructions = (MEETING_PRESETS as readonly string[]).includes(String(node.attrs.instructions)) ? (node.attrs.instructions as MeetingPreset) : "auto";
  const summaryEmpty = node.firstChild?.textContent.trim() === "";
  const transcriptEmpty = !node.child(2)?.childCount;
  const notesEmpty = node.child(1)?.textContent.trim() === "" && (node.child(1)?.childCount || 0) <= 1;
  const recorded = (status?.sessions.length || 0) > 0;
  const counts = segmentCounts(node);
  const calm = calmState(status, { userId: context.userId, transcript: !transcriptEmpty, summary: !summaryEmpty, recordingHere: live });
  const detail = errorDetail(status);
  // The phase as it is shown and said; the clock and the percentage beside it
  // are no live region. A recording that was done before is not news.
  const busyText = status?.status === "transcribing" ? t("Wird transkribiert …", "Transcribing …") : t("Zusammenfassung wird erstellt …", "Writing the summary …");
  const elsewhereText = calm.kind === "elsewhere" ? (calm.name ? t(`${calm.name} nimmt gerade auf …`, `${calm.name} is recording …`) : t("Wird gerade aufgenommen …", "Recording …")) : "";
  const doneText =
    calm.kind === "done"
      ? [
          calm.durationMs ? t(`${formatTimestamp(calm.durationMs / 1000)} aufgenommen`, `${formatTimestamp(calm.durationMs / 1000)} recorded`) : "",
          calm.transcribed ? t("transkribiert", "transcribed") : "",
          calm.summarized && !calm.note ? t("zusammengefasst", "summarised") : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : "";
  const interruptedText = calm.kind === "interrupted" ? t("Aufnahme vorzeitig beendet – fortsetzen?", "Recording stopped early – continue?") : "";
  const phaseText =
    recording?.phase === "paused"
      ? t("Pausiert", "Paused")
      : recording?.phase === "uploading" || recording?.phase === "stopping"
        ? t("Wird hochgeladen …", "Uploading …")
        : recorder?.tracks.length === 2
          ? t("Mikrofon und Systemton", "Microphone and system sound")
          : t("Mikrofon", "Microphone");
  const offlineText = recording?.offline ? ` · ${t("Keine Verbindung – Teile werden nachgereicht", "No connection – pieces will be sent later")}` : "";
  const worked = useRef(false);
  if (live || upload !== null || calm.kind === "busy") worked.current = true;
  useAnnounced(
    live
      ? `${recording.phase === "recording" ? `${t("Aufnahme läuft", "Recording||running")} · ` : ""}${phaseText}${offlineText}`
      : upload !== null
        ? t("Wird hochgeladen …", "Uploading …")
        : calm.kind === "busy"
          ? busyText
          : elsewhereText || (worked.current ? doneText || interruptedText : ""),
    root,
  );

  // ---- The settings menu (#229 A) ----
  const closeMenu = (reason?: BlockMenuClose) => {
    setMenu(null);
    if (reason !== "away") gear.current?.focus({ preventScroll: true });
  };
  const presetLabel = (p: MeetingPreset) => t(MEETING_PRESET_LABELS[p][0], MEETING_PRESET_LABELS[p][1]);
  const views: Record<string, BlockMenuView> = {
    main: {
      title: t("Besprechung", "Meeting"),
      items: tidy([
        canEdit && transcription && recorded && !live && !busy && { icon: <span className="meeting-menu-dot" aria-hidden />, label: t("Weiter aufnehmen", "Continue recording"), run: () => void begin() },
        canEdit && recorded && !transcriptEmpty && { icon: <ArrowClockwise />, label: t("Zusammenfassung neu erstellen", "Re-generate summary"), run: () => void regenerate(), disabled: busy || live },
        resultsOn && (!summaryEmpty || !transcriptEmpty) && { icon: <ListChecks />, label: t("Ergebnisse …", "Results …"), run: openResults, disabled: busy || live },
        canEdit && transcription && canRetranscribe(status) && { icon: <ArrowsClockwise />, label: t("Erneut transkribieren", "Transcribe again"), run: () => void retranscribe(), disabled: busy || live },
        "separator",
        canEdit && { icon: <Globe />, label: t("Sprache", "Language"), value: language ? MEETING_LANGUAGE_NAMES[language] : t("Automatisch", "Automatic"), view: "language" },
        canEdit && { icon: <NotePencil />, label: t("Anweisungen", "Instructions"), value: presetLabel(instructions), view: "instructions" },
        canEdit && { icon: <ShieldCheck />, label: t("Einwilligung", "Consent"), value: settings?.consentRequired ? t("Erforderlich", "Required||consent") : t("Optional", "Optional||consent"), view: "consent" },
        canEdit && transcription && { icon: <UploadSimple />, label: t("Aufnahme hochladen …", "Upload recording …"), view: "upload", disabled: busy || live || upload !== null },
        // Microphone and call as one track (per person and device).
        canEdit &&
          transcription &&
          (system.supported || browserAll) && {
            icon: <Waveform />,
            label: t("Eine gemeinsame Tonspur", "One combined track"),
            checked: mix,
            stay: true,
            disabled: live,
            run: () => {
              writePref(PREF_MIX, !mix);
              setMix(!mix);
            },
          },
        "separator",
        !!context.copyLink && {
          icon: <LinkIcon />,
          label: t("Link zur Besprechung kopieren", "Copy link to meeting"),
          run: () => {
            const pos = position();
            if (pos !== undefined) context.copyLink?.(pos);
          },
        },
        "separator",
        canEdit && !!status?.audio.length && { icon: <Trash />, label: t("Audio jetzt löschen …", "Delete audio now …"), danger: true, run: () => void deleteAudio() },
        canEdit && !transcriptEmpty && { icon: <Trash />, label: t("Transkript löschen …", "Delete transcript …"), danger: true, run: deleteTranscript, disabled: busy || live },
      ]),
    },
    language: {
      title: t("Sprache", "Language"),
      items: [
        { icon: <Globe />, label: t("Automatisch (Sprache der Oberfläche)", "Automatic (interface language)"), checked: !language, run: () => updateAttributes({ language: "" }) },
        ...offeredLanguages.map((l) => ({ icon: <span className="meeting-menu-code">{l.toUpperCase()}</span>, label: MEETING_LANGUAGE_NAMES[l], checked: language === l, run: () => updateAttributes({ language: l }) })),
      ],
      note: t("Für Transkription und Zusammenfassung.", "For the transcription and the summary."),
    },
    instructions: {
      title: t("Anweisungen", "Instructions"),
      items: [
        ...MEETING_PRESETS.filter((p) => p !== "custom").map((p) => ({ icon: <NotePencil />, label: presetLabel(p), checked: instructions === p, run: () => updateAttributes({ instructions: p }) })),
        "separator" as const,
        { icon: <NotePencil />, label: t("Eigene Anweisung …", "Custom …"), checked: instructions === "custom", view: "custom" },
      ],
      note: recorded ? t("Gilt für die nächste Zusammenfassung – „Zusammenfassung neu erstellen“ wendet sie an.", "Applies to the next summary – “Re-generate summary” uses it.") : undefined,
    },
    custom: {
      title: t("Eigene Anweisung", "Custom instructions"),
      items: tidy([canEdit && recorded && !transcriptEmpty && { icon: <ArrowClockwise />, label: t("Zusammenfassung damit neu erstellen", "Re-generate the summary with it"), run: () => void regenerate("custom"), disabled: busy || live }]),
      content: (
        <textarea
          className="meeting-menu-field"
          autoFocus
          value={String(node.attrs.prompt || "")}
          maxLength={4000}
          rows={4}
          aria-label={t("Eigene Anweisung", "Custom instructions")}
          placeholder={t("z. B. „Fasse Entscheidungen und Risiken für das Projektteam zusammen.“", "e.g. “Summarise decisions and risks for the project team.”")}
          onChange={(e) => updateAttributes({ instructions: "custom", prompt: e.target.value })}
        />
      ),
    },
    consent: {
      title: t("Einwilligung", "Consent"),
      items: [
        {
          icon: <ShieldCheck />,
          label: t("Vor der Aufnahme bestätigen", "Confirm before recording"),
          checked: !!settings?.consentRequired,
          stay: true,
          disabled: !mayChangeWorkspace || !settings,
          run: () => void saveSettings({ consentRequired: !settings?.consentRequired }),
        },
        { icon: <SpeakerHigh />, label: t("Einwilligungshinweis abspielen", "Play consent notice"), stay: true, run: playConsent },
      ],
      content: mayChangeWorkspace ? (
        <ConsentText
          value={settings?.consentText || ""}
          placeholder={settings?.defaultConsentText || ""}
          label={t("Hinweistext", "Notice text")}
          onSave={(text) => void saveSettings({ consentText: text })}
        />
      ) : (
        <p className="meeting-menu-text">{consentText}</p>
      ),
      note: t("Gilt für alle Besprechungen dieses Arbeitsbereichs.", "Applies to every meeting in this workspace."),
    },
    upload: {
      title: t("Aufnahme hochladen", "Upload recording"),
      items: [{ icon: <UploadSimple />, label: t("Dateien auswählen …", "Choose files …"), run: () => files.current?.click() }],
      note: t(
        "M4A, MP3, WAV, AAC oder WebM – eine Datei mit allen, oder zwei Dateien (zuerst das Mikrofon, dann der Ton der Besprechung).",
        "M4A, MP3, WAV, AAC or WebM – one file with everyone, or two files (the microphone first, then the meeting's sound).",
      ),
    },
  };

  // ---- Transcript: find and replace ----
  const glossary = glossaryOf(settings);
  const matchCount = useMemo(() => (findOpen && find.trim() ? transcriptMatches(node, 0, find).length : 0), [findOpen, find, node]);
  const replaceAll = async () => {
    const pos = position();
    if (pos === undefined || !find.trim()) return;
    const result = replaceInTranscript(editor.state, pos, find, replace);
    if (!result) return;
    editor.view.dispatch(result.tr);
    if (toGlossary && replace.trim() && settings) await saveSettings({ glossary: withGlossaryEntry(settings, replace) });
  };

  const trackLabel = (track: MeetingTrack) => (track === "others" ? t("Systemton", "System sound") : track === "mixed" ? t("Alle", "Everyone") : t("Mikrofon", "Microphone"));
  const quiet = silent || silentSourceOf(recording);

  return (
    <NodeViewWrapper
      className={`meeting-block${expanded ? " meeting-expanded" : ""}${showHidden ? " meeting-show-hidden" : ""}${unlocked ? " meeting-transcript-open" : ""}`}
      data-tab={tab}
      data-layer={expanded ? "" : undefined}
      ref={root}
      data-drag-handle=""
    >
      {expanded && (
        <div ref={backBar} className="meeting-back-bar" contentEditable={false}>
          <Button variant="ghost" icon={<ArrowLeft aria-hidden />} onClick={collapse}>
            {t("Zurück", "Back")}
          </Button>
        </div>
      )}
      <div className="meeting-head" contentEditable={false}>
        <div className="meeting-head-row">
          <button
            ref={calendar}
            type="button"
            className="meeting-event"
            onClick={() => setPicker(picker === "events" ? "" : "events")}
            disabled={!canEdit}
            title={t("Termin aus dem Kalender wählen", "Choose an event from the calendar")}
            aria-label={t("Termin aus dem Kalender wählen", "Choose an event from the calendar")}
            aria-haspopup="dialog"
            aria-expanded={picker === "events"}
          >
            <CalendarBlank size={16} />
            <CaretDown size={11} />
          </button>
          <input
            className="meeting-title-input"
            value={String(node.attrs.title || "")}
            placeholder={t("Neue Besprechung", "New meeting")}
            aria-label={t("Titel der Besprechung", "Meeting title")}
            readOnly={!canEdit}
            onChange={(e) => updateAttributes({ title: e.target.value.slice(0, 300) })}
          />
          <div className="meeting-head-actions">
            {!expanded && (
              <button ref={sizeButton} type="button" className="icon-button" onClick={() => setExpanded(true)} aria-label={t("Als ganze Seite", "Expand to full page")}>
                <ArrowsOut size={16} />
              </button>
            )}
            {(canEdit || context.copyLink) && (
              <button
                ref={gear}
                type="button"
                className={`icon-button${menu ? " active" : ""}`}
                onClick={(e) => setMenu(menu ? null : e.currentTarget.getBoundingClientRect())}
                aria-label={t("Einstellungen der Besprechung", "Meeting settings")}
                aria-haspopup="menu"
                aria-expanded={!!menu}
              >
                <Gear size={16} />
              </button>
            )}
          </div>
        </div>
        <div className="meeting-meta">
          <label className="meeting-chip meeting-date mention" title={t("Datum", "Date")}>
            @{dateLabel}
            {canEdit && <input type="date" value={date} onChange={(e) => updateAttributes({ date: e.target.value })} aria-label={t("Datum", "Date")} />}
          </label>
          {attendees.map((a, i) => (
            <span key={`${a.id || a.name}-${i}`} className={a.id ? "meeting-chip mention meeting-person" : "meeting-chip meeting-person meeting-guest"}>
              {a.id ? "@" : ""}
              {a.name}
              {canEdit && (
                <button type="button" aria-label={t(`${a.name} entfernen`, `Remove ${a.name}`)} onClick={() => removeAttendee(i)}>
                  <X size={10} />
                </button>
              )}
            </span>
          ))}
          {canEdit && (
            <button
              ref={plus}
              type="button"
              className="meeting-chip meeting-add-person"
              onClick={() => setPicker(picker === "attendees" ? "" : "attendees")}
              aria-label={t("Teilnehmende hinzufügen", "Add attendees")}
              aria-haspopup="dialog"
              aria-expanded={picker === "attendees"}
            >
              <Plus size={12} />
            </button>
          )}
        </div>
        <div className="meeting-record">
          {live && recording ? (
            <>
              <span className={`meeting-dot${recording.phase === "recording" ? " on" : ""}`} aria-hidden />
              <span className="meeting-timer" role="timer">{formatTimestamp(recording.elapsedMs / 1000)}</span>
              <span className="muted meeting-record-state">
                {phaseText}
                {recording.phase === "uploading" && recording.pending > 1 && ` · ${t(`noch ${recording.pending} Teile`, `${recording.pending} pieces left`)}`}
                {offlineText}
                {recording.limitMs && recording.limitMs < 2 * 60 * 60_000
                  ? ` · ${t(`höchstens ${Math.floor(recording.limitMs / 60_000)} Min.`, `at most ${Math.floor(recording.limitMs / 60_000)} min`)}`
                  : ""}
              </span>
              {recorder && <MeetingLevels recorder={recorder} shown={recording.phase === "recording"} quiet={quiet} name={trackLabel} />}
              <span className="meeting-record-actions">
                {recording.phase === "recording" && (
                  <button type="button" className="button" onClick={() => recorder?.pause()}>
                    <Pause size={14} /> {t("Pause", "Pause")}
                  </button>
                )}
                {recording.phase === "paused" && (
                  <button type="button" className="button" onClick={() => recorder?.resume()}>
                    <Play size={14} /> {t("Fortsetzen", "Resume")}
                  </button>
                )}
                {(recording.phase === "recording" || recording.phase === "paused") && (
                  <button type="button" className="button meeting-stop" onClick={() => void stop()}>
                    <Stop size={14} /> {t("Beenden", "Stop")}
                  </button>
                )}
              </span>
            </>
          ) : upload !== null ? (
            <span className="muted meeting-record-state">
              <UploadBar share={upload} label={t("Aufnahme hochladen", "Upload recording")} text={`${Math.round(upload * 100)} %`} />
              {t(`Wird hochgeladen … ${Math.round(upload * 100)} %`, `Uploading … ${Math.round(upload * 100)} %`)}
              {/* Everything is there: what follows is the transcription. */}
              <button type="button" className="text-button" disabled={upload >= 1} onClick={() => uploading.current?.abort()}>
                {t("Abbrechen", "Cancel")}
              </button>
            </span>
          ) : calm.kind === "busy" ? (
            <span className="muted meeting-record-state">
              <span className="meeting-spinner" aria-hidden />
              {status?.status === "transcribing" ? transcribingText(status.progress, t) : busyText}
            </span>
          ) : calm.kind === "failed" ? (
            <span className="meeting-status meeting-status-failed" role="alert">
              <Warning size={15} aria-hidden />
              <span>{serverMessage(calm.error) || t("Die Verarbeitung ist fehlgeschlagen.", "Processing failed.")}</span>
              {canEdit && (
                <button type="button" className="button primary" onClick={() => void retry()}>
                  <ArrowClockwise size={14} /> {t("Erneut verarbeiten", "Process again")}
                </button>
              )}
            </span>
          ) : calm.kind === "elsewhere" ? (
            <span className="muted meeting-record-state">
              <span className="meeting-dot on" aria-hidden />
              {elsewhereText}
            </span>
          ) : calm.kind === "interrupted" ? (
            <span className="meeting-status">
              <span className="muted">{interruptedText}</span>
              {canEdit && transcription && (
                <button type="button" className="button" onClick={() => void begin()}>
                  <Microphone size={14} /> {t("Fortsetzen", "Continue")}
                </button>
              )}
            </span>
          ) : calm.kind === "done" ? (
            <span className="muted meeting-status meeting-status-done">{doneText}</span>
          ) : canEdit && transcription ? (
            <>
              <button type="button" className="button primary meeting-start" onClick={() => void begin(false)} disabled={quotaUsedUp}>
                <Microphone size={14} /> {t("Aufnahme starten", "Start recording")}
              </button>
              {quotaText && (
                <span className={`meeting-capture-hint meeting-quota${quotaUsedUp ? " warn" : " muted"}`}>
                  {quotaUsedUp ? t("Deine Transkriptionsminuten für diesen Monat sind aufgebraucht.", "Your transcription minutes for this month are used up.") : quotaText}
                </span>
              )}
              {browserAll ? (
                <>
                  <button type="button" className="button meeting-start-all" onClick={() => void begin(true)} title={t("Chrome oder Edge fragen nach einem Tab oder dem Bildschirm – dort „Tab-Audio teilen“ ankreuzen.", "Chrome or Edge ask for a tab or the screen – tick “Share tab audio” there.")}>
                    <UsersThree size={14} /> {t("Alle Teilnehmenden aufnehmen", "Record all participants")}
                  </button>
                  {/* "Start recording" hears only this microphone: the others
                      in the call are missing unless the tab's sound is shared (#199). */}
                  <span className="muted meeting-capture-hint meeting-mic-only-hint">
                    {t("Nur dein Mikrofon – wähle „Alle Teilnehmenden aufnehmen“, um die anderen mit aufzunehmen.", "Only your microphone – choose “Record all participants” to include the others.")}
                  </span>
                </>
              ) : system.reason === "browser" ? (
                <span className="muted meeting-capture-hint">{t(BROWSER_CAPTURE_HINT[0], BROWSER_CAPTURE_HINT[1])}</span>
              ) : null}
            </>
          ) : canEdit ? (
            <span className="muted">{t("Transkription ist auf diesem Server nicht eingerichtet.", "Transcription is not set up on this server.")}</span>
          ) : null}
        </div>
        {detail && calm.kind === "failed" && <p className="meeting-error-detail">{t(`Details für Admins: ${detail}`, `Details for admins: ${detail}`)}</p>}
        {calm.kind === "done" && calm.note && !live && <p className="meeting-notice">{serverMessage(calm.note)}</p>}
        {quiet && live && (
          <p className="meeting-notice meeting-warning" role="alert">
            <Warning size={15} aria-hidden />
            {quiet === "others"
              ? t("Vom Systemton kommt seit über 30 Sekunden nichts an – Freigabe des Tons oder die Lautsprecher prüfen.", "No system sound for more than 30 seconds – check the sound sharing or the speakers.")
              : t("Das Mikrofon ist seit über 30 Sekunden still – ist es stummgeschaltet oder ein anderes gewählt?", "The microphone has been silent for more than 30 seconds – is it muted or is another one selected?")}
          </p>
        )}
        {notice && <p className="meeting-notice">{notice}</p>}
        <div className="meeting-tabs">
          <div className="meeting-tablist" role="tablist" aria-label={t("Besprechung", "Meeting")} onKeyDown={choiceKeys}>
            {(
              [
                ["summary", t("Zusammenfassung", "Summary")],
                ["agenda", t("Notizen", "Notes")],
                ["transcript", t("Transkript", "Transcript")],
              ] as [Tab, string][]
            ).map(([id, label], i, all) => (
              <button key={id} type="button" role="tab" id={`${tabsId}-${id}`} aria-selected={tab === id} aria-controls={`${tabsId}-panel`} tabIndex={tabStop(i, all.findIndex(([x]) => x === tab))} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
                {label}
              </button>
            ))}
          </div>
          {!transcriptEmpty && (
            <button
              type="button"
              className={`meeting-ask-toggle${askOpen ? " active" : ""}`}
              aria-label={t("Frag diese Besprechung", "Ask this meeting")}
              title={t("Frag diese Besprechung", "Ask this meeting")}
              aria-expanded={askOpen}
              onClick={() => setAskOpen(!askOpen)}
            >
              <ChatCircleText size={14} /> <span>{t("Frag diese Besprechung", "Ask this meeting")}</span>
            </button>
          )}
        </div>
        {askOpen && (
          <div className="meeting-panel meeting-ask">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void ask();
              }}
            >
              <input value={question} aria-label={t("Frage zur Besprechung", "Question about the meeting")} onChange={(e) => setQuestion(e.target.value)} placeholder={t("z. B. „Was wurde zum Budget entschieden?“", "e.g. “What was decided about the budget?”")} />
              <button className="button primary" disabled={asking || !question.trim()}>
                {t("Fragen", "Ask")}
              </button>
            </form>
            <div aria-live="polite" aria-busy={asking}>
              {asking && !answer?.text && <p className="ai-ask-thinking">{t("Liest das Transkript …", "Reading the transcript …")}</p>}
              {answer && (
                // The answer is Markdown like the other AI answers: bold, lists and
                // paragraphs render, its [S1] citations stay the transcript chips.
                <div className="meeting-answer">
                  <AiMarkdown text={answer.text} renderText={(text, key) => <Fragment key={key}>{answerParts(text, answer.sids)}</Fragment>} />
                </div>
              )}
            </div>
          </div>
        )}
        {tab === "summary" && summaryEmpty && (
          <p className="muted meeting-empty">
            {recorded ? t("Noch keine Zusammenfassung.", "No summary yet.") : t("Die Zusammenfassung erscheint nach der Aufnahme: zuerst die Aufgaben, dann die Themen und offenen Punkte.", "The summary appears after the recording: action items first, then topics and open points.")}
          </p>
        )}
        {tab === "summary" && resultsOn && !summaryEmpty && !busy && (!!status?.pendingAssignees?.length || !!status?.resultsReady) && (
          <div className="meeting-notice meeting-assignees" role="status">
            <span>
              {status?.pendingAssignees?.length
                ? t(
                    `Die KI-Zusammenfassung hat Aufgaben an ${names(status.pendingAssignees)} vergeben. Prüfe die Ergebnisse – benachrichtigt wird erst, wenn du sie annimmst.`,
                    `The AI summary gave tasks to ${names(status.pendingAssignees)}. Review the results – nobody is notified until you accept them.`,
                  )
                : t("Ergebnisse dieser Besprechung warten auf deine Prüfung.", "Results of this meeting wait for your review.")}
            </span>
            <span className="meeting-assignees-actions">
              <button type="button" className="button" onClick={openResults}>
                <ListChecks size={14} aria-hidden /> {t("Ergebnisse prüfen", "Review results")}
              </button>
              {!!status?.pendingAssignees?.length && (
                <button type="button" className="meeting-bar-button" disabled={telling} onClick={() => void confirmAssignees(false)}>
                  {t("Nicht benachrichtigen", "Don’t notify")}
                </button>
              )}
            </span>
          </div>
        )}
        {tab === "summary" && canEdit && !resultsOn && !summaryEmpty && !busy && !!status?.pendingAssignees?.length && (
          <div className="meeting-notice meeting-assignees" role="status">
            <span>
              {t(
                `Die KI-Zusammenfassung hat Aufgaben an ${names(status.pendingAssignees)} vergeben. Benachrichtigt wird erst, wenn du es bestätigst.`,
                `The AI summary gave tasks to ${names(status.pendingAssignees)}. Nobody is notified until you confirm.`,
              )}
            </span>
            <span className="meeting-assignees-actions">
              <button type="button" className="button" disabled={telling} onClick={() => void confirmAssignees(true)}>
                <BellRinging size={14} aria-hidden /> {t("Zuständige benachrichtigen", "Notify assignees")}
              </button>
              <button type="button" className="meeting-bar-button" disabled={telling} onClick={() => void confirmAssignees(false)}>
                {t("Nicht benachrichtigen", "Don’t notify")}
              </button>
            </span>
          </div>
        )}
        {tab === "transcript" && transcriptEmpty && <p className="muted meeting-empty">{t("Noch kein Transkript.", "No transcript yet.")}</p>}
        {tab === "transcript" && !transcriptEmpty && (canEdit || counts.hidden > 0) && (
          <div className="meeting-transcript-bar">
            {canEdit && (
              <button type="button" className={`meeting-bar-button${unlocked ? " active" : ""}`} aria-pressed={unlocked} onClick={() => setTranscriptUnlocked(meetingId, !unlocked)}>
                {unlocked ? <LockSimpleOpen size={14} aria-hidden /> : <LockSimple size={14} aria-hidden />}
                {t("Transkript bearbeiten", "Edit transcript")}
              </button>
            )}
            {canEdit && unlocked && (
              <button type="button" className={`meeting-bar-button${findOpen ? " active" : ""}`} aria-expanded={findOpen} onClick={() => setFindOpen(!findOpen)}>
                <MagnifyingGlass size={14} aria-hidden />
                {t("Suchen und ersetzen", "Find and replace")}
              </button>
            )}
            {counts.hidden > 0 && (
              <button type="button" className="meeting-bar-button meeting-hidden-toggle" onClick={() => setShowHidden(!showHidden)}>
                {showHidden ? <EyeSlash size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
                {showHidden
                  ? t("Ausgeblendete Zeilen verbergen", "Hide hidden lines")
                  : counts.hidden === 1
                    ? t("1 ausgeblendete Zeile anzeigen", "Show 1 hidden line")
                    : t(`${counts.hidden} ausgeblendete Zeilen anzeigen`, `Show ${counts.hidden} hidden lines`)}
              </button>
            )}
          </div>
        )}
        {tab === "transcript" && canEdit && unlocked && findOpen && (
          <form
            className="meeting-find"
            onSubmit={(e) => {
              e.preventDefault();
              void replaceAll();
            }}
          >
            <input value={find} onChange={(e) => setFind(e.target.value)} placeholder={t("Suchen", "Find")} aria-label={t("Suchen", "Find")} autoFocus />
            <input value={replace} onChange={(e) => setReplace(e.target.value)} placeholder={t("Ersetzen durch", "Replace with")} aria-label={t("Ersetzen durch", "Replace with")} />
            <span className="muted meeting-find-count">{find.trim() ? (matchCount === 1 ? t("1 Treffer", "1 match") : t(`${matchCount} Treffer`, `${matchCount} matches`)) : ""}</span>
            {glossary && mayChangeWorkspace && (
              <label className="meeting-find-glossary">
                <input type="checkbox" checked={toGlossary} onChange={(e) => setToGlossary(e.target.checked)} />
                {t("Ins Glossar aufnehmen", "Add to the glossary")}
              </label>
            )}
            <button className="button" disabled={!matchCount}>
              {t("Alle ersetzen", "Replace all")}
            </button>
          </form>
        )}
        {tab === "agenda" && (
          <p className="muted meeting-agenda-hint">
            {notesEmpty
              ? t("Eigene Notizen – vor, während und nach der Besprechung. Die Zusammenfassung bezieht sie ein.", "Your own notes – before, during and after the meeting. The summary takes them into account.")
              : t("Die Zusammenfassung bezieht diese Notizen ein.", "The summary takes these notes into account.")}
          </p>
        )}
      </div>
      {focus && <style>{`.meeting-block [data-segment="${CSS.escape(focus)}"]{background:color-mix(in srgb,var(--blue) 14%,var(--bg))}`}</style>}
      {/* The three parts of the meeting live in here; the tab shows one (its attribute on the block). */}
      <NodeViewContent className="meeting-content" role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-${tab}`} />
      {hover && (
        <div className="meeting-cite-popover" contentEditable={false} style={{ left: hover.x, top: hover.y }} role="tooltip">
          <span className="meeting-cite-popover-head">
            {hover.label}
          </span>
          {hover.text}
        </div>
      )}
      {/* The first kept recording; a time chip of a later one puts that in. */}
      <audio ref={audio} className="meeting-audio" controls hidden={!status?.audio.length} src={status?.audio[0]?.url} preload="metadata" />
      <input
        ref={files}
        type="file"
        hidden
        multiple
        accept="audio/*,.m4a,.mp3,.wav,.aac,.webm,.ogg"
        onChange={(e) => {
          const picked = [...(e.target.files || [])].slice(0, 2);
          e.target.value = "";
          void uploadFiles(picked);
        }}
      />
      {menu &&
        createPortal(
          <BlockMenu anchor={menu} owner={gear.current} placement="below" views={views} label={t("Einstellungen der Besprechung", "Meeting settings")} className="meeting-menu" onClose={closeMenu} />,
          // In a record's dialog the menu stays in the dialog (#232).
          layerHost(gear.current),
        )}
      {picker === "attendees" && (
        <AnchoredPopover anchor={plus.current} label={t("Teilnehmende hinzufügen", "Add attendees")} className="meeting-picker" onClose={() => setPicker("")}>
          <AttendeePicker members={context.members} taken={attendees} onPick={addAttendee} />
        </AnchoredPopover>
      )}
      {picker === "events" && (
        <AnchoredPopover anchor={calendar.current} label={t("Termin wählen", "Choose an event")} className="meeting-picker meeting-event-picker" onClose={() => setPicker("")}>
          <EventPicker workspaceId={context.workspaceId} date={date || todayIso()} dateLabel={dateLabel} onPick={chooseEvent} />
        </AnchoredPopover>
      )}
      <Modal sheet
        open={corrected > 0}
        onClose={() => setCorrected(0)}
        title={t("Erneut transkribieren", "Transcribe again")}
        className="meeting-retranscribe"
        footer={
          <>
            <button type="button" className="button danger" onClick={() => void retranscribe(true)}>
              {t("Ersetzen", "Replace")}
            </button>
            <button type="button" className="button primary" onClick={() => void retranscribe(false)} autoFocus>
              {corrected === 1 ? t("Korrigierte Stelle behalten", "Keep the corrected passage") : t(`${corrected} korrigierte Stellen behalten`, `Keep ${corrected} corrected passages`)}
            </button>
          </>
        }
      >
        <p>
          {corrected === 1
            ? t(
                "1 Stelle im Transkript wurde von Hand korrigiert. Sie bleibt beim neuen Transkribieren erhalten – oder wird durch die neue Erkennung ersetzt.",
                "1 passage of the transcript was corrected by hand. It is kept when transcribing again – or replaced by the new recognition.",
              )
            : t(
                `${corrected} Stellen im Transkript wurden von Hand korrigiert. Sie bleiben beim neuen Transkribieren erhalten – oder werden durch die neue Erkennung ersetzt.`,
                `${corrected} passages of the transcript were corrected by hand. They are kept when transcribing again – or replaced by the new recognition.`,
              )}
        </p>
      </Modal>
      <Modal sheet
        open={consentOpen}
        onClose={() => setConsentOpen(false)}
        title={t("Einwilligung", "Consent")}
        className="meeting-consent"
        footer={
          <>
            <button type="button" className="button" onClick={playConsent}>
              <SpeakerHigh size={14} /> {t("Einwilligungshinweis abspielen", "Play consent notice")}
            </button>
            <button type="button" className="button primary" disabled={!consent} onClick={() => void (waiting.length ? uploadFiles(waiting) : begin())}>
              {waiting.length ? <UploadSimple size={14} /> : <Microphone size={14} />} {waiting.length ? t("Hochladen", "Upload") : t("Aufnahme starten", "Start recording")}
            </button>
          </>
        }
      >
        <p>{consentText}</p>
        <label className="meeting-consent-check">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          {t("Alle, die transkribiert werden, haben zugestimmt", "Everyone being transcribed has agreed")}
        </label>
      </Modal>
      {resultsRequest && (
        <AiResultsPanel
          workspaceId={context.workspaceId}
          request={resultsRequest}
          onClose={() => {
            setResultsRequest(null);
            void load();
          }}
        />
      )}
    </NodeViewWrapper>
  );
}

// The workspace's consent notice, saved when the field is left.
function ConsentText({ value, placeholder, label, onSave }: { value: string; placeholder: string; label: string; onSave: (text: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <textarea
      className="meeting-menu-field"
      value={text}
      rows={4}
      maxLength={2000}
      aria-label={label}
      placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== value && onSave(text)}
    />
  );
}

// #229 C: a combobox – search on top, members with their picture, the
// typed text as a guest in the last row. Arrow keys move, Enter adds; the
// picker stays open for the next person.
function AttendeePicker({ members, taken, onPick }: { members: User[]; taken: Attendee[]; onPick: (a: Attendee) => void }) {
  const t = useT();
  const id = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const found = matchMembers(members, query, taken);
  const guest = guestName(query, members);
  const options: { key: string; attendee: Attendee; label: ReactNode }[] = [
    ...found.map((m) => ({
      key: m.id,
      attendee: { id: m.id, name: m.name },
      label: (
        <>
          <Avatar name={m.name} userId={m.id} small />
          <span className="meeting-option-text">
            <span>{m.name}</span>
            {m.email && <span className="muted meeting-option-sub">{m.email}</span>}
          </span>
        </>
      ),
    })),
    ...(guest
      ? [
          {
            key: "guest",
            attendee: { name: guest },
            label: (
              <>
                <span className="meeting-option-icon" aria-hidden>
                  <UserPlus size={15} />
                </span>
                <span className="meeting-option-text">{t(`Gast „${guest}“ hinzufügen`, `Add guest “${guest}”`)}</span>
              </>
            ),
          },
        ]
      : []),
  ];
  const current = Math.min(active, options.length - 1);
  const pick = (index: number) => {
    const option = options[index];
    if (!option) return;
    onPick(option.attendee);
    setQuery("");
    setActive(0);
  };
  return (
    <div className="meeting-combobox">
      <input
        className="meeting-picker-search"
        role="combobox"
        aria-expanded
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={current >= 0 ? `${id}-${current}` : undefined}
        aria-label={t("Person suchen oder Gast eingeben", "Search for a person or type a guest")}
        placeholder={t("Person suchen oder Gast eingeben …", "Search for a person or type a guest …")}
        value={query}
        autoFocus
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((current + 1) % Math.max(1, options.length));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((current - 1 + options.length) % Math.max(1, options.length));
          } else if (e.key === "Enter") {
            e.preventDefault();
            pick(current);
          }
        }}
      />
      <div className="meeting-options" role="listbox" id={`${id}-list`} aria-label={t("Personen", "People")}>
        {options.map((option, index) => (
          <div
            key={option.key}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === current}
            className={`meeting-option${index === current ? " active" : ""}${option.key === "guest" ? " meeting-option-guest" : ""}`}
            onMouseDown={(e) => e.preventDefault()}
            onMouseMove={() => index !== current && setActive(index)}
            onClick={() => pick(index)}
          >
            {option.label}
          </div>
        ))}
        {!options.length && <p className="muted meeting-picker-empty">{t("Alle Mitglieder sind schon dabei – tippe einen Namen für einen Gast.", "Every member is already in – type a name for a guest.")}</p>}
      </div>
    </div>
  );
}

// #229 C: the day's appointments – of calendars only, grouped by calendar,
// the time on the left; dated records of other databases under a closed
// "Weitere Einträge dieses Tages".
export function EventPicker({ workspaceId, date, dateLabel, onPick }: { workspaceId: string; date: string; dateLabel: string; onPick: (event: DayEvent) => void }) {
  const t = useT();
  const locale = useLocale();
  const [others, setOthers] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const url = `/api/meetings/events?workspaceId=${workspaceId}&date=${date}&zone=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`;
  const { data: events, error, reload } = useLoad(async () => (await getJson<{ events: DayEvent[] }>(url)).events, { key: url });
  useEffect(() => {
    if (events) list.current?.querySelector<HTMLElement>("[role=option], .meeting-more")?.focus({ preventScroll: true });
  }, [events]);
  if (!events)
    return (
      <LoadState size="sm" error={error} onRetry={reload}>
        <p className="muted meeting-picker-empty">{t("Wird geladen …", "Loading …")}</p>
      </LoadState>
    );
  const { calendars, others: rest } = groupEvents(events);
  const time = (e: DayEvent) => (e.timed ? new Date(e.start).toLocaleTimeString(localeTag(locale), clockOptions({ hour: "2-digit", minute: "2-digit" })) : t("Ganztägig", "All day"));
  const row = (e: DayEvent, i: number) => (
    <button key={`${e.start}-${e.title}-${i}`} type="button" role="option" aria-selected={false} className="meeting-option meeting-event-option" onClick={() => onPick(e)}>
      <span className="meeting-event-time">{time(e)}</span>
      <strong className="meeting-option-text">{e.title || t("Ohne Titel", "Untitled")}</strong>
    </button>
  );
  return (
    <div
      ref={list}
      className="meeting-events"
      onKeyDown={(e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        const all = [...(list.current?.querySelectorAll<HTMLElement>("[role=option], .meeting-more") || [])];
        const i = all.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        all[(i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
      }}
    >
      <p className="meeting-picker-head">{t(`Termine am ${dateLabel}`, `Events on ${dateLabel}`)}</p>
      {!calendars.length && <p className="muted meeting-picker-empty">{t("An diesem Tag gibt es keine Termine.", "There are no events on this day.")}</p>}
      {calendars.map((group) => (
        <div key={group.source} role="listbox" aria-label={group.source || t("Kalender", "Calendar")} className="meeting-event-group">
          {calendars.length > 1 || group.source ? <p className="meeting-group-label">{group.source || t("Kalender", "Calendar")}</p> : null}
          {group.events.map(row)}
        </div>
      ))}
      {rest.length > 0 && (
        <>
          <button type="button" className="meeting-more" aria-expanded={others} onClick={() => setOthers(!others)}>
            {others ? <CaretDown size={12} aria-hidden /> : <CaretRight size={12} aria-hidden />}
            {t(`Weitere Einträge dieses Tages (${rest.length})`, `Other entries of this day (${rest.length})`)}
          </button>
          {others && (
            <div role="listbox" aria-label={t("Weitere Einträge dieses Tages", "Other entries of this day")} className="meeting-event-group meeting-event-others">
              {rest.map((e, i) => (
                <button key={`${e.start}-${e.title}-${i}`} type="button" role="option" aria-selected={false} className="meeting-option meeting-event-option" onClick={() => onPick(e)}>
                  <span className="meeting-event-time">{time(e)}</span>
                  <span className="meeting-option-text">
                    <strong>{e.title || t("Ohne Titel", "Untitled")}</strong>
                    {e.source && <span className="muted meeting-option-sub">{e.source}</span>}
                  </span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export const meetingNode = (context: () => MeetingContext) =>
  Meeting.extend({
    addOptions() {
      return { context };
    },
    addNodeView() {
      return ReactNodeViewRenderer(MeetingView, {
        // The header's inputs and buttons handle their own events.
        stopEvent: ({ event }) => !!(event.target as HTMLElement)?.closest?.(".meeting-back-bar, .meeting-head, .meeting-cite-popover, .meeting-audio"),
      });
    },
    addProseMirrorPlugins() {
      return [transcriptEditPlugin()];
    },
  });

// The transcript part in the editor: not editable while locked (#199
// comment point 2) – reading, selecting and copying change nothing.
export const MeetingTranscriptView = MeetingTranscript.extend({
  addNodeView() {
    return ({ getPos, editor }) => {
      const dom = document.createElement("div");
      dom.setAttribute("data-meeting-part", "transcript");
      dom.className = "meeting-part meeting-transcript";
      const meetingId = () => {
        const pos = typeof getPos === "function" ? getPos() : undefined;
        if (pos === undefined || pos > editor.state.doc.content.size) return "";
        return String(editor.state.doc.resolve(pos).parent.attrs.meetingId || "");
      };
      const sync = () => {
        const open = transcriptUnlocked(meetingId());
        if (open) dom.removeAttribute("contenteditable");
        else dom.setAttribute("contenteditable", "false");
        dom.toggleAttribute("data-locked", !open);
      };
      sync();
      const off = onTranscriptLocks(sync);
      return {
        dom,
        contentDOM: dom,
        update: (next) => {
          if (next.type.name !== "meetingTranscript") return false;
          sync();
          return true;
        },
        ignoreMutation: (mutation) => mutation.type === "attributes" && mutation.target === dom,
        destroy: off,
      };
    };
  },
});

// A citation chip in the editor: the time of the passage it cites, read
// from the meeting's transcript (so chips stored with a number ①② show it
// too), named for screen readers ("Quelle 08:17: …"). Drawn again when the
// document changes; the transcript's index is shared by all chips of a
// meeting while the transcript stays the same. A button: Enter and Space
// open the passage, also with the chip selected in the text, where Tab does
// not lead to it.
const citedSegments = new WeakMap<PMNode, Map<string, CitedSegment>>();
export const MeetingCiteView = MeetingCite.extend({
  selectable: true,
  addKeyboardShortcuts() {
    const open = () => {
      const { selection } = this.editor.state;
      if (!(selection instanceof NodeSelection) || selection.node.type !== this.type) return false;
      const dom = this.editor.view.nodeDOM(selection.from);
      if (dom instanceof HTMLElement) dom.click();
      return true;
    };
    return { Enter: open, Space: open };
  },
  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement("sup");
      dom.className = "meeting-cite";
      dom.setAttribute("role", "button");
      dom.tabIndex = 0;
      dom.addEventListener("keydown", (event) => {
        if ((event.key !== "Enter" && event.key !== " ") || event.isComposing) return;
        event.preventDefault();
        dom.click();
      });
      let current = node;
      const segment = () => {
        try {
          const pos = typeof getPos === "function" ? getPos() : undefined;
          if (pos === undefined || pos > editor.state.doc.content.size) return null;
          const $pos = editor.state.doc.resolve(pos);
          for (let depth = $pos.depth; depth >= 0; depth--) {
            const meeting = $pos.node(depth);
            if (meeting.type.name !== "meeting") continue;
            const transcript = meeting.lastChild;
            if (!transcript || transcript.type.name !== "meetingTranscript") return null;
            let index = citedSegments.get(transcript);
            if (!index) citedSegments.set(transcript, (index = meetingSegmentIndex(transcript)));
            return index.get(String(current.attrs.sid || "")) || null;
          }
        } catch {}
        return null;
      };
      const draw = () => {
        const found = segment();
        const label = citeLabel(current.attrs, found);
        dom.setAttribute("data-meeting-cite", String(current.attrs.sid || ""));
        dom.setAttribute("data-n", String(current.attrs.n));
        if (current.attrs.start !== null && current.attrs.start !== undefined) dom.setAttribute("data-cite-start", String(current.attrs.start));
        else dom.removeAttribute("data-cite-start");
        if (dom.textContent !== label) dom.textContent = label;
        const aria = citeAria(label, found?.text, tr("Quelle", "Source"));
        if (dom.getAttribute("aria-label") !== aria) dom.setAttribute("aria-label", aria);
      };
      draw();
      editor.on("update", draw);
      return {
        dom,
        update: (next) => {
          if (next.type !== current.type) return false;
          current = next;
          draw();
          return true;
        },
        ignoreMutation: () => true,
        // The keys while the chip itself has the focus.
        stopEvent: (event) => event.type.startsWith("key") && event.target === dom,
        destroy: () => {
          editor.off("update", draw);
        },
      };
    };
  },
});
