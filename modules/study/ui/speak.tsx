"use client";
// Reading a flashcard side aloud and its sound (#815), in the focus mode
// (./focus-core.tsx, itself loaded only when a session starts):
// - a speaker button per side reads it with the Web Speech API in the
//   side's language (modules/study/study-speech.ts); a second tap stops;
// - sound on a side (<audio> in its document): a replay button, and – with
//   the deck option – it plays by itself when the side is shown.
// The iPhone/iPad and Android apps show this page in their WebView, which
// has the same Web Speech API; there is no native speech bridge.
import { useState, useSyncExternalStore, type RefObject } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { SpeakerHigh, SpeakerSlash, ArrowClockwise } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { pickVoice } from "@/modules/study/study-speech";

const speechAvailable = () => globalThis.window !== undefined && "speechSynthesis" in window && globalThis.SpeechSynthesisUtterance !== undefined;

let current: SpeechSynthesisUtterance | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

// Stops whatever was read before.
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

function subscribeSpeech(update: () => void) {
  listeners.add(update);
  return () => { listeners.delete(update); };
}

// The <audio> elements of a side, once its document has rendered them.
function useAudios(holder: RefObject<HTMLElement | null>) {
  const [audios, setAudios] = useState<HTMLAudioElement[]>([]);
  useSubscription(() => {
    const el = holder.current;
    const read = () => {
      const list = el ? [...el.querySelectorAll("audio")] : [];
      setAudios((before) => (before.length === list.length && before.every((a, i) => a === list[i]) ? before : list));
    };
    read();
    const observer = new MutationObserver(read);
    if (el) observer.observe(el, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [holder]);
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
    const advance = () => next(i + 1);
    a.onended = advance;
    a.play().catch(() => {
      if (a.onended === advance) a.onended = null;
    });
  };
  next(0);
}

export function SideTools({
  text,
  lang,
  holder,
  autoplayAudio,
  label,
}: {
  text: string;
  lang: string;
  holder: RefObject<HTMLElement | null>;
  autoplayAudio: boolean;
  label: string;
}) {
  const t = useT();
  const speaking = useSyncExternalStore(subscribeSpeech, () => current?.text === text, () => false);
  const audios = useAudios(holder);
  const canSpeak = speechAvailable();
  useSubscription(() => {
    if (autoplayAudio && audios.length) playAll(audios);
    return () => audios.forEach((a) => a.pause());
  }, [audios, autoplayAudio]);
  if (!(canSpeak && text) && !audios.length) return null;
  return (
    <span className="inline-flex gap-1 float-right mt-0 mr-0 mb-1 ml-2">
      {canSpeak && text && (
        <button
          type="button"
          className="icon-button aria-pressed:text-primary"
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
