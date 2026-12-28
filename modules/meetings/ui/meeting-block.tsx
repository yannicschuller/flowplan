"use client";
// The meeting block (#199, "/meet"): header (calendar event, title, date,
// attendees, full page, settings), recording (microphone and – in the
// desktop app – the call's sound), and the tabs Zusammenfassung · Notizen ·
// Transkript. Summary, notes and transcript are document content
// (modules/document-model/meeting-schema.ts); this view only shows one of them at a time,
// links the citation chips ("08:17", the time of their passage) to their
// transcript passage (hover shows it, a click opens the transcript there
// and plays the kept audio) and
// talks to /api/meetings (modules/meetings/meetings.ts, modules/meetings/meeting-recorder.ts).
//
// #229: settings, attendees and the calendar event open anchored menus
// that float above the content (modules/documents/ui/block-menu.tsx,
// modules/ui/ui/meeting-popover.tsx) – nothing pushes the block down. One
// prominent action per state: before = start, during = stop, after = none
// (a failure: process again); "continue recording" lives in the menu.
import { useMeetingSettings, useMeetingTextField } from "./meeting-settings-query";
import { displayWeekdayDate } from "@/modules/shared/display-date";
import { useCallback, useEffectEvent, useRef, useState, useSyncExternalStore, Fragment } from "react";
import { createPortal } from "react-dom";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import {
  ArrowClockwise,
  ArrowsClockwise,
  ArrowsIn,
  ArrowsOut,
  CalendarBlank,
  CaretDown,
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
  UsersThree,
  Warning,
  Waveform,
  X,
  BellRinging,
  ListChecks,
} from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { confirmAsk, confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { serverMessage } from "@/modules/i18n/server-message";
import { useEditorEditable } from "@/modules/editor-kit/ui/editor-editable";
import { Meeting, MeetingCite, MeetingTranscript } from "@/modules/document-model/meeting-schema";
import {
  BROWSER_CAPTURE_HINT,
  MEETING_COPY_CODE,
  MEETING_LANGUAGE_NAMES,
  MEETING_PRESETS,
  MEETING_TRACKS,
  MEETING_PRESET_LABELS,
  meetingAttendees,
  meetingEventKey,
  meetingProcessing,
  type MeetingAttendee,
  type MeetingLanguage,
  type MeetingPreset,
  type MeetingTrack,
} from "@/modules/meetings/meeting-core";
import { citeAria, citeLabel, meetingSegmentIndex, type CitedSegment } from "@/modules/shared/meeting-cites";
import { MEETING_LANGUAGES } from "@/modules/shared/meeting-languages";
import { localDate } from "@/modules/shared/journal-links";
import { MeetingRecorder, activeRecorder, systemAudioSupport, uploadMeetingFiles, type RecorderState } from "@/modules/meetings/meeting-recorder";
import { getJson, postJson } from "@/modules/meetings/meeting-fetch";
import {
  calmState,
  canRetranscribe,
  errorDetail,
  glossaryOf,
  normalizeLevels,
  withGlossaryEntry,
  type Levels,
} from "@/modules/meetings/meeting-ui";
import {
  clearTranscript,
  onTranscriptLocks,
  replaceInTranscript,
  segmentCounts,
  setTranscriptUnlocked,
  transcriptEditPlugin,
  transcriptMatches,
  transcriptUnlocked,
} from "@/modules/meetings/meeting-transcript-edit";
import { TRANSCRIBE_MAX_SECONDS } from "@/modules/shared/transcription";
import { minutesLeftText, minutesUsedUp } from "@/modules/transcription/transcription-quota-text";
import { formatTimestamp } from "@/modules/shared/format-timestamp";
import { tr } from "@/modules/i18n/locale-tag";
import { localeTag, textLocale } from "@/modules/i18n/i18n";
import type { Node as PMNode } from "@tiptap/pm/model";
import { streamAiFrom } from "@/modules/ai/client";
import { BlockMenu, type BlockMenuClose, type BlockMenuItem, type BlockMenuView } from "@/modules/documents/ui/block-menu";
import { AnchoredPopover } from "@/modules/ui/ui/meeting-popover";
import { layerHost } from "@/modules/ui/ui/layer-host";
import { Modal, reportError } from "@/modules/ui/ui/ui";
import { z } from "zod";
import { isOneOf } from "@/modules/shared/is-one-of";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useSubscription } from "@/modules/ui/ui/effects";
import { AiMarkdown } from "@/modules/ai/ui/ai-markdown";
import { cn } from "@/modules/ui/cn";
import { CAPTURE_HINT } from "@/modules/meetings/ui/meeting-parts";
import type { MemberProfile } from "@/modules/shared/types";
import { AttendeePicker, EventPicker, type DayEvent } from "@/modules/meetings/ui/meeting-pickers";
import type { MeetingStatusAnswer } from "@/modules/meetings/meetings";
import { AiResultsPanel, type AiResultsRequest } from "@/modules/ai/ui/ai-results";
import { useAiAvailability } from "@/modules/ui/ui/ai-context";

export type MeetingContext = {
  userId: string;
  pageId: string;
  rowId?: string;
  workspaceId: string;
  members: (MemberProfile & { role?: string })[];
  editable: boolean;
  onError: (message: string) => void;
  // "Link zur Besprechung kopieren": the block's link (modules/screens/ui/editor.tsx).
  copyLink?: (pos: number) => void;
};
type Status = MeetingStatusAnswer;
type Attendee = MeetingAttendee;
type Tab = "summary" | "agenda" | "transcript";

const validMeetingId = (id: string) => /^[0-9a-f-]{36}$/i.test(id);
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
  const locale = useLocale();
  const context: MeetingContext = extension.options.context();
  const hostEditable = useEditorEditable(editor);
  const canEdit = hostEditable && context.editable;
  const meetingId = String(node.attrs.meetingId || "");
  const attendees = meetingAttendees(node.attrs.attendees);
  const [tab, setTab] = useState<Tab>("summary");
  const [expanded, setExpanded] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const preferences = useMeetingSettings(context.workspaceId, context.onError);
  const settings = preferences.read.data ?? null;
  const consentRequired = !!preferences.settings?.consentRequired;
  const saveSettings = preferences.save;
  const [menu, setMenu] = useState<DOMRect | null>(null);
  const [picker, setPicker] = useState<"" | "attendees" | "events">("");
  const [consentOpen, setConsentOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [consent, setConsent] = useState(false);
  const [recorder, setRecorder] = useState<MeetingRecorder | null>(null);
  const [recording, setRecording] = useState<RecorderState | null>(null);
  const [levels, setLevels] = useState<Levels>({});
  const [silent, setSilent] = useState<MeetingTrack | null>(null);
  const [notice, setNotice] = useState("");
  const [upload, setUpload] = useState<number | null>(null);
  const [events, setEvents] = useState<DayEvent[] | null>(null);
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
  const audio = useRef<HTMLAudioElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const [gear, setGear] = useState<HTMLButtonElement | null>(null);
  const [plus, setPlus] = useState<HTMLButtonElement | null>(null);
  const [calendar, setCalendar] = useState<HTMLButtonElement | null>(null);
  const system = systemAudioSupport();
  const unlocked = useTranscriptUnlocked(meetingId);
  const language: MeetingLanguage | null = isOneOf(MEETING_LANGUAGES, String(node.attrs.language)) ? node.attrs.language : null;
  // The language menu offers the workspace's meeting languages (#778; all
  // when it has none), and the block's own one.
  const workspaceLanguages = settings?.languages;
  const offeredLanguages = workspaceLanguages?.length ? MEETING_LANGUAGES.filter((l) => workspaceLanguages.includes(l) || l === language) : MEETING_LANGUAGES;
  // The spoken language: Traditional Chinese (zh-Hant, #1057) speaks "zh".
  const spoken = language || textLocale(locale).split("-")[0];
  const position = () => (z.util.getParsedType(getPos) === "function" ? getPos() : undefined);

  // A block without id (old paste) or a copy of another block: its own id.
  const renew = () => updateAttributes({ meetingId: crypto.randomUUID() });
  const repairId = !validMeetingId(meetingId) && canEdit ? renew : null;
  useSubscription(() => {
    if (!validMeetingId(meetingId)) repairId?.();
    return () => clearTimeout(focusTimer.current);
  }, [meetingId, repairId]);

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!validMeetingId(meetingId)) return;
    try {
      // A block nobody recorded with yet answers an empty status ("new").
      const next = await getJson<Status>(`/api/meetings/${meetingId}`, signal);
      if (!signal?.aborted) setStatus(next);
    } catch {
      if (signal?.aborted) return;
      console.warn("Besprechung: Status nicht geladen");
      setStatus(null);
    }
  }, [meetingId]);
  useAbortableTask(load, { onError: reportError });
  // While the server works: ask again every few seconds.
  useSubscription(() => {
    const controller = new AbortController();
    const timer = status && meetingProcessing(status.status) ? setInterval(() => {
      load(controller.signal).catch(reportError);
    }, 3000) : undefined;
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [status, load]);
  // ---- Citation chips: hover and click (they are document content) ----
  const segmentElement = useCallback((sid: string) => root.current?.querySelector<HTMLElement>(`[data-meeting-part="transcript"] [data-segment="${CSS.escape(sid)}"]`) || null, []);
  const openSegment = useCallback((sid: string) => {
      setTab("transcript");
      requestAnimationFrame(() => {
        const el = segmentElement(sid);
        if (!el) return;
        // A hidden line (invented in silence) is shown when it is cited.
        if (el.hasAttribute("data-hallucination")) setShowHidden(true);
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        // Highlighted by a rule, not a class: the editor owns the passage's DOM.
        setFocus(sid);
        clearTimeout(focusTimer.current);
        focusTimer.current = setTimeout(() => setFocus(""), 2600);
        // Kept audio plays from there.
        const session = Number(el.getAttribute("data-session")) || 1;
        const track = el.getAttribute("data-track") || "me";
        const kept = status?.audio.find((a) => a.session === session && a.track === track) || status?.audio.find((a) => a.session === session);
        if (kept && audio.current) {
          // The file of a later session starts at that session's offset.
          const offset = (status?.sessions.find((s) => s.n === session)?.offsetMs || 0) / 1000;
          const at = Math.max(0, Number(el.getAttribute("data-start")) - offset);
          if (!audio.current.src.endsWith(kept.url)) audio.current.src = kept.url;
          audio.current.currentTime = at;
          audio.current.play().catch((error) => {
            if (error instanceof Error && error.name === "AbortError") return;
            console.warn("Meeting audio playback failed");
          });
        }
      });
    }, [status, segmentElement, setTab, setShowHidden]);
  useSubscription(() => {
    const el = root.current;
    const chip = (target: EventTarget | null) => target instanceof Element ? target.closest<HTMLElement>("sup[data-meeting-cite]") : null;
    const over = (event: MouseEvent) => {
      const c = chip(event.target);
      if (!el || !c) return setHover(null);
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
    };
    el?.addEventListener("mouseover", over);
    el?.addEventListener("click", click, true);
    return () => {
      el?.removeEventListener("mouseover", over);
      el?.removeEventListener("click", click, true);
    };
  }, [segmentElement, openSegment, t]);

  // ---- Recording ----
  // The menu shows the last click, but an earlier queued enable can still
  // take effect. Only a confirmed disable can relax the policy.
  const needsConsent = !consent && (settings?.consentRequired || preferences.pending.some((change) => change?.consentRequired));
  const consentText = settings?.consentText?.trim() || settings?.defaultConsentText || "";
  const transcription = settings?.transcription ?? status?.transcription ?? true;
  const owner = context.members.find((m) => m.id === context.userId)?.role;
  const mayChangeWorkspace = owner === undefined || owner === "owner";
  const handle = (error: Error | undefined) => {
    if (error instanceof Error && "code" in error && error.code === MEETING_COPY_CODE) {
      renew();
      context.onError(t("Dieser Block war eine Kopie und hat eine eigene Aufnahme bekommen. Bitte erneut starten.", "This block was a copy and got a recording of its own. Please start again."));
      return;
    }
    context.onError(error instanceof Error && error.message.trim() ? error.message : t("Unbekannter Fehler.", "Unknown error."));
  };
  const run = (action: Promise<void>) => {
    action.catch(handle);
  };
  // In Chrome/Edge everyone can be recorded through the screen sharing's
  // sound; elsewhere in a browser only the microphone.
  const browserAll = !system.supported && !!system.browser?.supported;
  const [captureAll, setCaptureAll] = useState(() => readPref(PREF_BROWSER));
  const [mix, setMix] = useState(() => readPref(PREF_MIX));
  const begin = async (everyone = browserAll && captureAll) => {
    if (needsConsent) return setConsentOpen(true);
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
      setLevels({});
      setSilent(null);
      await next.start();
      setRecorder(next);
      // The call's sound was wanted but is not there: why.
      if ((system.supported || (browserAll && everyone)) && next.systemReason) setNotice(systemNotice(next.systemReason));
      else if (!system.supported && system.reason !== "browser") setNotice(systemNotice(system.reason));
      await load();
    } catch (error) {
      setRecording(null);
      handle(error instanceof Error ? error : undefined);
    }
  };
  const systemNotice = (reason?: string) =>
    reason === "permission"
      ? t(
          "Kein Zugriff auf den Systemton: Systemeinstellungen → Datenschutz & Sicherheit → Bildschirm- & Systemaudioaufnahme, K-Note erlauben und neu starten. Es wird nur das Mikrofon aufgenommen.",
          "No access to the system sound: System Settings → Privacy & Security → Screen & System Audio Recording, allow K-Note and restart it. Only the microphone is recorded.",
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
  const stop = async (atLimit = false, current = recorder) => {
    if (!current) return;
    // Ending means: transcribe, summarise, done – asked once (not when the
    // longest recording is reached, #817).
    if (!atLimit && !(await confirmDanger(t("Besprechung beenden? Danach wird transkribiert und zusammengefasst.", "End the meeting? It is then transcribed and summarised."), t("Beenden", "End||meeting")))) return;
    try {
      await current.stop(spoken);
    } catch (error) {
      handle(error instanceof Error ? error : undefined);
    }
    setRecorder(null);
    setRecording(null);
    setLevels({});
    setSilent(null);
    await load();
    setTab("transcript");
  };
  // The longest recording reached (#817): ended without asking.
  const ending = useRef(false);
  const finishAtLimit = useEffectEvent((current: MeetingRecorder) => {
    if (ending.current) return;
    ending.current = true;
    context.onError(t("Die längste mögliche Aufnahme ist erreicht – die Besprechung wird beendet.", "The longest possible recording is reached – the meeting is being ended."));
    run(stop(true, current).finally(() => {
      ending.current = false;
    }));
  });
  // A recording that runs on while this view is drawn again.
  useSubscription(() => {
    const running = recorder || activeRecorder(meetingId);
    if (running && !recorder) setRecorder(running);
    const unsubscribe = running?.subscribe((next) => {
      setRecording(next);
      if (next.phase === "recording" && next.limitMs && next.elapsedMs >= next.limitMs) finishAtLimit(running);
    });
    return () => unsubscribe?.();
  }, [recorder, meetingId]);
  // Its levels per source, and a source that stays silent (the warning
  // goes once that source has sound again).
  useSubscription(() => {
    const unsubscribe = recorder?.subscribeLevels(
      (next) => {
        const read = normalizeLevels(next);
        setLevels((current) => ({ ...current, ...read }));
        setSilent((quiet) => (quiet && (read[quiet] || 0) > SOUND ? null : quiet));
      },
      (source) => setSilent(source),
    );
    return () => unsubscribe?.();
  }, [recorder]);

  const quota = settings?.transcriptionQuota;
  const quotaText = quota ? minutesLeftText(quota, t) : null;
  const quotaUsedUp = minutesUsedUp(quota);
  const uploadFiles = async (list: FileList | null) => {
    const picked = [...(list || [])].slice(0, 2);
    if (!picked.length) return;
    if (needsConsent) {
      setConsentOpen(true);
      if (files.current) files.current.value = "";
      return;
    }
    // Two files: the first is the microphone, the second the call.
    const chosen: Partial<Record<MeetingTrack, File>> = picked.length === 2 ? { me: picked[0], others: picked[1] } : { mixed: picked[0] };
    setUpload(0);
    try {
      await uploadMeetingFiles({ meetingId, pageId: context.pageId, rowId: context.rowId, consent, language: spoken, files: chosen }, setUpload);
      await load();
    } catch (error) {
      handle(error instanceof Error ? error : undefined);
    }
    setUpload(null);
    if (files.current) files.current.value = "";
  };
  const playConsent = () => {
    if (globalThis.speechSynthesis === undefined) return;
    const utterance = new SpeechSynthesisUtterance(consentText);
    utterance.lang = locale === "de" ? "de-DE" : locale === "pl" ? "pl-PL" : locale === "pt" ? "pt-PT" : locale === "es" ? "es-ES" : locale === "hi" ? "hi-IN" : locale === "fr" ? "fr-FR" : locale === "zh" ? "zh-CN" : locale === "zh-Hant" ? "zh-TW" : locale === "ru" ? "ru-RU" : locale === "ja" ? "ja-JP" : "en-US";
    speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
  };
  const regenerate = async (instructions?: MeetingPreset) => {
    try {
      setStatus((s) => (s ? { ...s, status: "summarizing" } : s));
      await postJson(`/api/meetings/${meetingId}/summarize`, { instructions: instructions ?? node.attrs.instructions, prompt: node.attrs.prompt, language: spoken });
      setTab("summary");
    } catch (error) {
      handle(error instanceof Error ? error : undefined);
    }
    await load();
  };
  // Results (#1317, modules/ai/ui/ai-results.tsx): the summary's tasks and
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
      handle(error instanceof Error ? error : undefined);
    }
    setTelling(false);
  };
  const retry = async () => {
    try {
      await postJson(`/api/meetings/${meetingId}/retry`, { language: spoken });
    } catch (error) {
      handle(error instanceof Error ? error : undefined);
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
        return handle(error instanceof Error ? error : undefined);
      }
      if (!(await confirmAsk(t("Erneut transkribieren? Transkript und Zusammenfassung werden neu erstellt.", "Transcribe again? The transcript and the summary are created anew."), t("Erneut transkribieren", "Transcribe again")))) return;
    }
    setCorrected(0);
    try {
      setStatus((s) => (s ? { ...s, status: "transcribing" } : s));
      await postJson(`/api/meetings/${meetingId}/retranscribe`, { language: spoken, ...(force && { force: true }) });
    } catch (error) {
      handle(error instanceof Error ? error : undefined);
    }
    await load();
  };
  const deleteAudio = async () => {
    if (!(await confirmDanger(t("Audio jetzt löschen? Transkript und Zusammenfassung bleiben erhalten.", "Delete the audio now? The transcript and the summary are kept."), t("Löschen", "Delete")))) return;
    try {
      await postJson(`/api/meetings/${meetingId}/audio/delete`, {});
    } catch (error) {
      handle(error instanceof Error ? error : undefined);
    }
    await load();
  };
  const deleteTranscript = async () => {
    if (!(await confirmDanger(t("Transkript löschen? Die Zusammenfassung bleibt; ihre Quellenverweise zeigen dann ins Leere. Rückgängig machen geht mit ⌘Z / Strg+Z.", "Delete the transcript? The summary stays; its source references then point nowhere. Undo with ⌘Z / Ctrl+Z."), t("Löschen", "Delete"))))
      return;
    const pos = position();
    if (pos === undefined) return;
    const change = clearTranscript(editor.state, pos);
    if (change) editor.view.dispatch(change);
  };

  // ---- "Frag diese Besprechung" ----
  const ask = async () => {
    if (!question.trim()) return;
    setAsking(true);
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
      handle(error instanceof Error ? error : undefined);
    }
    setAsking(false);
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
  const openEvents = async () => {
    if (picker === "events") return setPicker("");
    setPicker("events");
    setEvents(null);
    try {
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      setEvents((await getJson<{ events: DayEvent[] }>(`/api/meetings/events?workspaceId=${context.workspaceId}&date=${date || localDate()}&zone=${encodeURIComponent(zone)}`)).events);
    } catch (error) {
      setEvents([]);
      handle(error instanceof Error ? error : undefined);
    }
  };
  const chooseEvent = (event: DayEvent) => {
    const byMail = new Map(context.members.filter((m) => m.email).map((m) => [m.email.toLowerCase(), m]));
    const people: Attendee[] = [...attendees];
    for (const a of event.attendees || []) {
      const member = byMail.get(a.email.toLowerCase());
      const entry = member ? { id: member.id, name: member.name } : { name: a.name || a.email };
      if (!people.some((p) => (entry.id ? p.id === entry.id : p.name === entry.name))) people.push(entry);
    }
    const key = meetingEventKey({ rowId: event.rowId, uid: event.uid || event.title }, event.start.slice(0, 10));
    updateAttributes({
      title: event.title || node.attrs.title,
      date: event.start.slice(0, 10) || date,
      attendees: JSON.stringify(people),
      event: key,
      eventStart: event.start,
    });
    setPicker("");
    calendar?.focus({ preventScroll: true });
    // The reminder when the event starts goes to whoever linked it.
    postJson(`/api/meetings/${meetingId}/event`, {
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
  const busy = !!status && meetingProcessing(status.status);
  const dateLabel = date
    ? displayWeekdayDate(new Date(`${date}T12:00:00Z`), locale, "short", "UTC")
    : t("Ohne Datum", "No date");
  const instructions: MeetingPreset = isOneOf(MEETING_PRESETS, String(node.attrs.instructions)) ? node.attrs.instructions : "auto";
  const summaryEmpty = node.firstChild?.textContent.trim() === "";
  const transcriptEmpty = !node.child(2)?.childCount;
  const notesEmpty = node.child(1)?.textContent.trim() === "" && (node.child(1)?.childCount || 0) <= 1;
  const recorded = (status?.sessions.length || 0) > 0;
  const counts = segmentCounts(node);
  const calm = calmState(status, { userId: context.userId, transcript: !transcriptEmpty, summary: !summaryEmpty, recordingHere: live });
  const detail = errorDetail(status);

  // ---- The settings menu (#229 A) ----
  const closeMenu = (reason?: BlockMenuClose) => {
    setMenu(null);
    if (reason !== "away") gear?.focus({ preventScroll: true });
  };
  const presetLabel = (p: MeetingPreset) => t(MEETING_PRESET_LABELS[p][0], MEETING_PRESET_LABELS[p][1]);
  const views = {
    main: {
      title: t("Besprechung", "Meeting"),
      items: tidy([
        canEdit && transcription && recorded && !live && !busy && { icon: <span className="mx-0.75 my-0 size-2.5 flex-none rounded-[50%] meeting-rec" aria-hidden />, label: t("Weiter aufnehmen", "Continue recording"), run: () => run(begin()) },
        canEdit && recorded && !transcriptEmpty && { icon: <ArrowClockwise />, label: t("Zusammenfassung neu erstellen", "Re-generate summary"), run: () => run(regenerate()), disabled: busy || live },
        resultsOn && (!summaryEmpty || !transcriptEmpty) && { icon: <ListChecks />, label: t("Ergebnisse …", "Results …"), run: openResults, disabled: busy || live },
        canEdit && transcription && canRetranscribe(status) && { icon: <ArrowsClockwise />, label: t("Erneut transkribieren", "Transcribe again"), run: () => run(retranscribe()), disabled: busy || live },
        "separator",
        canEdit && { icon: <Globe />, label: t("Sprache", "Language"), value: language ? MEETING_LANGUAGE_NAMES[language] : t("Automatisch", "Automatic"), view: "language" },
        canEdit && { icon: <NotePencil />, label: t("Anweisungen", "Instructions"), value: presetLabel(instructions), view: "instructions" },
        canEdit && { icon: <ShieldCheck />, label: t("Einwilligung", "Consent"), value: consentRequired ? t("Erforderlich", "Required||consent") : t("Optional", "Optional||consent"), view: "consent" },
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
        canEdit && !!status?.audio.length && { icon: <Trash />, label: t("Audio jetzt löschen …", "Delete audio now …"), danger: true, run: () => run(deleteAudio()) },
        canEdit && !transcriptEmpty && { icon: <Trash />, label: t("Transkript löschen …", "Delete transcript …"), danger: true, run: deleteTranscript, disabled: busy || live },
      ]),
    },
    language: {
      title: t("Sprache", "Language"),
      items: [
        { icon: <Globe />, label: t("Automatisch (Sprache der Oberfläche)", "Automatic (interface language)"), checked: !language, run: () => updateAttributes({ language: "" }) },
        ...offeredLanguages.map((l) => ({ icon: <span className="w-4 flex-none text-center font-ui text-[0.59375rem] font-semibold [line-height:normal] text-muted-foreground [font-feature-settings:normal] [font-variant-ligatures:normal]">{l.toUpperCase()}</span>, label: MEETING_LANGUAGE_NAMES[l], checked: language === l, run: () => updateAttributes({ language: l }) })),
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
      items: tidy([canEdit && recorded && !transcriptEmpty && { icon: <ArrowClockwise />, label: t("Zusammenfassung damit neu erstellen", "Re-generate the summary with it"), run: () => run(regenerate("custom")), disabled: busy || live }]),
      content: (
        <textarea
          className="box-border w-full min-w-0 resize-y rounded-control border border-border focus:border-ring [background:var(--bg)] px-2 py-1.5 font-ui text-md max-phone:[.modal_&]:text-[1rem] leading-body font-normal text-foreground [font-feature-settings:normal] [font-variant-ligatures:normal]"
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
          checked: consentRequired,
          stay: true,
          disabled: !mayChangeWorkspace || !settings,
          run: () => saveSettings({ consentRequired: !consentRequired }),
        },
        { icon: <SpeakerHigh />, label: t("Einwilligungshinweis abspielen", "Play consent notice"), stay: true, run: playConsent },
      ],
      content: mayChangeWorkspace ? (
        <ConsentText key={context.workspaceId} preferences={preferences} label={t("Hinweistext", "Notice text")} />
      ) : (
        <p className="m-0 text-sm-plus leading-body text-secondary-text">{consentText}</p>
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
  } satisfies Record<string, BlockMenuView>;

  // ---- Transcript: find and replace ----
  const glossary = glossaryOf(settings);
  const matchCount = findOpen && find.trim() ? transcriptMatches(node, 0, find).length : 0;
  const replaceAll = () => {
    const pos = position();
    if (pos === undefined || !find.trim()) return;
    const result = replaceInTranscript(editor.state, pos, find, replace);
    if (!result) return;
    editor.view.dispatch(result.tr);
    if (toGlossary && replace.trim() && settings) saveSettings({ glossary: withGlossaryEntry(settings, replace) });
  };

  const trackLabel = (track: MeetingTrack) => (track === "others" ? t("Systemton", "System sound") : track === "mixed" ? t("Alle", "Everyone") : t("Mikrofon", "Microphone"));
  const levelTracks = Object.keys(levels).filter((k): k is MeetingTrack => isOneOf(MEETING_TRACKS, k) && (recorder?.tracks.includes(k) ?? true));
  const quiet = silent;

  return (
    <NodeViewWrapper
      className={cn(
        "meeting-block",
        expanded && "position-fixed inset-3 z-60 m-0 overflow-auto shadow-raised",
        showHidden && "meeting-show-hidden",
        unlocked && "meeting-transcript-open",
      )}
      data-tab={tab}
      data-window-view={expanded ? "below" : undefined}
      ref={root}
      data-drag-handle=""
    >
      <div className="meeting-head display-grid gap-2" contentEditable={false}>
        <div className="meeting-head-row flex min-w-0 items-center gap-2">
          <button
            ref={setCalendar}
            type="button"
            className="inline-flex cursor-pointer items-center gap-0.5 rounded-control border border-border [background:var(--surface)] px-1.5 py-1 text-secondary-text hover:[background:var(--hover)] disabled:cursor-not-allowed"
            onClick={() => run(openEvents())}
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
            className="min-w-0 flex-1 [border:0] [background:transparent] px-0 py-0.5 font-ui text-[1.2em] leading-[1.3] font-semibold text-foreground [font-feature-settings:normal] [font-variant-ligatures:normal] focus:[outline:none]"
            value={String(node.attrs.title || "")}
            placeholder={t("Neue Besprechung", "New meeting")}
            aria-label={t("Titel der Besprechung", "Meeting title")}
            readOnly={!canEdit}
            onChange={(e) => updateAttributes({ title: e.target.value.slice(0, 300) })}
          />
          <div className="no-select flex gap-0.5">
            <button type="button" className="icon-button" onClick={() => setExpanded(!expanded)} aria-label={expanded ? t("Verkleinern", "Collapse") : t("Als ganze Seite", "Expand to full page")}>
              {expanded ? <ArrowsIn size={16} /> : <ArrowsOut size={16} />}
            </button>
            {(canEdit || context.copyLink) && (
              <button
                ref={setGear}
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
        <div className="meeting-meta flex flex-wrap items-center gap-1.5 text-md">
          <label className="no-select m-0 box-border inline-flex h-6 flex-row items-center justify-start gap-0.75 rounded-control px-1.5 py-0 align-middle text-md leading-none font-[450] mention relative cursor-pointer" title={t("Datum", "Date")}>
            @{dateLabel}
            {canEdit && <input type="date" className="absolute inset-0 cursor-pointer opacity-0" value={date} onChange={(e) => updateAttributes({ date: e.target.value })} aria-label={t("Datum", "Date")} />}
          </label>
          {attendees.map((a, i) => (
            <span key={`${a.id || a.name}-${i}`} className={a.id ? "no-select m-0 box-border inline-flex h-6 flex-row items-center justify-start gap-0.75 rounded-control px-1.5 py-0 align-middle text-md leading-none font-[450] mention" : "no-select m-0 box-border inline-flex h-6 flex-row items-center justify-start gap-0.75 rounded-control px-1.5 py-0 align-middle text-md leading-none font-[450] meeting-guest [background:var(--surface)] text-secondary-text"}>
              {a.id ? "@" : ""}
              {a.name}
              {canEdit && (
                <button type="button" className="inline-flex cursor-pointer [background:none] p-px text-inherit opacity-60" aria-label={t(`${a.name} entfernen`, `Remove ${a.name}`)} onClick={() => removeAttendee(i)}>
                  <X size={10} />
                </button>
              )}
            </span>
          ))}
          {canEdit && (
            <button
              ref={setPlus}
              type="button"
              className="no-select m-0 box-border inline-flex size-6 flex-row items-center justify-center gap-0.75 p-0 align-middle text-md leading-none font-[450] cursor-pointer rounded-[50%] border border-dashed border-border [background:none] text-secondary-text hover:border-solid hover:text-foreground touch-hover:border-solid touch-hover:text-foreground aria-expanded:border-solid aria-expanded:text-foreground"
              onClick={() => setPicker(picker === "attendees" ? "" : "attendees")}
              aria-label={t("Teilnehmende hinzufügen", "Add attendees")}
              aria-haspopup="dialog"
              aria-expanded={picker === "attendees"}
            >
              <Plus size={12} />
            </button>
          )}
        </div>
        <div className="flex min-h-8.5 flex-wrap items-center gap-2 [&_.button]:inline-flex [&_.button]:items-center [&_.button]:gap-1.25" aria-live="polite">
          {live && recording ? (
            <>
              <span className={cn("size-2.5 rounded-[50%]", recording.phase === "recording" ? "meeting-rec animate-meeting-pulse" : "[background:var(--muted)]")} aria-hidden />
              <span className="[font-family:var(--font-mono)] text-base [line-height:normal] font-semibold tabular-nums [font-feature-settings:normal] [font-variant-ligatures:normal]">{formatTimestamp(recording.elapsedMs / 1000)}</span>
              <span className="muted meeting-record-state inline-flex items-center gap-1.5 text-md">
                {recording.phase === "paused"
                  ? t("Pausiert", "Paused")
                  : recording.phase === "uploading" || recording.phase === "stopping"
                    ? t("Wird hochgeladen …", "Uploading …")
                    : recorder?.tracks.length === 2
                      ? t("Mikrofon und Systemton", "Microphone and system sound")
                      : t("Mikrofon", "Microphone")}
                {recording.offline ? ` · ${t("Keine Verbindung – Teile werden nachgereicht", "No connection – pieces will be sent later")}` : ""}
                {recording.limitMs && recording.limitMs < TRANSCRIBE_MAX_SECONDS * 1000
                  ? ` · ${t(`höchstens ${Math.floor(recording.limitMs / 60_000)} Min.`, `at most ${Math.floor(recording.limitMs / 60_000)} min`)}`
                  : ""}
              </span>
              {levelTracks.length > 0 && recording.phase === "recording" && (
                <span className="inline-flex flex-wrap gap-2.5">
                  {levelTracks.map((track) => (
                    <span key={track} className="inline-flex items-center gap-1.25 text-sm text-muted-foreground">
                      <span>{trackLabel(track)}</span>
                      <span
                        className="relative h-1.5 w-12 overflow-hidden rounded-[0.1875rem] [background:var(--surface)] shadow-inset-border"
                        role="meter"
                        aria-label={t(`Pegel ${trackLabel(track)}`, `Level ${trackLabel(track)}||audio`)}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round((levels[track] || 0) * 100)}
                      >
                        <span className={cn("absolute inset-0 origin-left rounded-[0.1875rem] [transition:transform_0.1s_linear]", quiet === track ? "[background:var(--signal)]" : "meeting-level-fill")} style={{ transform: `scaleX(${Math.max(0.02, levels[track] || 0)})` }} />
                      </span>
                    </span>
                  ))}
                </span>
              )}
              <span className="no-select ms-auto inline-flex gap-2">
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
                  <button type="button" className="button danger" onClick={() => run(stop())}>
                    <Stop size={14} /> {t("Beenden", "Stop")}
                  </button>
                )}
              </span>
            </>
          ) : upload !== null ? (
            <span className="muted meeting-record-state inline-flex items-center gap-1.5 text-md">{t(`Wird hochgeladen … ${Math.round(upload * 100)} %`, `Uploading … ${Math.round(upload * 100)} %`)}</span>
          ) : calm.kind === "busy" ? (
            <span className="muted meeting-record-state inline-flex items-center gap-1.5 text-md">
              <span className="size-3 animate-meeting-spin rounded-[50%] border-2 border-border border-t-primary" aria-hidden />
              {status!.status === "transcribing" ? t("Wird transkribiert …", "Transcribing …") : t("Zusammenfassung wird erstellt …", "Writing the summary …")}
            </span>
          ) : calm.kind === "failed" ? (
            <span className="meeting-status inline-flex flex-wrap items-center gap-2 text-md text-signal [&>span]:text-foreground" role="alert">
              <Warning size={15} aria-hidden />
              <span>{serverMessage(calm.error) || t("Die Verarbeitung ist fehlgeschlagen.", "Processing failed.")}</span>
              {canEdit && (
                <button type="button" className="button primary" onClick={() => run(retry())}>
                  <ArrowClockwise size={14} /> {t("Erneut verarbeiten", "Process again")}
                </button>
              )}
            </span>
          ) : calm.kind === "elsewhere" ? (
            <span className="muted meeting-record-state inline-flex items-center gap-1.5 text-md">
              <span className="size-2.5 rounded-[50%] meeting-rec animate-meeting-pulse" aria-hidden />
              {calm.name ? t(`${calm.name} nimmt gerade auf …`, `${calm.name} is recording …`) : t("Wird gerade aufgenommen …", "Recording …")}
            </span>
          ) : calm.kind === "interrupted" ? (
            <span className="meeting-status inline-flex flex-wrap items-center gap-2 text-md">
              <span className="muted">{t("Aufnahme vorzeitig beendet – fortsetzen?", "Recording stopped early – continue?")}</span>
              {canEdit && transcription && (
                <button type="button" className="button" onClick={() => run(begin())}>
                  <Microphone size={14} /> {t("Fortsetzen", "Continue")}
                </button>
              )}
            </span>
          ) : calm.kind === "done" ? (
            <span className="muted meeting-status inline-flex flex-wrap items-center gap-2 text-md meeting-status-done">
              {[
                calm.durationMs ? t(`${formatTimestamp(calm.durationMs / 1000)} aufgenommen`, `${formatTimestamp(calm.durationMs / 1000)} recorded`) : "",
                calm.transcribed ? t("transkribiert", "transcribed") : "",
                calm.summarized && !calm.note ? t("zusammengefasst", "summarised") : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          ) : canEdit && transcription ? (
            <>
              <button type="button" className="button primary" onClick={() => run(begin(false))} disabled={quotaUsedUp}>
                <Microphone size={14} /> {t("Aufnahme starten", "Start recording")}
              </button>
              {quotaText && (
                <span className={cn(CAPTURE_HINT, "meeting-quota", quotaUsedUp ? "warn" : "muted")}>
                  {quotaUsedUp ? t("Deine Transkriptionsminuten für diesen Monat sind aufgebraucht.", "Your transcription minutes for this month are used up.") : quotaText}
                </span>
              )}
              {browserAll ? (
                <>
                  <button type="button" className="button" onClick={() => run(begin(true))} title={t("Chrome oder Edge fragen nach einem Tab oder dem Bildschirm – dort „Tab-Audio teilen“ ankreuzen.", "Chrome or Edge ask for a tab or the screen – tick “Share tab audio” there.")}>
                    <UsersThree size={14} /> {t("Alle Teilnehmenden aufnehmen", "Record all participants")}
                  </button>
                  {/* "Start recording" hears only this microphone: the others
                      in the call are missing unless the tab's sound is shared (#199). */}
                  <span className={cn("muted meeting-mic-only-hint", CAPTURE_HINT)}>
                    {t("Nur dein Mikrofon – wähle „Alle Teilnehmenden aufnehmen“, um die anderen mit aufzunehmen.", "Only your microphone – choose “Record all participants” to include the others.")}
                  </span>
                </>
              ) : system.reason === "browser" ? (
                <span className={cn("muted", CAPTURE_HINT)}>{t(BROWSER_CAPTURE_HINT[0], BROWSER_CAPTURE_HINT[1])}</span>
              ) : null}
            </>
          ) : canEdit ? (
            <span className="muted">{t("Transkription ist auf diesem Server nicht eingerichtet.", "Transcription is not set up on this server.")}</span>
          ) : null}
        </div>
        {detail && calm.kind === "failed" && <p className="meeting-error-detail rounded-[0.5rem] [background:var(--surface)] px-2.5 py-1.5 [font-family:var(--font-mono)] text-sm leading-body font-normal text-secondary-text wrap-anywhere [font-feature-settings:normal] [font-variant-ligatures:normal]">{t(`Details für Admins: ${detail}`, `Details for admins: ${detail}`)}</p>}
        {calm.kind === "done" && calm.note && !live && <p className="meeting-notice rounded-[0.5rem] [background:color-mix(in_srgb,var(--signal)_10%,var(--bg))] px-2.5 py-1.5 text-md text-foreground">{serverMessage(calm.note)}</p>}
        {quiet && live && (
          <p className="meeting-notice rounded-[0.5rem] [background:color-mix(in_srgb,var(--signal)_10%,var(--bg))] px-2.5 py-1.5 text-md text-foreground flex items-center gap-1.5" role="alert">
            <Warning size={15} aria-hidden />
            {quiet === "others"
              ? t("Vom Systemton kommt seit über 30 Sekunden nichts an – Freigabe des Tons oder die Lautsprecher prüfen.", "No system sound for more than 30 seconds – check the sound sharing or the speakers.")
              : t("Das Mikrofon ist seit über 30 Sekunden still – ist es stummgeschaltet oder ein anderes gewählt?", "The microphone has been silent for more than 30 seconds – is it muted or is another one selected?")}
          </p>
        )}
        {notice && <p className="meeting-notice rounded-[0.5rem] [background:color-mix(in_srgb,var(--signal)_10%,var(--bg))] px-2.5 py-1.5 text-md text-foreground">{notice}</p>}
        <div className="meeting-tabs flex flex-wrap items-center gap-0.5 border-b border-b-border" role="tablist">
          {(
            [
              ["summary", t("Zusammenfassung", "Summary")],
              ["agenda", t("Notizen", "Notes")],
              ["transcript", t("Transkript", "Transcript")],
            ] satisfies [Tab, string][]
          ).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} className={cn("inline-flex cursor-pointer items-center gap-1.25 rounded-control border-b-2 [background:none] px-2.5 py-1.5 font-ui text-md [line-height:normal] font-medium [font-feature-settings:normal] [font-variant-ligatures:normal]", tab === id ? "border-b-primary text-foreground" : "border-b-transparent text-secondary-text")} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
          {!transcriptEmpty && (
            <button type="button" className={cn("inline-flex cursor-pointer items-center gap-1.25 rounded-control border-b-2 [background:none] px-2.5 py-1.5 font-ui text-md [line-height:normal] font-medium [font-feature-settings:normal] [font-variant-ligatures:normal] ms-auto meeting-narrow:ms-0", askOpen ? "border-b-primary text-foreground" : "border-b-transparent text-secondary-text")} aria-expanded={askOpen} onClick={() => setAskOpen(!askOpen)}>
              <ChatCircleText size={14} /> {t("Frag diese Besprechung", "Ask this meeting")}
            </button>
          )}
        </div>
        {askOpen && (
          <div className="meeting-panel display-grid gap-1.5 rounded-md border border-border [background:var(--surface)] p-2.5 text-md">
            <form
              className="flex gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                run(ask());
              }}
            >
              <input className="w-full min-w-0 rounded-control border border-border [background:var(--bg)] px-2 py-1.5 text-foreground" value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={t("z. B. „Was wurde zum Budget entschieden?“", "e.g. “What was decided about the budget?”")} />
              <button className="button primary" disabled={asking || !question.trim()}>
                {t("Fragen", "Ask")}
              </button>
            </form>
            {answer && (
              // The answer is Markdown like the other AI answers: bold, lists and
              // paragraphs render, its [S1] citations stay the transcript chips.
              <div className="meeting-answer leading-[1.5]">
                <AiMarkdown text={answer.text} renderText={(text, key) => <Fragment key={key}>{answerParts(text, answer.sids)}</Fragment>} />
              </div>
            )}
          </div>
        )}
        {tab === "summary" && summaryEmpty && (
          <p className="muted text-md">
            {recorded ? t("Noch keine Zusammenfassung.", "No summary yet.") : t("Die Zusammenfassung erscheint nach der Aufnahme: zuerst die Aufgaben, dann die Themen und offenen Punkte.", "The summary appears after the recording: action items first, then topics and open points.")}
          </p>
        )}
        {tab === "summary" && resultsOn && !summaryEmpty && !busy && (!!status?.pendingAssignees?.length || !!status?.resultsReady) && (
          <div className="meeting-notice m-0 rounded-[0.5rem] [background:color-mix(in_srgb,var(--signal)_10%,var(--bg))] px-2.5 py-1.5 text-md text-foreground meeting-assignees flex flex-wrap items-center gap-x-2.5 gap-y-1.5" role="status">
            <span className="min-w-0 flex-[1_1_16.25rem]">
              {status?.pendingAssignees?.length
                ? t(
                    `Die KI-Zusammenfassung hat Aufgaben an ${names(status.pendingAssignees)} vergeben. Prüfe die Ergebnisse – benachrichtigt wird erst, wenn du sie annimmst.`,
                    `The AI summary gave tasks to ${names(status.pendingAssignees)}. Review the results – nobody is notified until you accept them.`,
                  )
                : t("Ergebnisse dieser Besprechung warten auf deine Prüfung.", "Results of this meeting wait for your review.")}
            </span>
            <span className="no-select inline-flex flex-wrap items-center gap-1">
              <button type="button" className="button" onClick={openResults}>
                <ListChecks size={14} aria-hidden /> {t("Ergebnisse prüfen", "Review results")}
              </button>
              {!!status?.pendingAssignees?.length && (
              <button type="button" className="inline-flex h-6.5 cursor-pointer items-center gap-1.25 rounded-control border px-2 py-0 font-ui text-sm-plus [line-height:normal] font-medium [font-feature-settings:normal] [font-variant-ligatures:normal] disabled:cursor-not-allowed border-transparent [background:none] text-secondary-text hover:[background:var(--hover)] hover:text-foreground touch-hover:[background:var(--hover)] touch-hover:text-foreground" disabled={telling} onClick={() => run(confirmAssignees(false))}>
                  {t("Nicht benachrichtigen", "Don’t notify")}
                </button>
              )}
            </span>
          </div>
        )}
        {tab === "summary" && canEdit && !resultsOn && !summaryEmpty && !busy && !!status?.pendingAssignees?.length && (
          <div className="meeting-notice m-0 rounded-[0.5rem] [background:color-mix(in_srgb,var(--signal)_10%,var(--bg))] px-2.5 py-1.5 text-md text-foreground meeting-assignees flex flex-wrap items-center gap-x-2.5 gap-y-1.5" role="status">
            <span className="min-w-0 flex-[1_1_16.25rem]">
              {t(
                `Die KI-Zusammenfassung hat Aufgaben an ${names(status.pendingAssignees)} vergeben. Benachrichtigt wird erst, wenn du es bestätigst.`,
                `The AI summary gave tasks to ${names(status.pendingAssignees)}. Nobody is notified until you confirm.`,
              )}
            </span>
            <span className="no-select inline-flex flex-wrap items-center gap-1">
              <button type="button" className="button" disabled={telling} onClick={() => run(confirmAssignees(true))}>
                <BellRinging size={14} aria-hidden /> {t("Zuständige benachrichtigen", "Notify assignees")}
              </button>
              <button type="button" className="inline-flex h-6.5 cursor-pointer items-center gap-1.25 rounded-control border px-2 py-0 font-ui text-sm-plus [line-height:normal] font-medium [font-feature-settings:normal] [font-variant-ligatures:normal] disabled:cursor-not-allowed border-transparent [background:none] text-secondary-text hover:[background:var(--hover)] hover:text-foreground touch-hover:[background:var(--hover)] touch-hover:text-foreground" disabled={telling} onClick={() => run(confirmAssignees(false))}>
                {t("Nicht benachrichtigen", "Don’t notify")}
              </button>
            </span>
          </div>
        )}
        {tab === "transcript" && transcriptEmpty && <p className="muted text-md">{t("Noch kein Transkript.", "No transcript yet.")}</p>}
        {tab === "transcript" && !transcriptEmpty && (canEdit || counts.hidden > 0) && (
          <div className="flex flex-wrap items-center gap-1">
            {canEdit && (
              <button type="button" className={cn("inline-flex h-6.5 cursor-pointer items-center gap-1.25 rounded-control border px-2 py-0 font-ui text-sm-plus [line-height:normal] font-medium [font-feature-settings:normal] [font-variant-ligatures:normal] disabled:cursor-not-allowed", unlocked ? "border-border [background:var(--surface)] text-foreground" : "border-transparent [background:none] text-secondary-text hover:[background:var(--hover)] hover:text-foreground touch-hover:[background:var(--hover)] touch-hover:text-foreground")} aria-pressed={unlocked} onClick={() => setTranscriptUnlocked(meetingId, !unlocked)}>
                {unlocked ? <LockSimpleOpen size={14} aria-hidden /> : <LockSimple size={14} aria-hidden />}
                {t("Transkript bearbeiten", "Edit transcript")}
              </button>
            )}
            {canEdit && unlocked && (
              <button type="button" className={cn("inline-flex h-6.5 cursor-pointer items-center gap-1.25 rounded-control border px-2 py-0 font-ui text-sm-plus [line-height:normal] font-medium [font-feature-settings:normal] [font-variant-ligatures:normal] disabled:cursor-not-allowed", findOpen ? "border-border [background:var(--surface)] text-foreground" : "border-transparent [background:none] text-secondary-text hover:[background:var(--hover)] hover:text-foreground touch-hover:[background:var(--hover)] touch-hover:text-foreground")} aria-expanded={findOpen} onClick={() => setFindOpen(!findOpen)}>
                <MagnifyingGlass size={14} aria-hidden />
                {t("Suchen und ersetzen", "Find and replace")}
              </button>
            )}
            {counts.hidden > 0 && (
              <button type="button" className="inline-flex h-6.5 cursor-pointer items-center gap-1.25 rounded-control border px-2 py-0 font-ui text-sm-plus [line-height:normal] font-medium [font-feature-settings:normal] [font-variant-ligatures:normal] disabled:cursor-not-allowed border-transparent [background:none] text-secondary-text hover:[background:var(--hover)] hover:text-foreground touch-hover:[background:var(--hover)] touch-hover:text-foreground ms-auto" aria-pressed={showHidden} onClick={() => setShowHidden(!showHidden)}>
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
            className="flex flex-wrap items-center gap-1.5 text-md"
            onSubmit={(e) => {
              e.preventDefault();
              replaceAll();
            }}
          >
            <input className="h-7.5 min-w-0 flex-[1_1_8.75rem] rounded-control border border-border [background:var(--bg)] px-2 py-0 text-foreground" value={find} onChange={(e) => setFind(e.target.value)} placeholder={t("Suchen", "Find")} aria-label={t("Suchen", "Find")} autoFocus />
            <input className="h-7.5 min-w-0 flex-[1_1_8.75rem] rounded-control border border-border [background:var(--bg)] px-2 py-0 text-foreground" value={replace} onChange={(e) => setReplace(e.target.value)} placeholder={t("Ersetzen durch", "Replace with")} aria-label={t("Ersetzen durch", "Replace with")} />
            <span className="muted meeting-find-count min-w-16">{find.trim() ? (matchCount === 1 ? t("1 Treffer", "1 match") : t(`${matchCount} Treffer`, `${matchCount} matches`)) : ""}</span>
            {glossary && mayChangeWorkspace && (
              <label className="m-0 inline-flex items-center gap-1.25 text-secondary-text">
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
          <p className="muted text-md">
            {notesEmpty
              ? t("Eigene Notizen – vor, während und nach der Besprechung. Die Zusammenfassung bezieht sie ein.", "Your own notes – before, during and after the meeting. The summary takes them into account.")
              : t("Die Zusammenfassung bezieht diese Notizen ein.", "The summary takes these notes into account.")}
          </p>
        )}
      </div>
      {focus && <style>{`.meeting-block [data-segment="${CSS.escape(focus)}"]{background:color-mix(in srgb,var(--blue) 14%,var(--bg))}`}</style>}
      <NodeViewContent className="mt-1" />
      {hover && (
        <div className="meeting-cite-popover pointer-events-none absolute z-20 max-w-[min(22.5rem,calc(100vw-3rem))] [transform:translateX(-50%)] rounded-md border border-border [background:var(--bg)] px-2.5 py-2 text-md leading-body shadow-raised meeting-narrow:left-[50%]!" contentEditable={false} style={{ left: hover.x, top: hover.y }} role="tooltip">
          <span className="mb-0.5 block text-xs-plus text-muted-foreground">
            {hover.label}
          </span>
          {hover.text}
        </div>
      )}
      <audio ref={audio} className="meeting-audio mt-2 h-8.5 w-full [&[hidden]]:hidden" controls hidden={!status?.audio.length} preload="none"
        onPlay={({ currentTarget }) => {
          const captions = currentTarget.textTracks[0];
          if (!captions || !globalThis.VTTCue) return;
          if (captions.mode === "disabled") captions.mode = "hidden";
          for (const cue of Array.from(captions.cues ?? [])) captions.removeCue(cue);
          const kept = status?.audio.find((a) => currentTarget.src.endsWith(a.url));
          if (!kept) return;
          const offset = (status?.sessions.find((s) => s.n === kept.session)?.offsetMs || 0) / 1000;
          node.child(2).forEach((part) => {
            const { session, track, start, end, hallucination } = part.attrs;
            if (session !== kept.session || (kept.track !== "mixed" && track !== kept.track) || hallucination) return;
            const from = Math.max(0, start - offset), to = end - offset;
            if (Number.isFinite(from) && Number.isFinite(to) && to > from) captions.addCue(new VTTCue(from, to, part.textContent.replaceAll("&", "&amp;").replaceAll("<", "&lt;")));
          });
        }}
      >
        <track kind="captions" srcLang={spoken} label={t("Transkript", "Transcript")} />
      </audio>
      <input ref={files} type="file" hidden multiple accept="audio/*,.m4a,.mp3,.wav,.aac,.webm,.ogg" onChange={(e) => run(uploadFiles(e.target.files))} />
      {menu &&
        createPortal(
          <BlockMenu anchor={menu} owner={gear} placement="below" views={views} label={t("Einstellungen der Besprechung", "Meeting settings")} className="meeting-menu" onClose={closeMenu} />,
          // In a record's dialog the menu stays in the dialog (#232).
          layerHost(gear),
        )}
      {picker === "attendees" && (
        <AnchoredPopover anchor={plus} label={t("Teilnehmende hinzufügen", "Add attendees")} onClose={() => setPicker("")}>
          <AttendeePicker members={context.members} taken={attendees} onPick={addAttendee} />
        </AnchoredPopover>
      )}
      {picker === "events" && (
        <AnchoredPopover anchor={calendar} label={t("Termin wählen", "Choose an event")} onClose={() => setPicker("")}>
          <EventPicker events={events} dateLabel={dateLabel} onPick={chooseEvent} />
        </AnchoredPopover>
      )}
      <Modal sheet
        open={corrected > 0}
        onClose={() => setCorrected(0)}
        title={t("Erneut transkribieren", "Transcribe again")}
        actions={
          <>
            <button type="button" className="button danger" onClick={() => run(retranscribe(true))}>
              {t("Ersetzen", "Replace")}
            </button>
            <button type="button" className="button primary" onClick={() => run(retranscribe(false))} autoFocus>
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
        actions={
          <>
            <button type="button" className="button" onClick={playConsent}>
              <SpeakerHigh size={14} /> {t("Einwilligungshinweis abspielen", "Play consent notice")}
            </button>
            <button type="button" className="button primary" disabled={!consent} onClick={() => run(begin())}>
              <Microphone size={14} /> {t("Aufnahme starten", "Start recording")}
            </button>
          </>
        }
      >
        <p>{consentText}</p>
        <label className="m-0 flex flex-row items-center justify-start gap-2 text-start font-[550] [&_input]:m-0 [&_input]:w-auto">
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
            run(load());
          }}
        />
      )}
    </NodeViewWrapper>
  );
}

// The workspace's consent notice, saved when the field is left.
function ConsentText({ preferences, label }: { preferences: ReturnType<typeof useMeetingSettings>; label: string }) {
  const text = useMeetingTextField(preferences, "consentText");
  return (
    <textarea
      className="box-border w-full min-w-0 resize-y rounded-control border border-border focus:border-ring [background:var(--bg)] px-2 py-1.5 font-ui text-md max-phone:[.modal_&]:text-[1rem] leading-body font-normal text-foreground [font-feature-settings:normal] [font-variant-ligatures:normal]"
      {...text}
      rows={4}
      maxLength={2000}
      aria-label={label}
      placeholder={preferences.settings?.defaultConsentText || ""}
    />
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
        stopEvent: ({ event }) => event.target instanceof Element && !!event.target.closest(".meeting-head, .meeting-cite-popover, .meeting-audio"),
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
        const pos = z.util.getParsedType(getPos) === "function" ? getPos() : undefined;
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
// meeting while the transcript stays the same.
const citedSegments = new WeakMap<PMNode, Map<string, CitedSegment>>();
export const MeetingCiteView = MeetingCite.extend({
  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement("sup");
      dom.className = "meeting-cite";
      let current = node;
      const segment = () => {
        try {
          const pos = z.util.getParsedType(getPos) === "function" ? getPos() : undefined;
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
        destroy: () => {
          editor.off("update", draw);
        },
      };
    };
  },
});
