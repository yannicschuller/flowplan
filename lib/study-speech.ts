// Reading flashcards aloud (#815): what is read of a side and in which
// language. Pure and client-safe; the browser part (Web Speech API) is
// components/study/speak.tsx. The iPhone/iPad and Android apps show the web
// app, whose WebView offers the same API – there is no native bridge for
// speech (lib/native-app.ts).
import { parseClozeText } from "./study-cloze";
import { toPlain } from "./inline-markdown";
import type { DeckOptions } from "./study-schema";

export type SpeechSide = { text: string; formatted?: boolean; cloze?: { n: number; reveal: boolean } } | { html: string };

// The text of a side as it is read: inline formatting dropped, the gaps of
// the card asked as "…" (or their hint) until revealed. A document side
// needs the page's text (`htmlText`, the browser's DOM).
export function speechText(side: SpeechSide, htmlText: (html: string) => string = () => ""): string {
  if ("html" in side) return clean(htmlText(side.html));
  const plain = (s: string) => (side.formatted ? toPlain(s) : s);
  if (!side.cloze) return clean(plain(side.text));
  const { n, reveal } = side.cloze;
  const text = parseClozeText(side.text)
    .map((s) => (s.type === "text" ? plain(s.text) : s.n !== n || reveal ? plain(s.answer) : s.hint || "…"))
    .join("");
  return clean(text);
}
const clean = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 4000);

// The language a side is read in: the deck's (or the person's) for that
// side, else the interface language.
export function speechLang(options: Pick<DeckOptions, "speakFront" | "speakBack"> | undefined, side: "front" | "back", fallback: string) {
  const own = side === "front" ? options?.speakFront : options?.speakBack;
  return own || fallback;
}

// Whether a side is read by itself when it is shown ("front": the question,
// "back": the answer once revealed).
export const speaksAuto = (options: Pick<DeckOptions, "speakAuto"> | undefined, side: "front" | "back") =>
  !!options && (options.speakAuto === "both" || options.speakAuto === side);

// The voice for a language: the same tag, else the same language, the
// device's default one first.
export function pickVoice<V extends { lang: string; default?: boolean }>(voices: readonly V[], lang: string): V | null {
  const want = lang.toLowerCase().replace(/_/g, "-");
  const base = want.split("-")[0];
  const norm = (v: V) => v.lang.toLowerCase().replace(/_/g, "-");
  const byDefault = (list: V[]) => list.find((v) => v.default) ?? list[0] ?? null;
  return byDefault(voices.filter((v) => norm(v) === want)) ?? byDefault(voices.filter((v) => norm(v).split("-")[0] === base));
}
