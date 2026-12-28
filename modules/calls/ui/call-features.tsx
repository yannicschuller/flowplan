"use client";
// The in-call features with server state (calls package, modules/calls/
// call-features.ts) on the call screen – members' and guests' alike:
//
//   CallFeatures      what everyone sees while joined: "Untertitel an" with
//                     the captions (each person hides them for themselves),
//                     a request to switch on the microphone or camera (only
//                     the person accepts – never forced), the polls with
//                     their live results, and the page shared in the call
//                     ("Folge mir": it opens beside the call).
//   CallFeatureTools  in the "Werkzeuge" tab: captions on or off, a poll
//                     (moderators), "Seite freigeben" with Lesen /
//                     Kommentieren / Bearbeiten. Per person "Bitte Mikrofon /
//                     Kamera einschalten" and co-moderation are in the
//                     "Personen" tab (modules/calls/ui/call-people.tsx).
//   useGuestCallShare the guest page's view of a shared page: the unlock of
//                     the call-scoped link, renewed while in the call.
//
// While captions are on, the device recognises its own microphone where the
// app around the page can (#1481, modules/calls/ui/device-captions.ts);
// otherwise the browser sends short chunks of it (only when something was
// said) to the own server – never in an encrypted space. Nothing is kept
// here either. No inline styles (Tailwind utilities, ./call-parts.ts).
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { Check, ClosedCaptioning, Microphone, ShareFat, Stop, VideoCamera, X } from "@phosphor-icons/react";
import { PAGE_SHARE_ROLES, POLL_OPTION_MAX, POLL_OPTIONS_MAX, POLL_QUESTION_MAX, type PageShareRole } from "@/modules/calls/feature-rules";
import { pageLocationHash } from "@/modules/ui/page-location";
import { classifyError } from "@/modules/shared/error-kinds";
import { errorView, showError } from "@/modules/ui/ui/ui";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { chunkStep, newChunk, rms } from "@/modules/calls/caption-chunker";
import { useT } from "@/modules/i18n/ui/i18n";
import { activeCall, serverActiveCall, subscribeActiveCall } from "./call-store";
import type { CallSession, SessionView } from "./call-session";
import { cn } from "@/modules/ui/cn";
import { ACTIONS, BOX, CHECK, DEVICE, DEVICE_SELECT, FIELD, hint, SUBTLE, TOOL, TOOLS } from "./call-parts";
import { CaptionNotes, captionHint, CaptionTools } from "./caption-status";
import { captionsNow, captionsPossible, captionText, useDeviceCaptions } from "./device-captions";

type T = ReturnType<typeof useT>;
// A bar of captions or of a shared page: its lines wrap, the buttons beside.
const BANNER = cn(
  "flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5 rounded-md border border-border px-2.5 py-1.5 text-sm",
  "[&_p]:m-0 [&_p]:flex [&_p]:min-w-0 [&_p]:flex-wrap [&_p]:items-center [&_p]:gap-1 [&_p]:wrap-anywhere",
);
type Caption = { id: string; from: string; name: string; text: string; at: number };
type Ask = { what: "mic" | "cam"; by: string; at: number };

const CAPTION_SHOW_MS = 9000;
const CAPTION_LINES = 4;
const HIDDEN_KEY = "flowplan.calls.captionsHidden";
const FOLLOW_KEY = "flowplan.calls.followShare";

function readFlag(key: string, fallback: boolean) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}
function writeFlag(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? "1" : "0");
  } catch {
    console.warn("Call preference could not be saved");
  }
}

export function roleText(t: T, role: PageShareRole) {
  return role === "editor" ? t("Bearbeiten", "Edit") : role === "commenter" ? t("Kommentieren", "Comment") : t("Lesen", "Read");
}

// ---- What everyone sees ----

function subscribeFeatures(session: CallSession, currentCall: () => SessionView["call"], setCaptions: (update: (lines: Caption[]) => Caption[]) => void, setAsk: (ask: Ask) => void) {
  // One after the other: decrypting keeps the lines' order.
  let reading = Promise.resolve();
  const seen = new Set<string>();
  const show = async (data: Parameters<typeof captionText>[1] & { from?: unknown; name?: unknown }) => {
    const text = await captionText(currentCall(), data, seen);
    if (!text) return;
    const line: Caption = { id: Math.random().toString(36).slice(2), from: String(data.from), name: String(data.name || ""), text, at: Date.now() };
    setCaptions((list) => [...list.filter((c) => c.at > line.at - CAPTION_SHOW_MS), line].slice(-CAPTION_LINES));
  };
  return session.onEvent((data) => {
    if (data.type === "caption") {
      reading = reading.then(() => show(data)).catch(() => console.warn("Call caption could not be shown"));
    } else if (data.type === "ask" && (data.what === "mic" || data.what === "cam")) setAsk({ what: data.what, by: String(data.by || ""), at: Date.now() });
  });
}

export function CallFeatures({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [hidden, setHidden] = useState(() => readFlag(HIDDEN_KEY, false));
  const call = view.call;
  const latest = useLiveRef(call);
  useSubscription(() => subscribeFeatures(session, () => latest.current, setCaptions, setAsk), [session, latest]);
  // Old lines fade out.
  useSubscription(() => {
    if (!captions.length) return () => {};
    const timer = window.setTimeout(() => setCaptions((list) => list.filter((c) => c.at > Date.now() - CAPTION_SHOW_MS)), CAPTION_SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [captions]);
  const by = captionsNow(call)?.by;
  const on = by !== undefined;
  // Locked: no decrypted line stays on the screen.
  useSubscription(() => {
    const clear = () => {
      if (latest.current?.captionInfo?.encrypted) setCaptions([]);
    };
    window.addEventListener("flowplan:e2ee-locked", clear);
    return () => window.removeEventListener("flowplan:e2ee-locked", clear);
  }, [latest]);
  // Already on (switched on meanwhile): the request is answered.
  const answered = ask && ((ask.what === "mic" && view.mic) || (ask.what === "cam" && view.cam));
  return (
    <>
      {on && (
        <section className={BANNER} role="status" aria-label={t("Untertitel", "Captions")}>
          <p>
            <ClosedCaptioning size={16} aria-hidden /> <strong>{t("Untertitel an", "Captions on")}</strong>
            <span className={SUBTLE}>{t(` · eingeschaltet von ${by}`, ` · switched on by ${by}`)}</span>
          </p>
          <button
            type="button"
            className="button compact"
            aria-pressed={hidden}
            onClick={() => {
              writeFlag(HIDDEN_KEY, !hidden);
              setHidden(!hidden);
            }}
          >
            {hidden ? t("Einblenden", "Show") : t("Für mich ausblenden", "Hide for me")}
          </button>
          <CaptionNotes view={view} session={session} />
        </section>
      )}
      {on && !hidden && captions.length > 0 && (
        <ol className="m-0 flex list-none flex-col gap-1 rounded-md bg-foreground px-2.5 py-2 text-base leading-[1.4] text-background" aria-live="polite" aria-label={t("Untertitel", "Captions")}>
          {captions.map((c) => (
            <li key={c.id} className="wrap-anywhere">
              <strong>{c.name}:</strong> <span>{c.text}</span>
            </li>
          ))}
        </ol>
      )}
      {ask && !answered && view.speaker && (
        <section className={cn(BOX, "border-ring")} role="alert" aria-label={ask.what === "mic" ? t("Bitte Mikrofon einschalten", "Please switch on your microphone") : t("Bitte Kamera einschalten", "Please switch on your camera")}>
          <p>
            {ask.what === "mic" ? <Microphone size={16} aria-hidden /> : <VideoCamera size={16} aria-hidden />}{" "}
            {ask.what === "mic" ? t(`${ask.by} bittet dich, dein Mikrofon einzuschalten.`, `${ask.by} asks you to switch on your microphone.`) : t(`${ask.by} bittet dich, deine Kamera einzuschalten.`, `${ask.by} asks you to switch on your camera.`)}
          </p>
          <div className={ACTIONS}>
            <button
              type="button"
              className="button compact primary"
              onClick={() => {
                const what = ask.what;
                setAsk(null);
                if (view.speaker && what === "mic" && !view.mic) session.toggleMic().catch(() => showError("unknown"));
                if (view.speaker && what === "cam" && !view.cam) session.toggleCam().catch(() => showError("unknown"));
              }}
            >
              <Check size={14} aria-hidden /> {t("Einschalten", "Switch on")}
            </button>
            <button type="button" className="button compact" onClick={() => setAsk(null)}>
              {t("Nicht jetzt", "Not now")}
            </button>
          </div>
        </section>
      )}
      <Polls view={view} session={session} />
      <SharedPage view={view} session={session} />
    </>
  );
}

// Mounted with the call screen whether docked or a small bar: while
// captions are on, this device's microphone (it speaks for its person)
// goes to the captions – recognised here, or by the server.
export function CaptionSender({ view, session }: { view: SessionView; session: CallSession }) {
  const on = view.status === "joined" && !!captionsNow(view.call) && view.mic && view.speaker && !view.added;
  const path = useDeviceCaptions(view, session, on);
  useCaptionRecorder(session, on && path === "server");
  return null;
}

// While captions are on and the microphone runs: short chunks with speech
// in them go to the own server (the others get the text). A chunk ends at a
// pause after about 1.5 s of speech, at most after about 3 s
// (modules/calls/caption-chunker.ts). The next chunk's recorder starts before
// the last one stops, so no word falls between two chunks.
const TICK_MS = 50;
const CAPTION_MAX_BYTES = 32 * 1024;
function useCaptionRecorder(session: CallSession, active: boolean) {
  useSubscription(() => {
    if (!active || !globalThis.MediaRecorder) return () => {};
    return startCaptionRecorder(session);
  }, [session, active]);
}
function startCaptionRecorder(session: CallSession) {
  let stopped = false;
  let context: AudioContext | null = null;
  const mime = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported?.(m)) ?? "";
  const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
  let warned = false;
  const captionFailed = () => {
    if (!warned && !stopped) console.warn("Call captions unavailable");
    warned = true;
  };
  type Take = { recorder: MediaRecorder; chunks: Blob[]; done: Promise<unknown> };
  function record(stream: MediaStream): Take | null {
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, { ...(!!mime && { mimeType: mime }), audioBitsPerSecond: 24_000 });
    } catch {
      return null;
    }
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise((resolve) => (recorder.onstop = resolve));
    recorder.start();
    return { recorder, chunks, done };
  }
  // Ends a chunk; sends it when it has speech in it.
  async function finish(take: Take, send: boolean) {
    if (take.recorder.state !== "inactive") take.recorder.stop();
    await take.done;
    if (!send || stopped) return;
    const ended = Date.now();
    const type = take.recorder.mimeType || mime || "audio/webm";
    const blob = new Blob(take.chunks, { type });
    if (!blob.size || blob.size > CAPTION_MAX_BYTES) return;
    const audio = await toBase64(blob);
    if (stopped || take.recorder.stream.getAudioTracks()[0] !== session.micTrack()) return;
    const current = session.snapshot();
    if (!current.call?.captions || !current.speaker || !current.mic || current.added) return;
    session.request("caption", { audio, mime: type.replace(/\s+/g, ""), age: Math.max(0, Date.now() - ended) }).catch(captionFailed);
  }
  async function loop() {
    while (!stopped) {
      const track = session.micTrack();
      if (!track || track.readyState !== "live") {
        await wait(1000);
        continue;
      }
      const stream = new MediaStream([track]);
      // The level of the microphone, to hear when something is said.
      let analyser: AnalyserNode | null = null;
      let source: MediaStreamAudioSourceNode | null = null;
      try {
        context ??= new AudioContext();
        source = context.createMediaStreamSource(stream);
        analyser = context.createAnalyser();
        analyser.fftSize = 2048;
        source.connect(analyser);
      } catch {}
      const samples = new Float32Array(2048);
      let take = record(stream);
      if (!take) return;
      let state = newChunk();
      while (!stopped && track.readyState === "live" && session.micTrack() === track) {
        await wait(TICK_MS);
        if (stopped || session.micTrack() !== track || track.readyState !== "live") break;
        let level = 1;
        if (analyser) {
          analyser.getFloatTimeDomainData(samples);
          level = rms(samples);
        }
        const next = chunkStep(state, level, TICK_MS);
        state = next.state;
        if (next.step === "none") continue;
        // The next chunk records already while this one ends.
        const following = record(stream);
        finish(take, next.step === "send").catch(captionFailed);
        if (!following) return;
        take = following;
        state = newChunk(state.speaking);
      }
      finish(take, false).catch(captionFailed);
      source?.disconnect();
    }
  }
  loop().catch(captionFailed);
  return () => {
    stopped = true;
    context?.close().catch(() => console.warn("Caption audio cleanup failed"));
  };
}
async function toBase64(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

// The polls: vote, see the live result; moderators end them.
function Polls({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const [mine, setMine] = useState<Record<string, number[]>>({});
  const [picked, setPicked] = useState<Record<string, number[]>>({});
  const [gone, setGone] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const polls = (view.call?.polls ?? []).filter((p) => !gone.includes(p.id));
  if (!polls.length) return null;
  return (
    <section className="flex flex-col gap-2" aria-label={t("Umfragen", "Polls")}>
      {polls.map((p) => {
        const voted = mine[p.id];
        const choice = picked[p.id] ?? voted ?? [];
        const showResult = p.closed || !!voted;
        return (
          <form
            key={p.id}
            className="call-poll flex flex-col gap-1.5 rounded-md border border-border px-2.5 py-2 text-sm"
            aria-label={p.question}
            onSubmit={(e) => {
              e.preventDefault();
              if (!choice.length) return;
              setError(null);
              session
                .request<{ choices: number[] }>("poll-vote", { poll: p.id, choices: choice })
                .then((r) => setMine((m) => ({ ...m, [p.id]: r.choices })))
                .catch((err) => setError(errorView(classifyError(err).kind).title));
            }}
          >
            <p className="m-0 flex flex-col gap-0.5 wrap-anywhere">
              <strong>{p.question}</strong>
              <span className={SUBTLE}>
                {[p.closed ? t("beendet", "ended") : null, p.anonymous ? t("anonym", "anonymous") : null, p.multiple ? t("Mehrfachauswahl", "multiple choice") : null, t(`${p.voters} Stimme(n)`, `${p.voters} vote(s)`)].filter(Boolean).join(" · ")}
              </span>
            </p>
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {p.options.map((o, i) => {
                const share = p.voters ? Math.round((o.votes / p.voters) * 100) : 0;
                return (
                  <li key={i} className="flex min-w-0 flex-col gap-0.5 wrap-anywhere">
                    {!p.closed && (
                      <label className={CHECK}>
                        <input
                          type={p.multiple ? "checkbox" : "radio"}
                          name={`poll-${p.id}`}
                          checked={choice.includes(i)}
                          onChange={(e) => setPicked((all) => ({ ...all, [p.id]: p.multiple ? (e.target.checked ? [...choice, i] : choice.filter((c) => c !== i)) : [i] }))}
                        />{" "}
                        {o.text}
                      </label>
                    )}
                    {p.closed && <span>{o.text}</span>}
                    {showResult && (
                      <span className="flex items-center gap-2">
                        <progress className="h-2 min-w-0 flex-1 accent-primary" max={100} value={share} aria-label={t(`${o.text}: ${share} %`, `${o.text}: ${share} %`)} />
                        <small className="max-w-[60%] flex-none wrap-anywhere text-muted-foreground">
                          {o.votes} · {share} %{o.voters?.length ? ` · ${o.voters.join(", ")}` : ""}
                        </small>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className={ACTIONS}>
              {!p.closed && (
                <button type="submit" className="button compact primary" disabled={!choice.length}>
                  {voted ? t("Stimme ändern", "Change vote") : t("Abstimmen", "Vote")}
                </button>
              )}
              {!p.closed && view.moderator && !session.guest && (
                <button type="button" className="button compact" onClick={() => session.request("poll-close", { poll: p.id }).catch((err) => setError(errorView(classifyError(err).kind).title))}>
                  <Stop size={14} aria-hidden /> {t("Umfrage beenden", "End poll")}
                </button>
              )}
              {p.closed && (
                <button type="button" className="button compact" onClick={() => setGone((g) => [...g, p.id])}>
                  {t("Ausblenden", "Dismiss")}
                </button>
              )}
            </div>
          </form>
        );
      })}
      {error && (
        <p className={hint("warn")} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

// The page shared in the call: opens beside it ("Folge mir"), for members
// in the workspace; the guest page shows it beside the call itself.
function SharedPage({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const share = view.call?.pageShare ?? null;
  const [follow, setFollow] = useState(() => readFlag(FOLLOW_KEY, true));
  const opened = useRef<string | null>(null);
  const key = share ? `${share.pageId}:${share.at}` : null;
  const open = useCallback(() => {
    if (share) location.hash = pageLocationHash({ pageId: share.pageId });
  }, [share]);
  const followShare = useCallback((banner: HTMLElement | null) => {
    if (!banner || !key || session.guest || !follow || opened.current === key) return;
    opened.current = key;
    open();
  }, [key, follow, open, session.guest]);
  if (!share) return null;
  const mayStop = !session.guest && (share.byId === view.self.id || view.moderator);
  const title = share.title || t("Ohne Titel", "Untitled");
  return (
    <section ref={followShare} className={cn(BANNER, "call-share-banner [&>p:first-child]:flex-[1_1_100%]")} role="status" aria-label={t("Freigegebene Seite", "Shared page")}>
      <p>
        <ShareFat size={16} aria-hidden /> {t(`${share.by ?? "Jemand"} teilt „${title}“`, `${share.by ?? "Someone"} shares “${title}”`)}
        <span className={SUBTLE}> · {roleText(t, share.role)}</span>
      </p>
      {session.guest ? (
        <p className={hint("subtle")}>{share.token ? t("Die Seite ist neben dem Anruf geöffnet.", "The page is open beside the call.") : t("Diese Seite ist für Gäste nicht freigegeben.", "This page isn't shared with guests.")}</p>
      ) : (
        <div className={ACTIONS}>
          <button type="button" className="button compact primary" onClick={open}>
            {t("Öffnen", "Open")}
          </button>
          <label className={CHECK}>
            <input
              type="checkbox"
              checked={follow}
              onChange={(e) => {
                writeFlag(FOLLOW_KEY, e.target.checked);
                setFollow(e.target.checked);
              }}
            />{" "}
            {t("Folge mir", "Follow me")}
          </label>
          {mayStop && (
            <button type="button" className="button compact" onClick={() => session.request("page-share-stop", {}).catch((error) => showError(classifyError(error).kind))}>
              <X size={14} aria-hidden /> {t("Freigabe beenden", "Stop sharing")}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

// ---- The "Werkzeuge" tab ----

type Candidate = { id: string; title: string; kind: string; icon: string | null; current: boolean };
export function CallFeatureTools({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const call = view.call;
  const [error, setError] = useState<string | null>(null);
  if (!call) return null;
  const run: RunFeature = (path, body, onSuccess, onSettled) => {
    session.request(path, body)
      .then(() => {
        setError(null);
        onSuccess?.();
      })
      .finally(onSettled)
      .catch((e) => setError(errorView(classifyError(e).kind).title));
  };
  return (
    <section className={cn(TOOLS, "call-feature-tools")} aria-label={t("Untertitel, Umfragen und Freigaben", "Captions, polls and sharing")}>
      <fieldset className={TOOL}>
        <legend>
          <ClosedCaptioning size={14} aria-hidden /> {t("Untertitel", "Captions")}
        </legend>
        <label className={CHECK}>
          <input type="checkbox" checked={!!captionsNow(call)} disabled={!captionsPossible(call) && !captionsNow(call)} onChange={(e) => run("captions", { on: e.target.checked })} /> {t("Live-Untertitel für alle", "Live captions for everyone")}
        </label>
        <p className={hint("subtle")}>{captionHint(t, call)}</p>
        <CaptionTools view={view} />
      </fieldset>
      {view.moderator && !session.guest && <PollForm run={run} />}
      {!session.guest && view.speaker && <ShareForm session={session} run={run} />}
      {error && (
        <p className={hint("warn")} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

type FeatureInput = { on: boolean } | { question: string; options: string[]; multiple: boolean; anonymous: boolean } | { page: string; role: PageShareRole };
type RunFeature = (path: "captions" | "poll" | "page-share", body: FeatureInput, onSuccess?: () => void, onSettled?: () => void) => void;

function PollForm({ run }: { run: RunFeature }) {
  const t = useT();
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [multiple, setMultiple] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [sending, setSending] = useState(false);
  const filled = options.map((o) => o.trim()).filter(Boolean);
  return (
    <fieldset className={TOOL} disabled={sending}>
      <legend>{t("Umfrage", "Poll")}</legend>
      <form
        className="call-poll-form flex flex-col gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (sending || !question.trim() || filled.length < 2) return;
          setSending(true);
          run("poll", { question: question.trim(), options: filled, multiple, anonymous }, () => {
            setQuestion("");
            setOptions(["", ""]);
          }, () => setSending(false));
        }}
      >
        <input type="text" className={FIELD} value={question} maxLength={POLL_QUESTION_MAX} placeholder={t("Frage", "Question")} aria-label={t("Frage", "Question")} onChange={(e) => setQuestion(e.target.value)} />
        {options.map((o, i) => (
          <input
            key={i}
            type="text"
            className={FIELD}
            value={o}
            maxLength={POLL_OPTION_MAX}
            placeholder={t(`Antwort ${i + 1}`, `Answer ${i + 1}`)}
            aria-label={t(`Antwort ${i + 1}`, `Answer ${i + 1}`)}
            onChange={(e) => {
              const next = options.map((x, j) => (j === i ? e.target.value : x));
              // A new empty field once the last one is used.
              if (i === next.length - 1 && e.target.value && next.length < POLL_OPTIONS_MAX) next.push("");
              setOptions(next);
            }}
          />
        ))}
        <label className={CHECK}>
          <input type="checkbox" checked={multiple} onChange={(e) => setMultiple(e.target.checked)} /> {t("Mehrfachauswahl", "Multiple choice||several")}
        </label>
        <label className={CHECK}>
          <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} /> {t("Anonym (keine Namen gespeichert)", "Anonymous (no names stored)")}
        </label>
        <button type="submit" className="button compact" disabled={!question.trim() || filled.length < 2}>
          {t("Umfrage starten", "Start poll")}
        </button>
        <p className={hint("subtle")}>{t("Alle im Anruf stimmen ab, auch Gäste. Das Ergebnis kommt am Ende ins Protokoll des Meetings oder als Nachricht in die Unterhaltung.", "Everyone in the call votes, guests too. At the end the result goes into the meeting's minutes or as a message into the conversation.")}</p>
      </form>
    </fieldset>
  );
}

function ShareForm({ session, run }: { session: CallSession; run: RunFeature }) {
  const t = useT();
  const [q, setQ] = useState("");
  const [pages, setPages] = useState<Candidate[] | null>(null);
  const [page, setPage] = useState("");
  const [role, setRole] = useState<PageShareRole>("viewer");
  useSubscription(() => {
    let live = true;
    const current = /[#&]page=([0-9a-f-]{36})/.exec(location.hash)?.[1];
    const timer = window.setTimeout(() => {
      session
        .request<{ pages: Candidate[] }>("share-pages", { q, ...(!!current && { current }) })
        .then((r) => {
          if (!live) return;
          setPages(r.pages);
          // A search picks its first hit: the open page is always in the
          // list, so keeping the choice would never follow the search.
          if (q.trim()) setPage(r.pages.find((x) => !x.current)?.id ?? r.pages[0]?.id ?? "");
          else setPage((p) => (p && r.pages.some((x) => x.id === p) ? p : (r.pages[0]?.id ?? "")));
        })
        .catch(() => {
          if (!live) return;
          setPages([]);
          setPage("");
        });
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [q, session]);
  return (
    <fieldset className={TOOL}>
      <legend>
        <ShareFat size={14} aria-hidden /> {t("Seite freigeben", "Share a page")}
      </legend>
      <input type="text" className={FIELD} value={q} maxLength={100} placeholder={t("Seite suchen", "Search a page")} aria-label={t("Seite suchen", "Search a page")} onChange={(e) => setQ(e.target.value)} />
      <label className={DEVICE}>
        <span>{t("Seite", "Page")}</span>
        <select className={DEVICE_SELECT} value={page} onChange={(e) => setPage(e.target.value)} disabled={!pages?.length}>
          {!pages?.length && <option value="">{pages ? t("Keine Seite gefunden", "No page found") : t("Lädt …", "Loading …")}</option>}
          {pages?.map((p) => (
            <option key={p.id} value={p.id}>
              {(p.title || t("Ohne Titel", "Untitled")) + (p.current ? t(" (geöffnet)", " (open)") : "")}
            </option>
          ))}
        </select>
      </label>
      <label className={DEVICE}>
        <span>{t("Recht für alle im Anruf", "Right for everyone in the call")}</span>
        <select className={DEVICE_SELECT} value={role} onChange={(e) => setRole(PAGE_SHARE_ROLES.find((item) => item === e.target.value) ?? "viewer")}>
          <option value="viewer">{roleText(t, "viewer")}</option>
          <option value="commenter">{roleText(t, "commenter")}</option>
          <option value="editor">{roleText(t, "editor")}</option>
        </select>
      </label>
      <button type="button" className="button compact" disabled={!page} onClick={() => run("page-share", { page, role })}>
        <ShareFat size={14} aria-hidden /> {t("Freigeben", "Share")}
      </button>
      <p className={hint("subtle")}>{t("Alle im Anruf – auch Gäste – bekommen dieses Recht, solange sie im Anruf sind und die Freigabe läuft. Die Seite öffnet sich bei allen neben dem Anruf.", "Everyone in the call – guests too – gets this right while they are in the call and the share runs. The page opens beside the call for everyone.")}</p>
    </fieldset>
  );
}

// ---- The guest page ----

const quiet = () => () => {};
const RENEW_MS = 10 * 60_000;
// The token of the page shared in the call this guest is in, once its
// unlock is set (null: none, or not yet).
export function useGuestCallShare(): string | null {
  const active = useSyncExternalStore(subscribeActiveCall, activeCall, serverActiveCall);
  const session = active?.session ?? null;
  const share = useSyncExternalStore(
    session ? session.subscribe : quiet,
    () => {
      const view = session?.snapshot();
      if (view?.status !== "joined" || !view.call?.people.some((person) => person.id === view.self.id)) return null;
      return view.call.pageShare;
    },
    () => null,
  );
  const { token, rev } = share ?? {};
  const [ready, setReady] = useState<{ session: CallSession; token: string } | null>(null);
  useSubscription(() => {
    if (!token || rev === undefined || !session?.guest) return () => {};
    let latest = 0;
    const unlock = () => {
      const request = ++latest;
      session
        .request<{ token: string; rev: number }>("share-open", {})
        .then((opened) => {
          if (request !== latest) return;
          if (opened.token === token && opened.rev > rev) return;
          setReady(opened.token === token && opened.rev === rev ? { session, token } : null);
        })
        .catch(() => {
          if (request === latest) setReady(null);
        });
    };
    unlock();
    const timer = window.setInterval(unlock, RENEW_MS);
    return () => {
      latest++;
      window.clearInterval(timer);
    };
  }, [session, token, rev]);
  // The share ended (or another page): nothing until its unlock is set.
  if (ready && (ready.session !== session || ready.token !== token)) {
    setReady(null);
    return null;
  }
  return ready?.token ?? null;
}
