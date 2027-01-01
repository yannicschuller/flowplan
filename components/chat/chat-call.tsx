"use client";
// Calls in a conversation (#951 with #952, lib/chat-calls.ts): "Anruf
// starten" in the header, the running call as a banner with "Beitreten",
// and the announcement – a message of the conversation. A direct
// conversation rings everyone in it at once; a channel only shows the
// notice, and its announcement may name people (@…), who are rung. Only
// while the feature "calls" is on; the live signal's "calls" part says
// when to ask again (components/use-workspace-signals.ts).
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { PhoneCall, SpeakerHigh, X } from "@phosphor-icons/react";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import type { CallState } from "@/lib/calls/store";
import { useT } from "../i18n";
import { api, reportError } from "../ui";
import { useBackLayer } from "../use-back-layer";
import { activeCall, callKey, joinCall, serverActiveCall, showCall, subscribeActiveCall } from "../calls/call-store";
import { ChatComposer } from "./chat-composer";
import { enterVoiceRoom } from "./voice-room";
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
  // The device check before joining does not count (up to ten minutes).
  for (let i = 0, checking = 0; i < 100 && checking < 4000; ) {
    const a = activeCall();
    if (!a || a.key !== key) return false;
    if (a.prepare) {
      checking++;
      await new Promise((done) => setTimeout(done, 150));
      continue;
    }
    i++;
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
  await joinCall({ kind, id: channelId }, ctx.me, undefined, undefined, { check: true });
  if (announce === false || !(await joined(key))) return;
  try {
    await api("/api/command", { action: "chat.send", channelId, text: announce, call: true });
  } catch (e) {
    reportError(e);
  }
}

// The header's button: start, or go to the call this tab is in.
// `open`: the channel's announcement card (CallAnnounce) is open below it.
export function CallStartButton({
  call,
  onStart,
  open,
  controls,
}: {
  call: ReturnType<typeof useConversationCall>;
  onStart: () => void;
  open?: boolean;
  controls?: string;
}) {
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
    <button
      type="button"
      className="icon-button chat-call-start"
      title={t("Anruf starten", "Start a call")}
      aria-label={t("Anruf starten", "Start a call")}
      aria-haspopup={open === undefined ? undefined : "dialog"}
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      onClick={onStart}
    >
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

// A channel's call: a small card below the header's call button with the
// announcement – who it names (@…) is rung. Enter starts, Escape or a click
// outside closes it, back does too; focus goes back to the call button.
export function CallAnnounce({
  ctx,
  id,
  channelId,
  people,
  onClose,
}: {
  ctx: ChatContext;
  id: string;
  channelId: string;
  people: readonly { id: string; name: string }[];
  onClose: () => void;
}) {
  const t = useT();
  const titleId = useId();
  const hintId = useId();
  const box = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  const dismiss = (restore: boolean) => {
    const button = box.current?.closest(".chat-header")?.querySelector<HTMLButtonElement>(".chat-call-start");
    close.current();
    if (restore) button?.focus();
  };
  useBackLayer(true, () => dismiss(true));
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target || box.current?.contains(target) || target.closest(".chat-call-start")) return;
      close.current();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, []);
  return (
    <section
      ref={box}
      id={id}
      className="chat-call-announce"
      role="dialog"
      aria-labelledby={titleId}
      aria-describedby={hintId}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        dismiss(true);
      }}
    >
      <header>
        <span className="chat-call-announce-icon" aria-hidden="true">
          <PhoneCall size={16} />
        </span>
        <h2 id={titleId}>{t("Anruf im Kanal starten", "Start a call in the channel")}</h2>
        <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={() => dismiss(true)}>
          <X size={16} />
        </button>
      </header>
      <p id={hintId} className="chat-call-announce-hint">
        {t("Im Kanal klingelt es nur bei Personen, die du mit @ erwähnst.", "In a channel, only people you @mention get a ring.")}
      </p>
      <ChatComposer
        draftKey={`call:${channelId}`}
        label={t("Worum geht's? (optional)", "What is it about? (optional)")}
        placeholder={t("Worum geht's? (optional)", "What is it about? (optional)")}
        people={people}
        channelMention={false}
        pages={[]}
        workspaceId={ctx.workspaceId}
        attach={false}
        allowEmpty
        tools="mention"
        submitLabel={t("Anruf starten", "Start the call")}
        autoFocus
        onCancel={() => dismiss(true)}
        onSend={async (text) => {
          dismiss(false);
          await startConversationCall(ctx, "channel", channelId, text);
          return true;
        }}
      />
    </section>
  );
}

// A voice room's bar above the messages: who is in it and "Beitreten" –
// also while nobody is (the room stays joinable), as long as the person
// may start its call (the call rule) or it runs.
export function VoiceRoomBar({ ctx, channelId, mayStart, call }: { ctx: ChatContext; channelId: string; mayStart: boolean; call: ReturnType<typeof useConversationCall> }) {
  const t = useT();
  if (!call.shown || !call.state) return null;
  const people = call.state.call?.people ?? [];
  const names = people.map((p) => p.name).join(", ");
  const may = call.mine || !!call.state.call || mayStart;
  return (
    <div className="chat-call-banner chat-voice-bar" role="status" data-voice-room="">
      <SpeakerHigh size={16} aria-hidden="true" />
      <span className="chat-call-banner-text" title={names}>
        {people.length
          ? t(`Sprachraum · ${people.length} drin`, `Voice room · ${people.length} in it`)
          : t("Sprachraum · gerade niemand drin", "Voice room · nobody in it right now")}
        {names && <span className="muted"> – {names}</span>}
      </span>
      {call.mine ? (
        <button type="button" className="button compact" onClick={() => showCall(true)}>
          {t("Zum Sprachraum", "Go to the voice room")}
        </button>
      ) : (
        may && (
          <button type="button" className="button compact primary" onClick={() => void enterVoiceRoom(channelId, ctx.me)}>
            {t("Beitreten", "Join")}
          </button>
        )
      )}
    </div>
  );
}
