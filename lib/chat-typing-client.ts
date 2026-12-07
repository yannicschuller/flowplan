// "Olga schreibt …" (#951, lib/chat-typing.ts) in the tab – the pure parts,
// for components/chat/typing.tsx and the tests: when the writing tab tells
// the server, how long a word of someone else's counts, and the line.

// The server's numbers (lib/chat-typing.ts), repeated here so the browser
// does not load the server module.
export const TYPING_EVERY_MS = 3_000;
export const TYPING_TTL_MS = 6_000;

// The writing side: "start" at most every TYPING_EVERY_MS while the field
// has text and changes, "stop" once when it is sent, emptied or left – and
// only when a start went out within the TTL (else there is nothing to end).
export class TypingThrottle {
  private sent = -Infinity;
  constructor(private readonly every = TYPING_EVERY_MS, private readonly ttl = TYPING_TTL_MS) {}
  next(active: boolean, now: number): "start" | "stop" | null {
    if (active) {
      if (now - this.sent < this.every) return null;
      this.sent = now;
      return "start";
    }
    const was = now - this.sent < this.ttl;
    this.sent = -Infinity;
    return was ? "stop" : null;
  }
}

// The reading side: who writes where, each until TYPING_TTL_MS after their
// last word (or their stop).
export type TypingEntry = { user: string; thread: string | null; until: number };
export function applyTyping(
  entries: readonly TypingEntry[],
  event: { user: string; thread: string | null; stop?: boolean },
  now: number,
): TypingEntry[] {
  const rest = entries.filter((e) => e.until > now && !(e.user === event.user && e.thread === event.thread));
  return event.stop ? rest : [...rest, { user: event.user, thread: event.thread, until: now + TYPING_TTL_MS }];
}
// Who writes in this place (the conversation: thread null), not oneself,
// in the order they began.
export function typersIn(entries: readonly TypingEntry[], thread: string | null, me: string, now: number) {
  return [...new Set(entries.filter((e) => e.thread === thread && e.user !== me && e.until > now).map((e) => e.user))];
}

type T = (de: string, en: string) => string;
// "Olga schreibt …", "Olga und Ben schreiben …", "Olga, Ben und 2 weitere
// schreiben …".
export function typingLine(names: readonly string[], t: T): string {
  if (!names.length) return "";
  const [a, b] = names;
  if (names.length === 1) return t(`${a} schreibt …`, `${a} is typing …`);
  if (names.length === 2) return t(`${a} und ${b} schreiben …`, `${a} and ${b} are typing …`);
  const more = names.length - 2;
  return more === 1 ? t(`${a}, ${b} und 1 weitere Person schreiben …`, `${a}, ${b} and 1 other are typing …`) : t(`${a}, ${b} und ${more} weitere schreiben …`, `${a}, ${b} and ${more} others are typing …`);
}
