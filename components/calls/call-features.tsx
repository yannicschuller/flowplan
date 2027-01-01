"use client";
// The in-call features with server state (calls package, lib/calls/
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
//                     "Personen" tab (components/calls/call-people.tsx).
//   useGuestCallShare the guest page's view of a shared page: the unlock of
//                     the call-scoped link, renewed while in the call.
//
// While captions are on, the device recognises its own microphone where the
// app around the page can (#1481, components/calls/device-captions.ts);
// otherwise the browser sends short chunks of it (only when something was
// said) to the own server – never in an encrypted space. Nothing is kept
// here either. No inline styles (app/call-features.css).
import { useOnce } from "../use-once";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, ClosedCaptioning, Microphone, ShareFat, Stop, VideoCamera, X } from "@phosphor-icons/react";
import { POLL_OPTION_MAX, POLL_OPTIONS_MAX, POLL_QUESTION_MAX, type PageShareRole } from "@/lib/calls/feature-rules";
import { pageLocationHash } from "@/lib/page-location";
import { chunkStep, newChunk, rms } from "@/lib/calls/caption-chunker";
import { useT } from "../i18n";
import { Select } from "../select";
import { activeCall, serverActiveCall, subscribeActiveCall } from "./call-store";
import type { CallSession, SessionView } from "./call-session";
import { CaptionNotes, captionHint, CaptionTools } from "./caption-status";
import { captionsNow, captionsPossible, captionText, useDeviceCaptions } from "./device-captions";
import "@/app/call-features.css";

type T = ReturnType<typeof useT>;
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
  } catch {}
}

export function roleText(t: T, role: PageShareRole) {
  return role === "editor" ? t("Bearbeiten", "Edit") : role === "commenter" ? t("Kommentieren", "Comment") : t("Lesen", "Read");
}

// ---- What everyone sees ----

export function CallFeatures({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [hidden, setHidden] = useState(() => readFlag(HIDDEN_KEY, false));
  const call = view.call;
  const latest = useRef(call);
  latest.current = call;
  // One after the other: decrypting keeps the lines' order.
  const reading = useRef({ queue: Promise.resolve(), seen: new Set<string>() });
  useEffect(
    () =>
      session.onEvent((data) => {
        if (data.type === "caption") {
          const { seen } = reading.current;
          reading.current.queue = reading.current.queue.then(async () => {
            const text = await captionText(latest.current, data, seen);
            if (!text) return;
            const line: Caption = { id: Math.random().toString(36).slice(2), from: String(data.from), name: String(data.name || ""), text, at: Date.now() };
            setCaptions((list) => [...list.filter((c) => c.at > Date.now() - CAPTION_SHOW_MS), line].slice(-CAPTION_LINES));
          });
        } else if (data.type === "ask" && (data.what === "mic" || data.what === "cam")) setAsk({ what: data.what, by: String(data.by || ""), at: Date.now() });
      }),
    [session],
  );
  // Old lines fade out.
  useEffect(() => {
    if (!captions.length) return;
    const timer = window.setTimeout(() => setCaptions((list) => list.filter((c) => c.at > Date.now() - CAPTION_SHOW_MS)), CAPTION_SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [captions]);
  const by = captionsNow(call)?.by;
  const on = by !== undefined;
  // Locked: no decrypted line stays on the screen.
  useEffect(() => {
    const clear = () => latest.current?.captionInfo?.encrypted && setCaptions([]);
    window.addEventListener("flowplan:e2ee-locked", clear);
    return () => window.removeEventListener("flowplan:e2ee-locked", clear);
  }, []);
  // Already on (switched on meanwhile): the request is answered.
  const answered = ask && ((ask.what === "mic" && view.mic) || (ask.what === "cam" && view.cam));
  return (
    <>
      {on && (
        <section className="call-captions-bar" role="status" aria-label={t("Untertitel", "Captions")}>
          <p>
            <ClosedCaptioning size={16} aria-hidden /> <strong>{t("Untertitel an", "Captions on")}</strong>
            <span className="subtle">{t(` · eingeschaltet von ${by}`, ` · switched on by ${by}`)}</span>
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
        <ol className="call-captions" aria-live="polite" aria-label={t("Untertitel", "Captions")}>
          {captions.map((c) => (
            <li key={c.id}>
              <strong>{c.name}:</strong> <span>{c.text}</span>
            </li>
          ))}
        </ol>
      )}
      {ask && !answered && (
        <section className="call-consent call-ask" role="alert" aria-label={ask.what === "mic" ? t("Bitte Mikrofon einschalten", "Please switch on your microphone") : t("Bitte Kamera einschalten", "Please switch on your camera")}>
          <p>
            {ask.what === "mic" ? <Microphone size={16} aria-hidden /> : <VideoCamera size={16} aria-hidden />}{" "}
            {ask.what === "mic" ? t(`${ask.by} bittet dich, dein Mikrofon einzuschalten.`, `${ask.by} asks you to switch on your microphone.`) : t(`${ask.by} bittet dich, deine Kamera einzuschalten.`, `${ask.by} asks you to switch on your camera.`)}
          </p>
          <div className="call-consent-actions">
            <button
              type="button"
              className="button compact primary"
              onClick={() => {
                const what = ask.what;
                setAsk(null);
                if (what === "mic" && !view.mic) void session.toggleMic();
                if (what === "cam" && !view.cam) void session.toggleCam();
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
// (lib/calls/caption-chunker.ts). The next chunk's recorder starts before
// the last one stops, so no word falls between two chunks.
const TICK_MS = 50;
const CAPTION_MAX_BYTES = 32 * 1024;
function useCaptionRecorder(session: CallSession, active: boolean) {
  useEffect(() => {
    if (!active || typeof MediaRecorder === "undefined") return;
    let stopped = false;
    let context: AudioContext | null = null;
    const mime = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported?.(m)) ?? "";
    const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
    type Take = { recorder: MediaRecorder; chunks: Blob[]; done: Promise<unknown> };
    function record(stream: MediaStream): Take | null {
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 24_000 });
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
      void session.request("caption", { audio, mime: type.replace(/\s+/g, ""), age: Math.max(0, Date.now() - ended) }).catch(() => {});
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
          void finish(take, next.step === "send");
          if (!following) return;
          take = following;
          state = newChunk(state.speaking);
        }
        void finish(take, false);
        source?.disconnect();
      }
    }
    void loop();
    return () => {
      stopped = true;
      void context?.close().catch(() => {});
    };
  }, [session, active]);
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
    <section className="call-polls" aria-label={t("Umfragen", "Polls")}>
      {polls.map((p) => {
        const voted = mine[p.id];
        const choice = picked[p.id] ?? voted ?? [];
        const showResult = p.closed || !!voted;
        return (
          <form
            key={p.id}
            className="call-poll"
            aria-label={p.question}
            onSubmit={(e) => {
              e.preventDefault();
              if (!choice.length) return;
              setError(null);
              void session
                .request<{ choices: number[] }>("poll-vote", { poll: p.id, choices: choice })
                .then((r) => setMine((m) => ({ ...m, [p.id]: r.choices })))
                .catch((err) => setError((err as Error).message));
            }}
          >
            <p className="call-poll-question">
              <strong>{p.question}</strong>
              <span className="subtle">
                {[p.closed ? t("beendet", "ended") : null, p.anonymous ? t("anonym", "anonymous") : null, p.multiple ? t("Mehrfachauswahl", "multiple choice") : null, p.voters === 1 ? t("1 Stimme", "1 vote") : t(`${p.voters} Stimmen`, `${p.voters} votes`)].filter(Boolean).join(" · ")}
              </span>
            </p>
            <ul>
              {p.options.map((o, i) => {
                const share = p.voters ? Math.round((o.votes / p.voters) * 100) : 0;
                return (
                  <li key={i}>
                    {!p.closed && (
                      <label className="call-check">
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
                      <span className="call-poll-result">
                        <progress max={100} value={share} aria-label={t(`${o.text}: ${share} %`, `${o.text}: ${share} %`)} />
                        <small>
                          {o.votes} · {share} %{o.voters?.length ? ` · ${o.voters.join(", ")}` : ""}
                        </small>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="call-consent-actions">
              {!p.closed && (
                <button type="submit" className="button compact primary" disabled={!choice.length}>
                  {voted ? t("Stimme ändern", "Change vote") : t("Abstimmen", "Vote")}
                </button>
              )}
              {!p.closed && view.moderator && !session.guest && (
                <button type="button" className="button compact" onClick={() => void session.request("poll-close", { poll: p.id }).catch((err) => setError((err as Error).message))}>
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
        <p className="call-hint warn" role="alert">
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
  useEffect(() => {
    if (!key || session.guest || !follow || opened.current === key) return;
    opened.current = key;
    open();
  }, [key, follow, open, session.guest]);
  if (!share) return null;
  const mayStop = !session.guest && (share.byId === view.self.id || view.moderator);
  const title = share.title || t("Ohne Titel", "Untitled");
  return (
    <section className="call-share-banner" role="status" aria-label={t("Freigegebene Seite", "Shared page")}>
      <p>
        <ShareFat size={16} aria-hidden /> {t(`${share.by ?? "Jemand"} teilt „${title}“`, `${share.by ?? "Someone"} shares “${title}”`)}
        <span className="subtle"> · {roleText(t, share.role)}</span>
      </p>
      {session.guest ? (
        <p className="call-hint subtle">{share.token ? t("Die Seite ist neben dem Anruf geöffnet.", "The page is open beside the call.") : t("Diese Seite ist für Gäste nicht freigegeben.", "This page isn't shared with guests.")}</p>
      ) : (
        <div className="call-consent-actions">
          <button type="button" className="button compact primary" onClick={open}>
            {t("Öffnen", "Open")}
          </button>
          <label className="call-check">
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
            <button type="button" className="button compact" onClick={() => void session.request("page-share-stop", {}).catch(() => {})}>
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
  const run = (path: string, body: Record<string, unknown>) =>
    session
      .request(path, body)
      .then(() => setError(null))
      .catch((e) => setError((e as Error).message));
  return (
    <section className="call-tools call-feature-tools" aria-label={t("Untertitel, Umfragen und Freigaben", "Captions, polls and sharing")}>
      <fieldset className="call-tool">
        <legend>
          <ClosedCaptioning size={14} aria-hidden /> {t("Untertitel", "Captions")}
        </legend>
        <label className="call-check">
          <input type="checkbox" checked={!!captionsNow(call)} disabled={!captionsPossible(call) && !captionsNow(call)} onChange={(e) => void run("captions", { on: e.target.checked })} /> {t("Live-Untertitel für alle", "Live captions for everyone")}
        </label>
        <p className="call-hint subtle">{captionHint(t, view)}</p>
        <CaptionTools view={view} />
      </fieldset>
      {view.moderator && !session.guest && <PollForm run={run} />}
      {!session.guest && view.speaker && <ShareForm session={session} run={run} />}
      {error && (
        <p className="call-hint warn" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

function PollForm({ run }: { run: (path: string, body: Record<string, unknown>) => Promise<void> }) {
  const t = useT();
  const [question, setQuestion] = useState("");
  const starting = useOnce();
  const [options, setOptions] = useState(["", ""]);
  const [multiple, setMultiple] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const filled = options.map((o) => o.trim()).filter(Boolean);
  return (
    <fieldset className="call-tool">
      <legend>{t("Umfrage", "Poll")}</legend>
      <form
        className="call-poll-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!question.trim() || filled.length < 2) return;
          void starting.run(() =>
            run("poll", { question: question.trim(), options: filled, multiple, anonymous }).then(() => {
              setQuestion("");
              setOptions(["", ""]);
            }),
          );
        }}
      >
        <input type="text" value={question} maxLength={POLL_QUESTION_MAX} placeholder={t("Frage", "Question")} aria-label={t("Frage", "Question")} onChange={(e) => setQuestion(e.target.value)} />
        {options.map((o, i) => (
          <input
            key={i}
            type="text"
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
        <label className="call-check">
          <input type="checkbox" checked={multiple} onChange={(e) => setMultiple(e.target.checked)} /> {t("Mehrfachauswahl", "Multiple choice||several")}
        </label>
        <label className="call-check">
          <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} /> {t("Anonym (keine Namen gespeichert)", "Anonymous (no names stored)")}
        </label>
        <button type="submit" className="button compact" disabled={starting.busy || !question.trim() || filled.length < 2}>
          {t("Umfrage starten", "Start poll")}
        </button>
        <p className="call-hint subtle">{t("Alle im Anruf stimmen ab, auch Gäste. Das Ergebnis kommt am Ende ins Protokoll des Meetings oder als Nachricht in die Unterhaltung.", "Everyone in the call votes, guests too. At the end the result goes into the meeting's minutes or as a message into the conversation.")}</p>
      </form>
    </fieldset>
  );
}

function ShareForm({ session, run }: { session: CallSession; run: (path: string, body: Record<string, unknown>) => Promise<void> }) {
  const t = useT();
  const [q, setQ] = useState("");
  const [pages, setPages] = useState<Candidate[] | null>(null);
  const [page, setPage] = useState("");
  const [role, setRole] = useState<PageShareRole>("viewer");
  useEffect(() => {
    let live = true;
    const current = /[#&]page=([0-9a-f-]{36})/.exec(location.hash)?.[1];
    const timer = window.setTimeout(() => {
      void session
        .request<{ pages: Candidate[] }>("share-pages", { q, ...(current ? { current } : {}) })
        .then((r) => {
          if (!live) return;
          setPages(r.pages);
          // A search picks its first hit: the open page is always in the
          // list, so keeping the choice would never follow the search.
          if (q.trim()) setPage(r.pages.find((x) => !x.current)?.id ?? r.pages[0]?.id ?? "");
          else setPage((p) => (p && r.pages.some((x) => x.id === p) ? p : (r.pages[0]?.id ?? "")));
        })
        .catch(() => live && setPages([]));
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [q, session]);
  return (
    <fieldset className="call-tool">
      <legend>
        <ShareFat size={14} aria-hidden /> {t("Seite freigeben", "Share a page")}
      </legend>
      <input type="text" value={q} maxLength={100} placeholder={t("Seite suchen", "Search a page")} aria-label={t("Seite suchen", "Search a page")} onChange={(e) => setQ(e.target.value)} />
      <label className="call-device">
        <span>{t("Seite", "Page")}</span>
        <Select value={page} onChange={(e) => setPage(e.target.value)} disabled={!pages?.length}>
          {!pages?.length && <option value="">{pages ? t("Keine Seite gefunden", "No page found") : t("Wird geladen …", "Loading …")}</option>}
          {pages?.map((p) => (
            <option key={p.id} value={p.id}>
              {(p.title || t("Ohne Titel", "Untitled")) + (p.current ? t(" (geöffnet)", " (open)") : "")}
            </option>
          ))}
        </Select>
      </label>
      <label className="call-device">
        <span>{t("Recht für alle im Anruf", "Right for everyone in the call")}</span>
        <Select value={role} onChange={(e) => setRole(e.target.value as PageShareRole)}>
          <option value="viewer">{roleText(t, "viewer")}</option>
          <option value="commenter">{roleText(t, "commenter")}</option>
          <option value="editor">{roleText(t, "editor")}</option>
        </Select>
      </label>
      <button type="button" className="button compact" disabled={!page} onClick={() => void run("page-share", { page, role })}>
        <ShareFat size={14} aria-hidden /> {t("Freigeben", "Share")}
      </button>
      <p className="call-hint subtle">{t("Alle im Anruf – auch Gäste – bekommen dieses Recht, solange sie im Anruf sind und die Freigabe läuft. Die Seite öffnet sich bei allen neben dem Anruf.", "Everyone in the call – guests too – gets this right while they are in the call and the share runs. The page opens beside the call for everyone.")}</p>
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
  const key = useSyncExternalStore(
    session ? session.subscribe : quiet,
    () => {
      const v = session?.snapshot();
      const s = v?.status === "joined" ? v.call?.pageShare : null;
      return s?.token ? `${s.token}:${s.rev}` : "";
    },
    () => "",
  );
  const [ready, setReady] = useState<string | null>(null);
  useEffect(() => {
    if (!key || !session?.guest) return;
    const token = key.split(":")[0];
    let live = true;
    const unlock = () =>
      session
        .request<{ token: string }>("share-open", {})
        .then(() => live && setReady(token))
        .catch(() => live && setReady(null));
    void unlock();
    const timer = window.setInterval(() => void unlock(), RENEW_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [key, session]);
  // The share ended (or another page): nothing until its unlock is set.
  return key && ready && key.startsWith(`${ready}:`) ? ready : null;
}
