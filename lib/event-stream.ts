// The answer of a live channel: a stream of server-sent events that ends
// with the request, with the instance (the browser reconnects to another
// one) or when its handler ends it. Every live channel of the app is opened
// here, for two things that are easy to forget:
//
// - A browser that left while its rights were still being checked is gone
//   before the stream starts. Its "abort" has already happened and is told
//   to nobody again: such a stream would run, ping and collect events until
//   the session ends, with nobody there.
// - A device that fell asleep keeps its connection until TCP gives up,
//   often a quarter of an hour. Nobody reads, so whatever is sent waits in
//   memory. Once more than MAX_WAITING bytes wait and nothing was read for
//   UNREAD_MS, the stream is cut and what waited is dropped. The browser
//   opens it again when it is back (components/live-source.ts), and the
//   page then catches up on what it missed, as after any lost connection.
//   The same for a connection that is read, but always more slowly than
//   events come: once MOST_WAITING bytes wait, it starts afresh.
import { onShutdown } from "./cluster/runtime";

export const MAX_WAITING = 1_000_000;
export const UNREAD_MS = 30_000;
export const MOST_WAITING = 16_000_000;

export type EventStream = {
  // One or more events as text. Throws once the stream has ended.
  send: (chunk: string) => void;
  stop: () => void;
};

// `open` registers what the channel listens to and returns what ends it
// again; called at once, and not at all when the browser is already gone.
// `left`: the browser closed the channel (not: the server ended it).
export function eventStream(req: Request, open: (stream: EventStream) => () => void, options: { headers?: Record<string, string>; left?: () => void } = {}): Response {
  const encoder = new TextEncoder();
  let end: (cut?: boolean) => void = () => {};
  let gone = false;
  const left = () => {
    end();
    if (gone) return;
    gone = true;
    options.left?.();
  };
  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        if (req.signal.aborted) {
          controller.close();
          return left();
        }
        let over = false,
          close: (() => void) | undefined;
        const forget = onShutdown(() => end());
        end = (cut) => {
          if (over) return;
          over = true;
          forget();
          close?.();
          try {
            // An error also drops what waits in the queue; closed, it would
            // stay there until somebody reads it.
            if (cut) controller.error(new DOMException("The client does not read.", "AbortError"));
            else controller.close();
          } catch {}
        };
        req.signal.addEventListener("abort", left);
        // Read so far: all that was sent, less what still waits.
        let sent = 0,
          read = 0,
          readAt = Date.now();
        const send = (chunk: string) => {
          const bytes = encoder.encode(chunk);
          controller.enqueue(bytes);
          sent += bytes.byteLength;
          const waiting = -(controller.desiredSize ?? 0);
          // Without this event: a single large one is no backlog.
          if (waiting - bytes.byteLength > MOST_WAITING) end(true);
          else if (waiting <= 0 || sent - waiting > read) {
            read = sent - waiting;
            readAt = Date.now();
          } else if (waiting > MAX_WAITING && Date.now() - readAt > UNREAD_MS) end(true);
        };
        try {
          close = open({ send, stop: () => end() });
        } catch (error) {
          end();
          throw error;
        }
        // Ended while it was being opened.
        if (over) close();
      },
      cancel: left,
    },
    // The queue counted in bytes: desiredSize is what waits, below zero.
    new ByteLengthQueuingStrategy({ highWaterMark: 0 }),
  );
  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
      ...options.headers,
    },
  });
}
