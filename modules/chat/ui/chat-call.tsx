"use client";
// Calls in a conversation (#951 with #952, modules/chat/chat-calls.ts): "Anruf
// starten" in the header, the running call as a banner with "Beitreten",
// and the announcement – a message of the conversation. A direct
// conversation rings everyone in it at once; a channel only shows the
// notice, and its announcement may name people (@…), who are rung. Only
// while the feature "calls" is on; the live signal's "calls" part says
// when to ask again (modules/ui/ui/use-workspace-signals.ts).
import { useId, useRef, useState, useSyncExternalStore } from "react";
import { useDocumentListener } from "@/modules/ui/ui/browser-effects";
import { useSubscription } from "@/modules/ui/ui/effects";
import { PhoneCall, SpeakerHigh, X } from "@phosphor-icons/react";
import { moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import type { CallState } from "@/modules/document-model/call-view";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, reportError } from "@/modules/ui/ui/ui";
import { activeCall, callKey, joinCall, serverActiveCall, showCall, subscribeActiveCall } from "@/modules/calls/ui/call-store";
import { ChatComposer } from "./chat-composer";
import { enterVoiceRoom } from "./voice-room";
import type { ChatContext } from "@/modules/chat/ui/chat-context";

const REFRESH_MS = 60_000;
type Kind = "channel" | "direct";

// The call of a conversation as this person may see it (null: none, or
// calls are off).
export function useConversationCall(kind: Kind | null, channelId: string) {
  const shown = moduleShownIn(useHiddenModules(), "calls");
  const active = useSyncExternalStore(subscribeActiveCall, activeCall, serverActiveCall);
  const key = kind ? callKey({ kind, id: channelId }) : "";
  const scope = shown && kind ? `${key}/${active?.key ?? ""}` : "";
  const [result, setResult] = useState<{ scope: string; state: CallState | null }>({ scope, state: null });
  if (result.scope !== scope) setResult({ scope, state: null });
  useSubscription(() => {
    let latest = 0;
    const load = () => {
      if (!kind || !scope) return;
      const request = ++latest;
      api<CallState>(`/api/calls/state?kind=${kind}&id=${encodeURIComponent(channelId)}`)
        .then((state) => {
          if (latest === request) setResult({ scope, state });
        })
        .catch(() => {
          if (latest === request) setResult({ scope, state: null });
        });
    };
    const changed = (e: Event) => {
      const keys: string[] | null = e instanceof CustomEvent ? e.detail : null;
      if (!keys || keys.includes(key)) load();
    };
    load();
    if (scope) window.addEventListener("flowplan:calls-changed", changed);
    const timer = scope ? window.setInterval(load, REFRESH_MS) : undefined;
    return () => {
      latest++;
      window.removeEventListener("flowplan:calls-changed", changed);
      window.clearInterval(timer);
    };
  }, [scope, kind, channelId, key]);
  return { shown: shown && !!kind, state: result.state, mine: !!key && active?.key === key, key };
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
  if (announce === false || !(await joined(key))) return false;
  try {
    await api("/api/command", { action: "chat.send", channelId, text: announce, call: true });
    return true;
  } catch (e) {
    reportError(e);
    return false;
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
      <button type="button" className="call-running inline-flex items-center gap-fixed-6 h-fixed-30 py-0 pr-fixed-10 pl-fixed-8 whitespace-nowrap mine" onClick={() => showCall(true)} title={t("Zum Anruf", "Go to the call")}>
        <span className="call-running-dot w-fixed-8 h-fixed-8 rounded-[50%]" aria-hidden />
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
    <div className="flex items-center gap-2 border-b border-b-border px-3 py-1.5 text-sm text-foreground bg-blue-light" role="status">
      <PhoneCall size={16} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate" title={names}>
        {t(`Anruf läuft · ${running.people.length}`, `Call running · ${running.people.length}`)}
        <span className="muted"> – {names}</span>
      </span>
      <button type="button" className="button compact primary" onClick={() => startConversationCall(ctx, kind, channelId, false).catch(reportError)}>
        {t("Beitreten", "Join")}
      </button>
    </div>
  );
}

// A channel's call: a small card below the header's call button with the
// announcement – who it names (@…) is rung. Enter starts, Escape or a click
// outside closes it; focus goes back to the call button.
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
  const dismiss = (restore: boolean) => {
    const button = box.current?.closest(".chat-header")?.querySelector<HTMLButtonElement>(".chat-call-start");
    onClose();
    if (restore) button?.focus();
  };
  useDocumentListener("pointerdown", (event) => {
    const target = event.target;
    if (!(target instanceof Element) || box.current?.contains(target) || target.closest(".chat-call-start")) return;
    onClose();
  });
  return (
    <section
      ref={box}
      id={id}
      className="absolute top-[calc(100%+0.375rem)] right-3 z-30 display-grid w-[min(27.5rem,calc(100%-1.5rem))] origin-top-right animate-ask-menu-in gap-2.5 rounded-md border border-border bg-background px-4 pt-3.5 pb-4 text-foreground shadow-raised at-sheet:left-3 at-sheet:w-auto"
      role="dialog"
      aria-labelledby={titleId}
      aria-describedby={hintId}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        dismiss(true);
      }}
    >
      <header className="-mt-1 -mr-2 mb-0 ml-0 flex items-center gap-2">
        <span className="inline-flex text-secondary-text" aria-hidden="true">
          <PhoneCall size={16} />
        </span>
        <h2 id={titleId} className="m-0 min-w-0 flex-1 overflow-hidden text-base font-semibold text-ellipsis whitespace-normal">{t("Anruf im Kanal starten", "Start a call in the channel")}</h2>
        <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={() => dismiss(true)}>
          <X size={16} />
        </button>
      </header>
      <p id={hintId} className="m-0 text-sm text-secondary-text">
        {t("Im Kanal klingelt es nur bei Personen, die du mit @ erwähnst.", "In a channel, only people you @mention get a ring.")}
      </p>
      <ChatComposer
        draftKey={`call:${ctx.me.id}:${channelId}`}
        label={t("Worum geht's? (optional)", "What is it about? (optional)")}
        placeholder={t("Worum geht's? (optional)", "What is it about? (optional)")}
        people={people}
        channelMention={false}
        pages={[]}
        workspaceId={ctx.workspaceId}
        attach={false}
        allowEmpty
        tools="mention"
        place="call"
        submitLabel={t("Anruf starten", "Start the call")}
        autoFocus
        onCancel={() => dismiss(true)}
        onSend={async (text) => {
          dismiss(false);
          try {
            return await startConversationCall(ctx, "channel", channelId, text);
          } catch (error) {
            reportError(error);
            return false;
          }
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
    <div className="chat-voice-bar flex items-center gap-2 border-b border-b-border px-3 py-1.5 text-sm text-foreground bg-hover" role="status" data-voice-room="">
      <SpeakerHigh size={16} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate" title={names}>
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
          <button type="button" className="button compact primary" onClick={() => enterVoiceRoom(channelId, ctx.me).catch(reportError)}>
            {t("Beitreten", "Join")}
          </button>
        )
      )}
    </div>
  );
}
