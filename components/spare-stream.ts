// The workspace's live stream where tabs cannot share one (no Web Locks:
// every address with plain http://, components/workspace-live.ts) and each
// takes one of the six connections a browser allows per server. A tab in the
// background gives its stream back once another tab of the same browser has
// one; the last one keeps it, so that a new notification still makes its
// sound (components/use-notification-sound-alerts.ts).
//
// Over a BroadcastChannel: "ask" (who has one?), "have" (this tab does; also
// said unasked when it opens one or is shown), "gone" (this tab let go of
// its stream). A tab in the background believes a tab that is shown, and of
// two in the background the one with the lower id keeps its stream – so two
// never both let go for the other.
import { whileShown, type ShownEnv } from "./while-shown";

type Said = { kind: "ask" | "gone" } | { kind: "have"; id: number; shown: boolean };
export type SpareEnv = {
  shown: ShownEnv;
  channel: () => { postMessage(m: unknown): void; onmessage: ((e: { data: unknown }) => void) | null; close(): void };
  // The tab is closed or left; answers how to stop hearing it.
  leaving?: (left: () => void) => () => void;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (t: unknown) => void;
  random: () => number;
};
// How long a tab in the background waits for a "have" before it opens one.
export const ANSWER_MS = 1_000;

// `open` opens the stream and answers how to close it; `closed`: it was given
// back; `later`: the tab began in the background, without a stream.
export function spareStream(stream: { open: () => () => void; closed: () => void; later: () => void }, env: SpareEnv): () => void {
  const id = env.random();
  const channel = env.channel();
  let close: (() => void) | null = null,
    waiting: unknown = null,
    // Hidden for a minute, or since it began.
    idle = env.shown.hidden();
  const say = (m: Said) => channel.postMessage(m);
  const have = () => say({ kind: "have", id, shown: !env.shown.hidden() });
  const settled = () => {
    if (waiting !== null) env.clearTimeout(waiting);
    waiting = null;
  };
  const open = () => {
    settled();
    close ??= stream.open();
    have();
  };
  // Nobody says "have" in time: this tab does it.
  const ask = () => {
    say({ kind: "ask" });
    if (!close && waiting === null) waiting = env.setTimeout(open, ANSWER_MS * (1 + env.random()));
  };
  channel.onmessage = ({ data }) => {
    const m = data as Said;
    if (m.kind === "ask") {
      if (close) have();
    } else if (m.kind === "gone") {
      if (idle && !close) ask();
    } else if (m.kind === "have" && idle && (m.shown || m.id < id)) {
      settled();
      if (!close) return;
      close();
      close = null;
      stream.closed();
    }
  };
  if (idle) {
    stream.later();
    ask();
  } else open();
  const unwatch = whileShown(
    {
      paused: idle,
      pause: () => {
        idle = true;
        ask();
      },
      resume: () => {
        idle = false;
        open();
      },
    },
    env.shown,
  );
  const unleave = env.leaving?.(() => {
    if (close) say({ kind: "gone" });
  });
  return () => {
    unwatch();
    unleave?.();
    settled();
    if (close) {
      close();
      say({ kind: "gone" });
    }
    channel.close();
  };
}
