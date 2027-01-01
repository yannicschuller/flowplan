// An answer arrives in dozens of pieces a second, and who shows it draws
// all of it again for each. Here the pieces are handed on together, at most
// every PACE_MS and the first one at once. Client-safe, no imports.
export const PACE_MS = 50;
export type PacedText = {
  push: (piece: string, text: string) => void;
  // The rest, before the answer ends or fails; nothing once it was stopped.
  end: () => void;
};
export function pacedText(onText: (piece: string, text: string) => void, signal?: AbortSignal): PacedText {
  let waiting = "",
    all = "",
    timer: ReturnType<typeof setTimeout> | undefined,
    last = -Infinity;
  const give = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!waiting || signal?.aborted) return;
    const piece = waiting;
    waiting = "";
    last = performance.now();
    onText(piece, all);
  };
  return {
    push(piece, text) {
      waiting += piece;
      all = text;
      if (timer !== undefined) return;
      const wait = last + PACE_MS - performance.now();
      if (wait <= 0) give();
      else timer = setTimeout(give, wait);
    },
    end: give,
  };
}
