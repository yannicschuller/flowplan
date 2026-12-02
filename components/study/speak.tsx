"use client";
// Reading a flashcard side aloud and its sound (#815), in the focus mode
// (./focus-core.tsx, itself loaded only when a session starts):
// - a speaker button per side reads it with the Web Speech API in the
//   side's language (lib/study-speech.ts); a second tap stops;
// - sound on a side (<audio> in its document): a replay button, and – with
//   the deck option – it plays by itself when the side is shown.
// The iPhone/iPad and Android apps show this page in their WebView, which
// has the same Web Speech API; there is no native speech bridge.
import { useEffect, useState, type RefObject } from "react";
import { SpeakerHigh, SpeakerSlash, ArrowClockwise } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { pickVoice } from "@/lib/study-speech";

export const speechAvailable = () => typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";

let current: SpeechSynthesisUtterance | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

// Reads `text` in `lang` (stops whatever was read before).
export function speak(text: string, lang: string) {
  if (!speechAvailable() || !text.trim()) return;
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  const voice = pickVoice(synth.getVoices(), lang);
  if (voice) u.voice = voice;
  u.onend = u.onerror = () => {
    if (current === u) current = null;
    notify();
  };
  current = u;
  synth.speak(u);
  notify();
}
export function stopSpeaking() {
  if (!speechAvailable()) return;
  current = null;
  window.speechSynthesis.cancel();
  notify();
}

function useSpeaking(text: string) {
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => {
    const update = () => setSpeaking(!!current && current.text === text);
    listeners.add(update);
    update();
    return () => {
      listeners.delete(update);
    };
  }, [text]);
  return speaking;
}

// The <audio> elements of a side, once its document has rendered them.
function useAudios(holder: RefObject<HTMLElement | null>, key: string) {
  const [audios, setAudios] = useState<HTMLAudioElement[]>([]);
  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const read = () => {
      const list = [...el.querySelectorAll("audio")];
      setAudios((before) => (before.length === list.length && before.every((a, i) => a === list[i]) ? before : list));
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(el, { childList: true, subtree: true });
    const stop = setTimeout(() => observer.disconnect(), 5000);
    return () => {
      observer.disconnect();
      clearTimeout(stop);
    };
  }, [holder, key]);
  return audios;
}

// Plays the sounds of a side one after another from their start.
function playAll(audios: HTMLAudioElement[]) {
  audios.forEach((a) => {
    a.pause();
    a.currentTime = 0;
  });
  const next = (i: number) => {
    const a = audios[i];
    if (!a) return;
    a.onended = () => next(i + 1);
    void a.play().catch(() => undefined);
  };
  next(0);
}

export function SideTools({
  text,
  lang,
  holder,
  autoplayAudio,
  showKey,
  label,
}: {
  text: string;
  lang: string;
  holder: RefObject<HTMLElement | null>;
  autoplayAudio: boolean;
  // Changes whenever the side is shown anew (sound plays by itself again).
  showKey: string;
  label: string;
}) {
  const t = useT();
  const speaking = useSpeaking(text);
  const audios = useAudios(holder, showKey);
  const [canSpeak, setCanSpeak] = useState(false);
  useEffect(() => setCanSpeak(speechAvailable()), []);
  useEffect(() => {
    if (autoplayAudio && audios.length) playAll(audios);
    return () => audios.forEach((a) => a.pause());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audios, showKey]);
  if (!(canSpeak && text) && !audios.length) return null;
  return (
    <span className="study-speak">
      {canSpeak && text && (
        <button
          type="button"
          className="icon-button"
          aria-pressed={speaking}
          aria-label={speaking ? t("Vorlesen beenden", "Stop reading aloud") : t(`${label} vorlesen`, `Read ${label} aloud`)}
          title={speaking ? t("Vorlesen beenden", "Stop reading aloud") : t(`${label} vorlesen`, `Read ${label} aloud`)}
          onClick={() => (speaking ? stopSpeaking() : speak(text, lang))}
        >
          {speaking ? <SpeakerSlash size={18} /> : <SpeakerHigh size={18} />}
        </button>
      )}
      {audios.length > 0 && (
        <button type="button" className="icon-button" aria-label={t("Ton noch einmal abspielen", "Play the sound again")} title={t("Ton noch einmal abspielen", "Play the sound again")} onClick={() => playAll(audios)}>
          <ArrowClockwise size={18} />
        </button>
      )}
    </span>
  );
}
