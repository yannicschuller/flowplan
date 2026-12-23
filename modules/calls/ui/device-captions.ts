"use client";
// The speaker's side of live captions recognised on this device (#1481):
// which way this tab's captions take (modules/calls/caption-path.ts), the
// recognition through the app's bridge (modules/ui/native-speech.ts), its lines
// (modules/calls/caption-lines.ts) to the call – in an encrypted space encrypted
// with the space's key first (modules/auth/ui/e2ee-store.ts) – and the reading of
// encrypted lines. While the device recognises, no sound goes to the server;
// the sound's own way is modules/calls/ui/call-features.tsx.
import { useRef, useState, useSyncExternalStore } from "react";
import { z } from "zod";
import { CaptionLines, cleanCaption } from "@/modules/calls/caption-lines";
import { captionPath, FailureCount, SILENT_MS, type CaptionPath } from "@/modules/calls/caption-path";
import { CHUNKER } from "@/modules/calls/caption-chunker";
import type { CallView } from "@/modules/calls/store";
import { checkSpeech, chosenSpeechLanguage, listen, serverSpeechState, speechLanguage, speechState, subscribeSpeech, type Listening, type SpeechLanguage } from "@/modules/ui/native-speech";
import { PAGE_LOCALE } from "@/modules/i18n/locale-tag";
import { decryptCaption, encryptCaption, loadIdentity, openSpace, stayUnlocked, useE2ee } from "@/modules/auth/ui/e2ee-store";
import { ApiError } from "@/modules/ui/ui/ui";
import { useSubscription } from "@/modules/ui/ui/effects";
import type { CallSession, SessionView } from "./call-session";

// The captions as they are on in this call, whichever kind of space.
export const captionsNow = (call: CallView | null) => (call ? (call.captionInfo?.encrypted ? call.captionInfo.encrypted.captions : call.captions) : null);
export const captionsPossible = (call: CallView) => (call.captionInfo?.encrypted ? call.captionInfo.encrypted.available : call.captionsAvailable);

// ---- What the call screen shows of it ----

export type CaptionKey = "open" | "locked" | "missing" | null;
export type OwnCaptions = CaptionPath & {
  // An app that can recognise speech is around this page at all.
  bridge: boolean;
  key: CaptionKey;
  language: SpeechLanguage | null;
  languages: SpeechLanguage[];
};
const NO_LANGUAGES: SpeechLanguage[] = [];
const checkFailed = () => console.warn("Speech recognition check failed");
const stopFailed = () => console.warn("Speech recognition did not stop cleanly");
const NONE: OwnCaptions = { path: null, block: "checking", bridge: false, key: null, language: null, languages: NO_LANGUAGES };
let own = NONE;
const listeners = new Set<() => void>();
let retry: () => void = () => {};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const useOwnCaptions = () => useSyncExternalStore(subscribe, () => own, () => NONE);
// "Erneut versuchen" after the device's recognition was given up.
export const retryDeviceCaptions = () => retry();

// ---- The key of an encrypted space ----

// The person's keys, for a call in an encrypted space; tells when they are locked.
function watchIdentity(userId: string | null, onLocked: () => void) {
  window.addEventListener("flowplan:e2ee-locked", onLocked);
  if (userId) loadIdentity(userId).catch(() => console.warn("Encryption identity unavailable"));
  return () => window.removeEventListener("flowplan:e2ee-locked", onLocked);
}
function watchSpaceKey(spaceId: string, onAnswer: (open: boolean) => void) {
  let live = true;
  openSpace(spaceId)
    .then((space) => live && onAnswer(!!space))
    .catch(() => live && onAnswer(false));
  return () => {
    live = false;
  };
}
function useCaptionKey(view: SessionView, session: CallSession): CaptionKey {
  const e2ee = useE2ee();
  const encrypted = view.call?.captionInfo?.encrypted ?? null;
  const spaceId = encrypted?.spaceId ?? null;
  const mine = !!encrypted && !!spaceId && !session.guest;
  const [opened, setOpened] = useState<{ space: string; revision: number; open: boolean } | null>(null);
  const userId = mine ? view.self.id : null;
  useSubscription(() => watchIdentity(userId, () => setOpened(null)), [userId]);
  // A new revision (a renewed key) asks again; until then the last answer counts.
  const revision = e2ee.revision;
  useSubscription(() => {
    if (!mine || !spaceId || !e2ee.unlocked) return () => {};
    return watchSpaceKey(spaceId, (open) => setOpened({ space: spaceId, revision, open }));
  }, [mine, spaceId, e2ee.unlocked, revision]);
  // The call keeps its space open, whoever only listens as well.
  const holds = mine && view.status === "joined" && e2ee.unlocked;
  useSubscription(() => (holds ? stayUnlocked() : () => {}), [holds]);
  if (!encrypted) return null;
  if (!mine || e2ee.identity === null) return "missing";
  if (!e2ee.unlocked || opened?.space !== spaceId) return "locked";
  return opened.open ? "open" : "missing";
}

// ---- This tab's way, and its captions ----

function watchSpeech(inFront: () => void) {
  checkSpeech().catch(checkFailed);
  // Back from the system's settings: a permission may have changed.
  const again = () => {
    if (document.visibilityState !== "visible") return;
    checkSpeech(true).catch(checkFailed);
    // In front again: what ended with that starts anew.
    inFront();
  };
  document.addEventListener("visibilitychange", again);
  return () => document.removeEventListener("visibilitychange", again);
}
const POLL_MS = 250;
// Lines waiting for a slow connection: more than this and new ones are dropped.
const MAX_WAITING = 8;

// Mounted once per call (CaptionSender): works out this device's way, tells
// the call whether it recognises speech, and recognises while `on` (captions
// on, microphone on, this device speaks for its person). Answers the way.
export function useDeviceCaptions(view: SessionView, session: CallSession, on: boolean): OwnCaptions["path"] {
  const speech = useSyncExternalStore(subscribeSpeech, speechState, serverSpeechState);
  const chosen = useSyncExternalStore(subscribeSpeech, chosenSpeechLanguage, () => null);
  const key = useCaptionKey(view, session);
  const joined = view.status === "joined";
  const call = view.call;
  const [attempt, setAttempt] = useState(0);
  // The try the recognition was given up in ("Erneut versuchen" starts the next).
  const [failedAttempt, setFailedAttempt] = useState(-1);
  const failed = failedAttempt === attempt;
  const failures = useRef(new FailureCount());
  // Given up because the app was in the background (or a phone call came).
  const interrupted = useRef(false);

  useSubscription(() => (joined ? watchSpeech(() => interrupted.current && retry()) : () => {}), [joined]);

  const languages = speech.availability?.languages ?? NO_LANGUAGES;
  const language = typeof navigator === "undefined" ? null : speechLanguage(languages, chosen, PAGE_LOCALE, navigator.languages);
  const server = !!call?.captionInfo?.server;
  const { path, block } = captionPath({ server, key, checked: speech.checked, speech: speech.availability, language, failed });

  // For the call screen's notes and tools.
  const tag = language?.tag ?? "";
  useSubscription(() => {
    own = { path, block, key, bridge: speech.bridge, language, languages };
    for (const listener of Array.from(listeners)) listener();
    return () => {
      own = NONE;
    };
  }, [path, block, key, speech.bridge, language, languages]);
  useSubscription(() => {
    retry = () => {
      interrupted.current = false;
      failures.current.reset();
      setAttempt((n) => n + 1);
    };
    return () => {
      retry = () => {};
    };
  }, []);

  // The others see who gives captions; the server lets them be switched on.
  const speaks = path === "device" && !view.added;
  useSubscription(() => {
    if (!joined || !speaks) return () => {};
    const tell = (on: boolean) => {
      session.setSpeech(on).catch(() => console.warn("Call media state could not be sent"));
    };
    tell(true);
    return () => tell(false);
  }, [joined, speaks, session]);

  const callId = call?.id ?? "";
  const spaceId = call?.captionInfo?.encrypted?.spaceId ?? null;
  const active = on && path === "device";
  const audio = speech.availability?.audio ?? "app";
  useSubscription(() => {
    if (!active || !tag) return () => {};
    let over = false;
    let listening: Listening | null = null;
    let track: MediaStreamTrack | null = null;
    let resume = 0;
    // Speech since the recogniser last said anything.
    let unheard = 0;
    const lines = new CaptionLines();
    let waiting = 0;
    let queue: Promise<unknown> = Promise.resolve();
    // One after the other, so the lines keep their order.
    const send = (texts: string[]) => {
      for (const line of texts.map(cleanCaption)) {
        if (!line || waiting >= MAX_WAITING) continue;
        waiting++;
        queue = queue
          .then(() => sendCaption(session, callId, spaceId, line))
          .catch(() => console.warn("Call captions unavailable"))
          .finally(() => waiting--);
      }
    };
    const begin = (next: MediaStreamTrack) => {
      track = next;
      unheard = 0;
      const own: Listening = listen({
        track: next,
        language: tag,
        purpose: "captions",
        audio,
        onPartial: (text) => {
          unheard = 0;
          send(lines.partial(text, Date.now()));
        },
        onFinal: (text) => {
          unheard = 0;
          send(lines.final(text));
        },
        onLevel: (level, ms) => {
          if (level > CHUNKER.SPEECH_ON) unheard += ms;
        },
        onError: (code) => {
          // One stopped before does not end the one that listens now.
          const current = listening === own;
          if (current) listening = null;
          send(lines.flush());
          if (over || !current) return;
          // What it could not do may be known now (permission, language).
          checkSpeech(true).catch(checkFailed);
          if (failures.current.again(code, Date.now())) resume = Date.now() + 1000;
          else {
            interrupted.current = code === "interrupted";
            setFailedAttempt(attempt);
          }
        },
      });
      listening = own;
    };
    const poll = window.setInterval(() => {
      const now = Date.now();
      send(lines.tick(now));
      const current = session.micTrack();
      const live = current?.readyState === "live" ? current : null;
      // Another microphone was chosen: a new start with that one.
      if (listening && live !== track) {
        listening.stop().catch(stopFailed);
        listening = null;
      }
      if (!listening && live && now >= resume) begin(live);
      // It hears speech and says nothing: the server takes over.
      if (listening && server && unheard > SILENT_MS) {
        listening.cancel();
        listening = null;
        setFailedAttempt(attempt);
      }
    }, POLL_MS);
    const first = session.micTrack();
    if (first?.readyState === "live") begin(first);
    return () => {
      over = true;
      window.clearInterval(poll);
      // Muted or switched off: what was said before still counts.
      listening?.stop().catch(stopFailed);
    };
  }, [active, tag, attempt, callId, spaceId, audio, server, session]);
  return path;
}

async function sendCaption(session: CallSession, callId: string, spaceId: string | null, text: string) {
  if (!spaceId) {
    await session.request("caption", { text });
    return;
  }
  const send = async (fresh: boolean) => {
    const id = crypto.randomUUID();
    await session.request("caption", { id, cipher: await encryptCaption(spaceId, callId, id, text, fresh) });
  };
  try {
    await send(false);
  } catch (error) {
    // The space's key was renewed meanwhile: once more with the current one.
    if (!(error instanceof ApiError) || error.status !== 409) throw error;
    await send(true);
  }
}

// ---- Reading ----

// The text of a "caption" event: plain, or decrypted with the space's key;
// null when this tab cannot read it, or was shown it already (`seen`).
const plainLine = z.object({ text: z.string() });
const cipherLine = z.object({ from: z.string(), id: z.string(), cipher: z.string() });
export async function captionText(call: CallView | null, data: { id?: unknown; from?: unknown; text?: unknown; cipher?: unknown }, seen: Set<string>): Promise<string | null> {
  const encrypted = call?.captionInfo?.encrypted;
  if (!encrypted) return cleanCaption(plainLine.safeParse(data).data?.text ?? "") || null;
  const line = cipherLine.safeParse(data).data;
  if (!encrypted.spaceId || !line) return null;
  const { from, id, cipher } = line;
  if (seen.has(id)) return null;
  try {
    const text = cleanCaption(await decryptCaption(encrypted.spaceId, call.id, from, id, cipher));
    seen.add(id);
    return text;
  } catch {
    return null;
  }
}
