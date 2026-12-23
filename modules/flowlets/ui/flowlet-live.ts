// The browser's side of a Flowlet's live messages (#1318,
// modules/flowlets/flowlet-live.ts): one frame joins the room of its block while it
// runs, says so again before its membership ends, sends, and hears what
// arrives over the workspace's live channel
// (modules/ui/ui/use-workspace-signals.ts passes it on as an event).
import { byteLength, createNonce } from "@/modules/shared/plugin-protocol";
import { LIVE_PER_SECOND, MAX_LIVE_BYTES } from "@/modules/shared/flowlet-manifest";
import { FLOWLET_LIVE_EVENT, type FlowletLiveMessage } from "@/modules/ui/ui/flowlet-live-event";

declare global {
  interface WindowEventMap {
    [FLOWLET_LIVE_EVENT]: CustomEvent<FlowletLiveMessage>;
  }
}

type LiveData = FlowletLiveMessage["data"];
// Shorter than MEMBER_MS on the server.
const REJOIN_MS = 20_000;
const BLOCK_ID = /^[A-Za-z0-9_-]{1,100}$/;

export function joinFlowletLive(options: { pluginId: string; pageId: string; rowId?: string; block: () => string | null | undefined; onMessage: (message: { from: { id: string }; data: LiveData }) => void }) {
  const client = `${createNonce()}${createNonce()}`.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
  let own = "";
  let stopped = false;
  const block = () => {
    const id = options.block();
    return id && BLOCK_ID.test(id) ? id : null;
  };
  const call = async (op: "join" | "send" | "leave", data?: LiveData) => {
    const response = await fetch("/api/flowlets/live", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op, pluginId: options.pluginId, pageId: options.pageId, rowId: options.rowId, block: block(), client, ...(op === "send" && { data }) }),
      ...(op === "leave" && { keepalive: true }),
    });
    if (!response.ok) throw new Error(response.status === 429 ? "rate-limited" : response.status === 413 ? "too-large" : `http-${response.status}`);
    const answer: { id?: string } = await response.json().catch(() => ({}));
    return answer;
  };
  // A block that has no id yet (a document not saved so far) joins later.
  const join = async () => {
    if (stopped || !block()) return;
    try {
      own = (await call("join")).id || own;
    } catch {
      // The next round tries again.
    }
  };
  const leave = async () => {
    try {
      await call("leave");
    } catch {
      // The membership ends by itself.
    }
  };
  const hear = ({ detail: message }: CustomEvent<FlowletLiveMessage>) => {
    const id = block();
    if (!id || message?.room !== `${options.pluginId}|${options.pageId}${options.rowId ? `/${options.rowId}` : ""}|${id}` || message.from === own) return;
    options.onMessage({ from: { id: message.from }, data: message.data });
  };
  const visible = () => {
    if (document.visibilityState === "visible") join().catch(console.error);
  };
  join().catch(console.error);
  const timer = setInterval(join, REJOIN_MS);
  window.addEventListener(FLOWLET_LIVE_EVENT, hear);
  document.addEventListener("visibilitychange", visible);
  let since = 0,
    sent = 0;
  return {
    async send(data: LiveData) {
      if (byteLength(JSON.stringify(data ?? null)) > MAX_LIVE_BYTES) throw new Error("too-large");
      const now = Date.now();
      if (now - since >= 1000) {
        since = now;
        sent = 0;
      }
      if (++sent > LIVE_PER_SECOND) throw new Error("rate-limited");
      if (!block()) return null;
      await call("send", data ?? null);
      return null;
    },
    stop() {
      if (block()) leave().catch(console.error);
      stopped = true;
      clearInterval(timer);
      window.removeEventListener(FLOWLET_LIVE_EVENT, hear);
      document.removeEventListener("visibilitychange", visible);
    },
  };
}
