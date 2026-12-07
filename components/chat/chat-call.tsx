"use client";
// Calls in a conversation (#951 with #952, lib/chat-calls.ts): "Anruf
// starten" in the header, the running call as a banner with "Beitreten",
// and the announcement – a message of the conversation. A direct
// conversation rings everyone in it at once; a channel only shows the
// notice, and its announcement may name people (@…), who are rung. Only
// while the feature "calls" is on; the live signal's "calls" part says
// when to ask again (components/use-workspace-signals.ts).
import { useEffect, useState, useSyncExternalStore } from "react";
import { PhoneCall, X } from "@phosphor-icons/react";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import type { CallState } from "@/lib/calls/store";
import { useT } from "../i18n";
import { api, reportError } from "../ui";
import { activeCall, callKey, joinCall, serverActiveCall, showCall, subscribeActiveCall } from "../calls/call-store";
import { ChatComposer } from "./chat-composer";
import type { ChatContext } from "./chat-view";

const REFRESH_MS = 60_000;
type Kind = "channel" | "direct";

// The call of a conversation as this person may see it (null: none, or
// calls are off).
export function useConversationCall(kind: Kind | null, channelId: string) {
  const shown = moduleShownIn(useHiddenModules(), "calls");
  const [state, setState] = useState<CallState | null>(null);
  const active = useSyncExternalStore(subscribeActiveCall, activeCall, serverActiveCall);
  const key = kind ? callKey({ kind, id: channelId }) : "";
  useEffect(() => {
    setState(null);
    if (!shown || !kind) return;
    let live = true;
    const load = () =>
      api<CallState>(`/api/calls/state?kind=${kind}&id=${encodeURIComponent(channelId)}`)
        .then((s) => live && setState(s))
        .catch(() => live && setState(null));
    void load();
    const changed = (e: Event) => {
      const keys = (e as CustomEvent<string[] | null>).detail;
      if (!keys || keys.includes(key)) void load();
    };
    window.addEventListener("flowplan:calls-changed", changed);
    const timer = window.setInterval(load, REFRESH_MS);
    return () => {
      live = false;
      window.removeEventListener("flowplan:calls-changed", changed);
      window.clearInterval(timer);
    };
  }, [shown, kind, channelId, key, active?.key]);
  return { shown: shown && !!kind, state, mine: !!key && active?.key === key, key };
}

// Waits until this tab's call of `key` is joined (true) or failed (false).
async function joined(key: string) {
  for (let i = 0; i < 100; i++) {
    const a = activeCall();
    if (!a || a.key !== key) return false;
    const status = a.session?.snapshot().status;
    if (status === "joined") return true;
    if (status && status !== "joining") return false;
    await new Promise((done) => setTimeout(done, 150));
  }
  return false;
}

// Joins (or starts) the conversation's call; a new call is announced in the
// conversation with `text` (a direct conversation rings everyone in it).
export async function startConversationCall(ctx: ChatContext, kind: Kind, channelId: string, announce: string | false) {
  const key = callKey({ kind, id: channelId });
  await joinCall({ kind, id: channelId }, ctx.me);
  if (announce === false || !(await joined(key))) return;
  try {
    await api("/api/command", { action: "chat.send", channelId, text: announce, call: true });
  } catch (e) {
    reportError(e);
  }
}

// The header's button: start, or go to the call this tab is in.
export function CallStartButton({ call, onStart }: { call: ReturnType<typeof useConversationCall>; onStart: () => void }) {
  const t = useT();
  if (!call.shown || !call.state) return null;
  if (call.mine)
    return (
      <button type="button" className="call-running mine" onClick={() => showCall(true)} title={t("Zum Anruf", "Go to the call")}>
        <span className="call-running-dot" aria-hidden />
        <span>{t("Im Anruf", "In the call")}</span>
      </button>
    );
  if (call.state.call || call.state.right !== "speak") return null;
  return (
    <button type="button" className="icon-button chat-call-start" title={t("Anruf starten", "Start a call")} aria-label={t("Anruf starten", "Start a call")} onClick={onStart}>
      <PhoneCall size={18} />
    </button>
  );
}

// "Anruf läuft · 3 – Beitreten" above the messages while a call runs.
export function CallBanner({ ctx, kind, channelId, call }: { ctx: ChatContext; kind: Kind; channelId: string; call: ReturnType<typeof useConversationCall> }) {
  const t = useT();
  const running = call.state?.call;
  if (!call.shown || !running || call.mine) return null;
  const names = running.people.map((p) => p.name).join(", ");
  return (
    <div className="chat-call-banner" role="status">
      <PhoneCall size={16} aria-hidden="true" />
      <span className="chat-call-banner-text" title={names}>
        {t(`Anruf läuft · ${running.people.length}`, `Call running · ${running.people.length}`)}
        <span className="muted"> – {names}</span>
      </span>
      <button type="button" className="button compact primary" onClick={() => void startConversationCall(ctx, kind, channelId, false)}>
        {t("Beitreten", "Join")}
      </button>
    </div>
  );
}

// A channel's call: the announcement first – who it names (@…) is rung.
export function CallAnnounce({
  ctx,
  channelId,
  people,
  onClose,
}: {
  ctx: ChatContext;
  channelId: string;
  people: readonly { id: string; name: string }[];
  onClose: () => void;
}) {
  const t = useT();
  return (
    <section className="chat-call-announce" aria-label={t("Anruf starten", "Start a call")}>
      <header>
        <PhoneCall size={16} aria-hidden="true" />
        <strong>{t("Anruf im Kanal starten", "Start a call in the channel")}</strong>
        <button type="button" className="icon-button" aria-label={t("Abbrechen", "Cancel")} onClick={onClose}>
          <X size={16} />
        </button>
      </header>
      <p className="muted">
        {t(
          "Im Kanal klingelt es nicht – alle sehen, dass ein Anruf läuft. Wen du hier mit @ erwähnst, bei dem klingelt es.",
          "Nobody's phone rings in a channel – everyone sees that a call is running. The people you mention here with @ are rung.",
        )}
      </p>
      <ChatComposer
        draftKey={`call:${channelId}`}
        label={t("Ankündigung des Anrufs", "Call announcement")}
        placeholder={t("Worum geht's? (optional)", "What is it about? (optional)")}
        people={people}
        channelMention={false}
        pages={ctx.pages}
        workspaceId={ctx.workspaceId}
        attach={false}
        allowEmpty
        submitLabel={t("Anruf starten", "Start the call")}
        autoFocus
        onSend={async (text) => {
          onClose();
          await startConversationCall(ctx, "channel", channelId, text);
          return true;
        }}
      />
    </section>
  );
}
