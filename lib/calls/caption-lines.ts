// From what a device recognises to caption lines (#1481) – pure, so it runs
// in the browser (components/calls/device-captions.ts) and in the tests.
//
// A recogniser changes its guess while someone speaks ("partial") and
// settles it at a pause ("final"), which can take a minute of speech without
// one. Captions through the server come every 1.5 to 3 seconds; so that both
// look the same, a line goes out
//   at a final result            whatever was not sent yet;
//   after LINE_MS of speech      the partial result without its last HOLD
//                                words, which the recogniser may still change;
//   after QUIET_MS unchanged     all of it: a pause the recogniser has not
//                                settled yet.
// Sent words are counted, not compared: a word corrected after it was sent
// stays as it was. Only finished lines leave the device, so older clients,
// which know nothing of partial results, show them right.
export const CAPTION_TEXT_MAX = 500;
export const LINES = { LINE_MS: 3000, QUIET_MS: 1500, HOLD: 2 } as const;

// One line of plain text: no line breaks, control characters or marks that
// turn the writing direction of what follows.
export const cleanCaption = (text: string) =>
  text
    .replace(/[\p{Cc}\u2028\u2029]+/gu, " ")
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, CAPTION_TEXT_MAX)
    .trim();

// Words with their place in the text; a character each in scripts written
// without spaces.
const WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]\p{M}*|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]+/gu;
type Word = { text: string; at: number; end: number };
export const words = (text: string): Word[] => [...text.matchAll(WORD)].map((m) => ({ text: m[0], at: m.index, end: m.index + m[0].length }));
const plain = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

// A long text in lines of at most `max` characters, cut between words.
export function splitCaption(text: string, max = CAPTION_TEXT_MAX): string[] {
  const out: string[] = [];
  let rest = text.replace(/\s+/g, " ").trim();
  while (rest.length > max) {
    let cut = 0;
    for (const w of words(rest)) {
      if (w.end > max) break;
      cut = w.end;
    }
    // A single word longer than a line; never through a surrogate pair.
    if (!cut) cut = /[\ud800-\udbff]/.test(rest[max - 1]) ? max - 1 : max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

export class CaptionLines {
  // Words of the current utterance that went out, and the last of them.
  private sent = 0;
  private last = "";
  private text = "";
  // Since when there is something not sent, and when the text last changed.
  private since = -1;
  private changed = 0;

  // Where the unsent part begins: after the words sent – or a little beside,
  // when the recogniser joined or split a word before it ("25" for "twenty
  // five"): at the nearest place that follows the last word sent.
  private from(list: Word[]) {
    if (!this.sent) return 0;
    for (const shift of [0, -1, 1, -2, 2]) {
      const i = this.sent + shift;
      if (i > 0 && i <= list.length && plain(list[i - 1].text) === this.last) return i;
    }
    return Math.min(this.sent, list.length);
  }
  private take(list: Word[], from: number, to: number) {
    if (to <= from) return [];
    const line = this.text.slice(list[from].at, list[to - 1].end);
    this.sent = to;
    this.last = plain(list[to - 1].text);
    return splitCaption(line);
  }

  partial(text: string, now: number): string[] {
    if (text !== this.text) {
      this.text = text;
      this.changed = now;
    }
    return this.tick(now);
  }
  // Also called every now and then: a partial result that stays the same.
  tick(now: number): string[] {
    const list = words(this.text);
    const from = this.from(list);
    if (from >= list.length) {
      this.since = -1;
      return [];
    }
    if (this.since < 0) this.since = now;
    const quiet = now - this.changed >= LINES.QUIET_MS;
    if (!quiet && now - this.since < LINES.LINE_MS) return [];
    const to = quiet ? list.length : list.length - LINES.HOLD;
    const out = this.take(list, from, to);
    if (out.length) this.since = to < list.length ? now : -1;
    return out;
  }
  // The utterance is settled; the next result begins a new one.
  final(text: string): string[] {
    this.text = text;
    const list = words(text);
    const out = this.take(list, this.from(list), list.length);
    this.reset();
    return out;
  }
  // What is left when the recognition ends without settling it.
  flush(): string[] {
    return this.final(this.text);
  }
  private reset() {
    this.sent = 0;
    this.last = "";
    this.text = "";
    this.since = -1;
    this.changed = 0;
  }
}
