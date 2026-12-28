"use client";
// The call screen (#952), loaded with the first call (modules/calls/ui/
// call-host.tsx). Docked beside the page or whiteboard in the shell's right
// column (modules/settings-kit/ui/side-panel.tsx, kind "call") – the page stays usable
// next to it, with its facilitation tools (follow me, voting, timer,
// private mode) – or, when that column is needed for something else or the
// person goes on, a small bar at the bottom. Remote audio keeps playing in
// both. Everything it shows comes from the session (modules/calls/ui/
// call-session.ts); no inline styles: positions go through CSS custom
// properties set from script (modules/calls/ui/calls.css).
import { Suspense, useCallback, useRef, useState, useSyncExternalStore, type KeyboardEvent, type RefObject } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import {
  Aperture,
  CaretUp,
  Check,
  Devices,
  DotsThree,
  Ear,
  GearSix,
  HandPalm,
  Microphone,
  MicrophoneSlash,
  MonitorArrowUp,
  MonitorPlay,
  PaperPlaneRight,
  PhoneCall,
  PhoneDisconnect,
  Record,
  SidebarSimple,
  Smiley,
  SpeakerHigh,
  SpeakerSlash,
  VideoCamera,
  Users,
  VideoCameraSlash,
  WifiLow,
  Wrench,
  X,
} from "@phosphor-icons/react";
import { REACTIONS } from "@/modules/calls/signal";
import { CALL_AUDIO_ONLY_FROM, CALL_MAX_SCREENS, CALL_REDUCED_FROM, videoAllowed } from "@/modules/shared/limits";
import { useT } from "@/modules/i18n/ui/i18n";
import { showError } from "@/modules/ui/ui/ui";
import { SidePanel } from "@/modules/settings-kit/ui/side-panel";
import { activeCall, closeCall, reclaimCall, serverActiveCall, showCall, subscribeActiveCall } from "./call-store";
import { devicePeers, screensShared, type CallSession, type Notice, type SessionView } from "./call-session";
import { CallSettings, type CallSettingsSection } from "./call-settings";
import { mediaSupported, playOn, screenSupported } from "./media";
import { BreakoutBar, Broadcasts, ConsentGate, MediaPlanHint, noticeText, RecordingNotice } from "./call-extras";
import { CallView } from "./call-stage";
import { CallNetworkNotice, CallViewActions, useCallFullView, useCallKeys } from "./call-view-controls";
import { CallPip } from "./call-pip";
import { CallWaitingNotice, useCallWaitingRoom } from "./call-guests";
import { PreJoinPanel } from "./pre-join";
import { CallFeatures, CaptionSender } from "./call-features";
import { CallTabs, useCallTab, waitingCount, type CallTab } from "./call-tabs";
import { useMenuKeys } from "@/modules/ui/ui/menu-keys";
import { slot } from "@/modules/ui/host-slots";
import "@/modules/calls/ui/calls.css";
import { cn } from "@/modules/ui/cn";
import { ACTIONS, BOX, CHAT, CHAT_FIELD, CHAT_FORM, CHAT_LINE, CHAT_LIST, CHAT_TEXT, chatName, control, hint, MENU_CHECK, MENU_ITEM, MENU_TEXT, POPOVER, REACTION } from "./call-parts";
import { moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";

// "Send to a display" (modules/displays/ui/send-display.tsx) comes from the
// shell as a slot too: the displays are built on the calls.
function SendDisplay(props: { view: SessionView; session: CallSession; anchor: HTMLElement | null; onClose: () => void }) {
  const [Dialog] = useState(() => slot("SendDisplay"));
  return (
    <Suspense fallback={null}>
      <Dialog {...props} />
    </Suspense>
  );
}
// A conversation's call writes its chat into the conversation (#951),
// loaded only for such a call. The chat's own component
// (modules/chat/ui/call-conversation-chat.tsx), which calls must not import:
// the shell registers it as a slot (modules/app-shell/ui/host-registration.ts),
// read when the chat shows – a missing registration throws then.
function ConversationCallChat(props: { channelId: string; self: { id: string; name: string }; mayWrite: boolean }) {
  const [Chat] = useState(() => slot("ConversationCallChat"));
  return (
    <Suspense fallback={null}>
      <Chat {...props} />
    </Suspense>
  );
}

type Self = { id: string; name: string; admin?: boolean };

// The screen's parts: what scrolls (the stage, then the tabs) and the bar
// pinned to the bottom; in the full view (call-full on the side panel) the
// stage beside a column with the tabs, stacked at 900px and below.
const PANEL = cn("call-panel relative flex min-h-0 flex-auto flex-col", "[.side-panel-call.call-full_&]:h-full [.side-panel-call.call-full_&]:flex-1");
const PANEL_MAIN = cn(
  "flex min-h-0 flex-auto flex-col gap-3.5 overflow-auto overscroll-contain px-4 pt-3 pb-4",
  "[.side-panel-call.call-full_&]:gap-4 [.side-panel-call.call-full_&]:py-3 [.side-panel-call.call-full_&]:pr-[max(1rem,var(--safe-right,0rem))] [.side-panel-call.call-full_&]:pl-[max(1rem,var(--safe-left,0rem))]",
  "call-wide:[.side-panel-call.call-full_&]:flex-row call-wide:[.side-panel-call.call-full_&]:overflow-hidden",
);
const PANEL_STAGE = cn("flex min-w-0 flex-col gap-3", "call-wide:[.call-full_&]:flex-auto [.call-full_&]:min-h-0 call-narrow:[.call-full_&]:flex-none");
const CONTROLS_AREA = cn("@container/call-controls position-sticky bottom-0 z-3 flex-none border-t border-t-border bg-background px-3 pt-2 pb-[calc(0.5rem+var(--safe-bottom,0rem))]");
// Microphone and camera with the arrow to their settings beside them, in one
// frame. A narrow bar and touch: the buttons keep their size without the
// arrows, "Mehr" opens the same dialog.
const SPLIT = cn(
  "flex min-w-14.5 flex-[0_1_4.25rem] items-center rounded-full border border-border bg-surface has-aria-pressed:border-primary",
  "@max-xs/call-controls:min-w-7.5 @max-xs/call-controls:flex-[0_1_2.75rem] pointer-coarse:min-w-7.5 pointer-coarse:flex-[0_1_2.75rem]",
);
const SPLIT_CONTROL = cn("max-w-10.5 flex-[1_1_2.625rem] border-transparent [background:none]");
const SPLIT_ARROW = cn(
  "display-grid w-5.5 flex-none cursor-pointer place-items-center self-stretch rounded-e-full border-0 border-none p-0 text-secondary-text [background:none]",
  "aria-expanded:text-primary aria-expanded:[background:var(--hover)] hover-any:text-foreground hover-any:[background:var(--hover)]",
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary @max-xs/call-controls:hidden pointer-coarse:hidden",
);
// The session's notice floats above the bar: it never pushes the bar.
const NOTICE = cn("absolute right-0 bottom-[calc(100%+0.5rem)] left-0 z-3 flex items-start gap-1.5 rounded-md border border-danger-border bg-call-notice py-2 pr-1.5 pl-2.5 text-sm text-danger shadow-raised");
// The small bar.
const BAR = cn(
  "call-bar position-fixed right-4 bottom-[calc(1rem+var(--safe-bottom,0rem))] z-(--z-toast) flex max-w-[calc(100vw-2rem)] items-center gap-2 rounded-control border border-border bg-popover py-2 pr-2.5 pl-3.5 text-foreground shadow-raised",
  "max-phone:right-2 max-phone:bottom-[calc(4.5rem+var(--safe-bottom,0rem))] max-phone:left-2",
);
const noop = () => () => {};
const none = () => null;

export function CallScreen({ self }: { self: Self }) {
  const active = useSyncExternalStore(subscribeActiveCall, activeCall, serverActiveCall);
  const session = active?.session ?? null;
  const view = useSyncExternalStore(session?.subscribe ?? noop, session?.snapshot ?? none, none);
  // Who waits to be let in (moderators): a banner in the call, a notice.
  const room = useCallWaitingRoom(view);
  // The call's keyboard shortcuts, docked or as the small bar (B1).
  useCallKeys(session, view);
  if (!active) return null;
  // The device check before joining (modules/calls/ui/pre-join.tsx).
  if (active.prepare) return <PreJoinPanel self={active.prepare.self} />;
  return (
    <>
      {view && <RemoteAudio view={view} />}
      {view?.status === "joined" && session && <CallPip view={view} session={session} />}
      {view && session && <CaptionSender view={view} session={session} />}
      <CallWaitingNotice room={room} />
      {active.docked ? (
        <CallPanel session={session} view={view} self={self} room={room} />
      ) : (
        <CallBar session={session} view={view} pageId={active.context.kind === "page" ? active.context.id : null} waiting={room.on ? room.guests.filter((g) => g.state === "waiting").length : 0} />
      )}
    </>
  );
}

// One <audio> per device of someone who may speak, and one per shared
// screen that sends its sound; listeners and those whose speaking was taken
// back are not played, whatever arrives. An added device plays nothing
// until its sound is switched on (no echo when it is in the same room as
// the main one).
function RemoteAudio({ view }: { view: SessionView }) {
  const host = useRef<HTMLDivElement>(null);
  const peers = devicePeers(view.call?.people ?? [], view.peer).filter((d) => d.person.speaker);
  const speakers = new Set(peers.filter((d) => d.media.mic).map((d) => d.id));
  const sharing = new Set(peers.filter((d) => d.media.screen && d.media.screenAudio).map((d) => d.id));
  if (!view.sound) return null;
  return (
    <div ref={host} className="call-audio hidden" aria-hidden>
      {view.remote
        .filter((r) => r.audio && speakers.has(r.userId))
        .map((r) => (
          <Audio host={host} key={r.userId} stream={r.audio!} sink={view.choice.audiooutput} />
        ))}
      {view.remote
        .filter((r) => r.screenAudio && sharing.has(r.userId))
        .map((r) => (
          <Audio host={host} key={`${r.userId}-screen`} stream={r.screenAudio!} sink={view.choice.audiooutput} />
        ))}
    </div>
  );
}
function routeAudio(el: HTMLAudioElement, sink?: string) {
  playOn(el, sink).catch(() => console.warn("Call audio output unavailable"));
}

function Audio({ host, stream, sink }: { host: RefObject<HTMLDivElement | null>; stream: MediaStream; sink?: string }) {
  const player = useRef<HTMLAudioElement | null>(null);
  const outputRef = useLiveRef(sink);
  useSubscription(() => {
    const el = document.createElement("audio");
    el.autoplay = true;
    host.current?.appendChild(el);
    player.current = el;
    routeAudio(el, outputRef.current ?? undefined);
    return () => {
      player.current = null;
      el.srcObject = null;
      el.remove();
    };
  }, [host, outputRef]);
  useLayoutSync(() => {
    if (player.current) routeAudio(player.current, sink);
  }, [sink]);
  useSubscription(() => {
    const el = player.current;
    if (!el) return () => {};
    return playStream(el, stream);
  }, [stream]);
  return null;
}

function playStream(el: HTMLAudioElement, stream: MediaStream) {
  el.srcObject = stream;
  el.play().catch(() => {
    if (el.isConnected && el.srcObject === stream) console.warn("Call audio playback unavailable");
  });
  return () => {
    el.srcObject = null;
  };
}

function statusText(t: ReturnType<typeof useT>, view: SessionView | null) {
  if (!view || view.status === "joining") return t("Verbinde …", "Connecting …");
  if (view.status === "replaced") return t("Auf ein anderes Gerät übertragen.", "Transferred to another device.");
  if (view.status === "choose") return null;
  if (view.status === "error") return t("Beitreten hat nicht geklappt.", "Joining did not work.");
  if (view.status === "ended") return t("Der Anruf ist für dich beendet.", "The call has ended for you.");
  if (view.status === "removed") return t("Du wurdest aus dem Anruf entfernt.", "You were removed from the call.");
  return null;
}

function CallPanel({ session, view, self, room }: { session: CallSession | null; view: SessionView | null; self: Self; room: ReturnType<typeof useCallWaitingRoom> }) {
  const t = useT();
  // The settings dialog's open section (modules/calls/ui/call-settings.tsx).
  const [settings, setSettings] = useState<CallSettingsSection | null>(null);
  // The button it was opened from: focus goes back there.
  const opener = useRef<HTMLElement | null>(null);
  const openSettings = (section: CallSettingsSection, from: HTMLElement | null) => {
    opener.current = from;
    // The browser's full screen shows the panel alone, a dialog would stay hidden.
    if (document.fullscreenElement) document.exitFullscreen().catch(() => console.warn("Call fullscreen exit unavailable"));
    setSettings(section);
  };
  const backToOpener = (event: Event) => {
    event.preventDefault();
    opener.current?.focus({ preventScroll: true });
  };
  const [tab, setTab] = useCallTab();
  // The full view's column of tabs, put away for the stage alone.
  const [side, setSide] = useState(true);
  const people = view?.call?.people ?? [];
  const status = statusText(t, view);
  const joined = view?.status === "joined" && session;
  // Hung up or lost: the dialog is gone with the call, and stays closed when
  // the call comes back.
  if (!joined && settings) setSettings(null);
  const notice = session?.notice();
  // "Groß anzeigen": the call over the whole workspace (B1).
  const full = useCallFullView(!!joined);
  const showTabs = !full || side;
  const toTab = (next: CallTab) => {
    setTab(next);
    if (full) setSide(true);
    // The tab in view (the docked panel scrolls).
    window.requestAnimationFrame(() => document.getElementById(`call-tab-${next}`)?.focus({ preventScroll: false }));
  };
  return (
    <SidePanel
      kind="call"
      className={full ? "call-full" : ""}
      owner="call"
      label={t("Anruf", "Call")}
      title={people.length ? t(`Anruf · ${people.length}`, `Call · ${people.length}`) : t("Anruf", "Call")}
      icon={<PhoneCall size={18} className="side-panel-icon" aria-hidden />}
      autoFocus={false}
      actions={
        joined ? (
          <>
            <CallViewActions />
            <button type="button" className="icon-button" title={t("Als kleine Leiste zeigen", "Show as a small bar")} aria-label={t("Als kleine Leiste zeigen", "Show as a small bar")} onClick={() => showCall(false)}>
              <SidebarSimple size={18} />
            </button>
          </>
        ) : null
      }
      // Closing the column keeps the call: it goes on as the small bar.
      onClose={() => (joined ? showCall(false) : closeCall().catch(() => showError("unknown")))}
    >
      <div className={PANEL} data-call-status={view?.status ?? "joining"} data-side={full && !side ? "closed" : "open"}>
        <div className={PANEL_MAIN}>
          <div className={PANEL_STAGE}>
            {status && (
              <div className="flex flex-col items-start gap-2 text-muted-foreground [&_p]:m-0" role="status">
                <p>{status}</p>
                {view?.status === "replaced" && (
                  <button type="button" className="button compact primary" onClick={() => reclaimCall(self).catch(() => showError("unknown"))}>
                    {t("Hierher zurückholen", "Bring it back here")}
                  </button>
                )}
                {view && view.status !== "joining" && view.status !== "joined" && view.status !== "consent" && (
                  <button type="button" className="button compact" onClick={() => closeCall().catch(() => showError("unknown"))}>
                    {t("Schließen", "Close")}
                  </button>
                )}
              </div>
            )}
            {view?.status === "consent" && session && <ConsentGate session={session} />}
            {view?.status === "choose" && session && <DeviceChoiceGate view={view} session={session} />}
            {joined && view && (
              <>
                <Hints view={view} self={self} />
                <PromotedPrompt view={view} session={session} />
                <RecordingNotice view={view} session={session} />
                <BreakoutBar view={view} />
                <Broadcasts view={view} session={session} />
                <CallFeatures view={view} session={session} />
                <CallView view={view} session={session} self={self} />
              </>
            )}
          </div>
          {joined && view && showTabs && (
            <CallTabs
              view={view}
              session={session}
              admin={!!self.admin}
              room={room}
              tab={tab}
              onTab={setTab}
              chat={(active) => <CallChat view={view} session={session} active={active} />}
              onCollapse={full ? () => setSide(false) : undefined}
            />
          )}
        </div>
        {joined && view && (
          <div className={CONTROLS_AREA}>
            <CallNotice notice={notice ?? null} />
            <CallNetworkNotice view={view} session={session} />
            <Floating view={view} />
            <Controls
              view={view}
              session={session}
              settings={settings}
              onSettings={openSettings}
              onTools={() => toTab("tools")}
              side={full && !side ? { badge: view.unread + waitingCount(room), open: () => setSide(true) } : null}
            />
            {settings && <CallSettings view={view} session={session} section={settings} onSection={setSettings} onClose={() => setSettings(null)} onCloseAutoFocus={backToOpener} />}
          </div>
        )}
      </div>
    </SidePanel>
  );
}

// This added device took over from the person's main device (it left or
// dropped out, modules/calls/store.ts "Promotion"): sound and microphone stayed
// off – the screen asks once, clearly.
function PromotedPrompt({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  if (!view.promoted) return null;
  return (
    <section className={cn(BOX, "call-promoted")} role="alert" aria-label={t("Dieses Gerät ist jetzt im Anruf", "This device is now in the call")}>
      <p>
        <Devices size={16} aria-hidden /> {t("Du bist jetzt hier im Anruf – Ton an?", "You're now in the call on this device – turn the sound on?")}
      </p>
      {view.speaker && !view.mic && <p className={hint("subtle")}>{t("Dein Mikrofon ist noch aus.", "Your microphone is still off.")}</p>}
      <div className={ACTIONS}>
        <button type="button" className="button compact primary" onClick={() => session.answerPromoted(true)}>
          <SpeakerHigh size={14} aria-hidden /> {t("Ton an", "Sound on")}
        </button>
        {view.speaker && !view.mic && (
          <button
            type="button"
            className="button compact"
            onClick={() => {
              session.answerPromoted(true);
              session.toggleMic().catch(() => showError("unknown"));
            }}
          >
            {t("Ton und Mikrofon an", "Sound and microphone on")}
          </button>
        )}
        <button type="button" className="button compact" onClick={() => session.answerPromoted(false)}>
          {t("Ton aus lassen", "Keep the sound off")}
        </button>
      </div>
    </section>
  );
}

// In the call on another device already: add this one beside it, or move
// the call here (modules/calls/store.ts "Devices").
function DeviceChoiceGate({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const options = view.deviceChoice?.options ?? ["transfer"];
  return (
    <section className={BOX} aria-label={t("Anderes Gerät", "Other device")}>
      <p>
        <Devices size={16} aria-hidden /> {t("Du bist schon auf einem anderen Gerät in diesem Anruf.", "You are already in this call on another device.")}
      </p>
      {options.includes("add") ? (
        <p className={hint("subtle")}>{t("Hinzugefügt startet dieses Gerät stumm, ohne Kamera und ohne Ton – gut zum Bildschirm teilen oder fürs Whiteboard.", "Added, this device starts muted, without camera and sound – handy for sharing a screen or the whiteboard.")}</p>
      ) : (
        <p className={hint("subtle")}>{t("Du bist schon mit 3 Geräten im Anruf – mehr gehen nicht.", "You are already in the call with 3 devices – no more are possible.")}</p>
      )}
      <div className={ACTIONS}>
        {options.includes("add") && (
          <button type="button" className="button compact primary" onClick={() => session.chooseDevice("add")}>
            {t("Dieses Gerät hinzufügen", "Add this device")}
          </button>
        )}
        <button type="button" className={`button compact${options.includes("add") ? "" : " primary"}`} onClick={() => session.chooseDevice("transfer")}>
          {t("Hierher übertragen", "Transfer here")}
        </button>
        <button type="button" className="button compact" onClick={() => closeCall().catch(() => showError("unknown"))}>
          {t("Abbrechen", "Cancel")}
        </button>
      </div>
    </section>
  );
}

// A notice of the session over the controls (they never move): a device that
// would not start stays until closed, any other notice goes after 8 s.
// `tick` is only an input so the compiler re-reads the clock when the timer fires.
function noticeExpired(notice: Notice, sticky: boolean, _tick: number) {
  return !sticky && Date.now() - notice.at >= 8000;
}

function CallNotice({ notice }: { notice: Notice | null }) {
  const t = useT();
  const [closed, setClosed] = useState(0);
  const [tick, setTick] = useState(0);
  const sticky = !!notice?.text.startsWith("media:") || notice?.text === "effect:unavailable";
  useSubscription(() => {
    if (!notice || sticky) return () => {};
    const left = notice.at + 8000 - Date.now();
    if (left <= 0) return () => {};
    const timer = window.setTimeout(() => setTick((n) => n + 1), left);
    return () => window.clearTimeout(timer);
  }, [notice, sticky]);
  if (!notice || notice.at <= closed || noticeExpired(notice, sticky, tick)) return null;
  return (
    <div className={NOTICE} role="alert">
      <p className="m-0 min-w-0 flex-1 wrap-anywhere">{noticeText(t, notice.text)}</p>
      <button type="button" className="icon-button -my-0.75 mx-0 h-6 w-6 shrink-0 text-inherit" aria-label={t("Hinweis schließen", "Close the notice")} title={t("Schließen", "Close")} onClick={() => setClosed(notice.at)}>
        <X size={14} />
      </button>
    </div>
  );
}

function Hints({ view, self }: { view: SessionView; self: Self }) {
  const t = useT();
  // Over the media server the call stays in full quality at any size (modules/shared/limits.ts callMode).
  const people = view.call?.media === "livekit" ? 0 : (view.call?.people.length ?? 0);
  const plan = view.call?.features.plan;
  // Failed, or still without a connection after a while (#1020, modules/calls/stalled.ts).
  const failed = view.remote.filter((r) => r.state === "failed" || view.stalled.includes(r.userId));
  const names = new Map(devicePeers(view.call?.people ?? [], view.peer).map((d) => [d.id, d.person.name]));
  return (
    <>
      {!view.speaker && (
        <p className={hint()}>
          <Ear size={16} aria-hidden /> {t("Du hörst und siehst zu. Hebe die Hand, um zu sprechen.", "You are listening and watching. Raise your hand to speak.")}
        </p>
      )}
      {people >= CALL_AUDIO_ONLY_FROM ? (
        <p className={hint()}>
          {t(`Ab ${CALL_AUDIO_ONLY_FROM} Personen ist der Anruf nur Audio.`, `From ${CALL_AUDIO_ONLY_FROM} people on, the call is audio only.`)}
          {plan ? (
            <>
              {" "}
              <MediaPlanHint url={plan.url} />
            </>
          ) : (
            self.admin && <> {t("Für größere Anrufe mit Video kann die Instanz einen Medienserver (LiveKit) bekommen.", "For larger calls with video, the instance can get a media server (LiveKit).")}</>
          )}
        </p>
      ) : people >= CALL_REDUCED_FROM ? (
        <p className={hint()}>{t(`Ab ${CALL_REDUCED_FROM} Personen wird Video kleiner gesendet, damit alle verbunden bleiben.`, `From ${CALL_REDUCED_FROM} people on, video is sent smaller so everyone stays connected.`)}</p>
      ) : null}
      {failed.length > 0 && (
        <p className={hint("warn")} role="status">
          {view.turn
            ? t(`Keine Verbindung zu ${failed.map((r) => names.get(r.userId) ?? "?").join(", ")} – es wird weiter versucht.`, `No connection to ${failed.map((r) => names.get(r.userId) ?? "?").join(", ")} – still trying.`)
            : t(
                `Keine Verbindung zu ${failed.map((r) => names.get(r.userId) ?? "?").join(", ")}. In verschiedenen Netzen (etwa Handy im Mobilfunk) und hinter strengen Firewalls braucht ein Anruf ohne Medienserver einen TURN-Server – die Administration kann ihn einrichten.`,
                `No connection to ${failed.map((r) => names.get(r.userId) ?? "?").join(", ")}. On different networks (such as a phone on mobile data) and behind strict firewalls, a call without a media server needs a TURN server – the administrators can set one up.`,
              )}
        </p>
      )}
    </>
  );
}

// The bar at the bottom of the call screen: one row that never wraps –
// microphone, camera, screen, (sound on this device), react or raise the
// hand, "Mehr" (background, devices and settings, audio only, the tools),
// and leaving, set apart on the right. In a narrow panel the buttons
// shrink; their names are in aria-label and title.
function Controls({
  view,
  session,
  settings,
  onSettings,
  onTools,
  side,
}: {
  view: SessionView;
  session: CallSession;
  settings: CallSettingsSection | null;
  onSettings: (section: CallSettingsSection, from: HTMLElement | null) => void;
  onTools: () => void;
  // The full view with its column put away: a button that brings it back.
  side: { badge: number; open: () => void } | null;
}) {
  const t = useT();
  const video = videoAllowed(view.mode);
  const supported = mediaSupported();
  // Enough screens are shared already (by others or another device of this person).
  const screensFull = !view.screen && screensShared(view) >= CALL_MAX_SCREENS;
  return (
    <div className="call-toolbar flex flex-nowrap items-center gap-3 [.call-full_&]:before:flex-[0_1_3.5rem] [.call-full_&]:before:content-['']" role="toolbar" aria-label={t("Anruf steuern", "Call controls")}>
      <div className="flex min-w-0 flex-auto flex-nowrap items-center gap-1.5 [.call-full_&]:justify-center">
        {view.speaker && supported && (
          <>
            <div className={SPLIT}>
              <button type="button" className={cn(control({ on: view.mic, toolbar: true }), SPLIT_CONTROL)} aria-pressed={view.mic} title={view.mic ? t("Stummschalten", "Mute||microphone") : t("Mikrofon an", "Unmute||microphone")} aria-label={view.mic ? t("Stummschalten", "Mute||microphone") : t("Mikrofon an", "Unmute||microphone")} onClick={() => session.toggleMic().catch(() => showError("unknown"))}>
                {view.mic ? <Microphone size={20} /> : <MicrophoneSlash size={20} />}
              </button>
              <SettingsArrow label={t("Audioeinstellungen", "Audio settings")} open={settings === "audio"} onOpen={(from) => onSettings("audio", from)} />
            </div>
            <div className={SPLIT}>
              <button type="button" className={cn(control({ on: view.cam, toolbar: true }), SPLIT_CONTROL)} aria-pressed={view.cam} disabled={!video} title={video ? (view.cam ? t("Kamera aus", "Camera off") : t("Kamera an", "Camera on")) : t("Nur Audio in diesem Anruf", "Audio only in this call")} aria-label={view.cam ? t("Kamera aus", "Camera off") : t("Kamera an", "Camera on")} onClick={() => session.toggleCam().catch(() => showError("unknown"))}>
                {view.cam ? <VideoCamera size={20} /> : <VideoCameraSlash size={20} />}
              </button>
              <SettingsArrow label={t("Video und Hintergrund", "Video and background")} open={settings === "video"} onOpen={(from) => onSettings("video", from)} />
            </div>
            {screenSupported() && (
              <button type="button" className={control({ on: view.screen, toolbar: true })} aria-pressed={view.screen} disabled={!video || screensFull} title={screensFull ? t("Es teilen schon drei ihren Bildschirm – mehr gehen nicht gleichzeitig.", "Three people are already sharing their screen – no more at the same time.") : view.screen ? t("Teilen beenden", "Stop sharing") : t("Bildschirm teilen", "Share screen")} aria-label={view.screen ? t("Teilen beenden", "Stop sharing") : t("Bildschirm teilen", "Share screen")} onClick={() => session.toggleScreen().catch(() => showError("unknown"))}>
                <MonitorArrowUp size={20} />
              </button>
            )}
          </>
        )}
        {(view.added || view.handedOver || !view.sound) && (
          <button type="button" className={control({ on: view.sound, toolbar: true })} aria-pressed={view.sound} title={view.sound ? t("Ton auf diesem Gerät aus", "Sound off on this device") : t("Ton auf diesem Gerät an", "Sound on on this device")} aria-label={view.sound ? t("Ton auf diesem Gerät aus", "Sound off on this device") : t("Ton auf diesem Gerät an", "Sound on on this device")} onClick={() => session.toggleSound()}>
            {view.sound ? <SpeakerHigh size={20} /> : <SpeakerSlash size={20} />}
          </button>
        )}
        <ReactMenu view={view} session={session} />
        <MoreMenu view={view} session={session} settings={!!settings} onSettings={(from) => onSettings("audio", from)} onTools={onTools} />
        {side && (
          <button type="button" className={control({ toolbar: true })} title={t("Personen, Chat und Werkzeuge zeigen", "Show people, chat and tools")} aria-label={t("Personen, Chat und Werkzeuge zeigen", "Show people, chat and tools")} onClick={side.open}>
            <Users size={20} />
            {side.badge > 0 && <small className="absolute -top-1 -right-1 min-w-4 rounded-control bg-primary px-1 py-0 text-2xs leading-4 text-primary-foreground">{side.badge}</small>}
          </button>
        )}
      </div>
      <button type="button" className={control({ leave: true, toolbar: true })} title={t("Auflegen", "Leave")} aria-label={t("Auflegen", "Leave")} onClick={() => closeCall().catch(() => showError("unknown"))}>
        <PhoneDisconnect size={20} weight="fill" />
      </button>
    </div>
  );
}

// "Reagieren": the reactions and raising (or lowering) the hand, in one
// menu above the bar. The button shows a raised hand.
function ReactMenu({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement | null>(null);
  const menu = useMenuKeys<HTMLDivElement>({ open, close: () => setOpen(false), trigger: button, orientation: "both" });
  const label = view.hand ? t("Reagieren oder Hand senken", "React or lower your hand") : t("Reagieren oder Hand heben", "React or raise your hand");
  return (
    <>
      <button ref={button} type="button" className={control({ on: open || view.hand, toolbar: true })} aria-haspopup="menu" aria-expanded={open} title={view.hand ? t("Reagieren · deine Hand ist gehoben", "React · your hand is raised") : label} aria-label={label} onClick={() => setOpen(!open)}>
        {view.hand ? <HandPalm size={20} weight="fill" /> : <Smiley size={20} />}
      </button>
      {open && (
        <div ref={menu.ref} className={cn(POPOVER, "call-popover call-react-menu left-2")} role="menu" aria-label={t("Reagieren", "React")} onKeyDown={menu.onKeyDown}>
          <div className="mb-1 display-grid flex-wrap grid-cols-[repeat(auto-fill,minmax(2.375rem,1fr))] gap-1 border-b border-b-border pb-1.5" role="group" aria-label={t("Reaktionen", "Reactions")}>
            {REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                role="menuitem"
                className={cn(REACTION, "h-9.5 w-auto")}
                onClick={() => {
                  session.react(emoji).catch(() => showError("unknown"));
                  setOpen(false);
                }}
              >
                {emoji}
              </button>
            ))}
          </div>
          <button
            type="button"
            role="menuitem"
            className={MENU_ITEM}
            onClick={() => {
              session.toggleHand().catch(() => showError("unknown"));
              setOpen(false);
            }}
          >
            <HandPalm size={18} weight={view.hand ? "fill" : "regular"} aria-hidden /> {view.hand ? t("Hand senken", "Lower hand") : t("Hand heben", "Raise hand")}
          </button>
        </div>
      )}
    </>
  );
}

// The arrow beside the microphone and the camera: their settings at once.
function SettingsArrow({ label, open, onOpen }: { label: string; open: boolean; onOpen: (from: HTMLElement) => void }) {
  return (
    <button type="button" className={SPLIT_ARROW} aria-haspopup="dialog" aria-expanded={open} title={label} aria-label={label} onClick={(e) => onOpen(e.currentTarget)}>
      <CaretUp size={12} weight="bold" aria-hidden />
    </button>
  );
}

// "Mehr": the background, the devices and settings, audio only, and the
// call's tools (the "Werkzeuge" tab).
function MoreMenu({ view, session, settings, onSettings, onTools }: { view: SessionView; session: CallSession; settings: boolean; onSettings: (from: HTMLElement | null) => void; onTools: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false),
    // The button "An Display senden" opens from, while it is open.
    [sending, setSending] = useState<HTMLElement | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  const menu = useMenuKeys<HTMLDivElement>({ open, close: () => setOpen(false), trigger: button });
  const stopSending = useCallback(() => setSending(null), []);
  const video = videoAllowed(view.mode);
  const background = (view.blur ? view.effect : view.lastEffect).kind === "image" ? t("Virtueller Hintergrund", "Virtual background") : t("Hintergrund weichzeichnen", "Blur background");
  const pick = (run: () => void) => () => {
    run();
    setOpen(false);
  };
  const send = () => {
    setSending(button.current);
    setOpen(false);
  };
  const openSettings = () => {
    onSettings(button.current);
    setOpen(false);
  };
  return (
    <>
      <button ref={button} type="button" className={control({ on: open || settings, toolbar: true })} aria-haspopup="menu" aria-expanded={open} title={t("Mehr: Hintergrund, Geräte, Werkzeuge", "More: background, devices, tools")} aria-label={t("Mehr", "More")} onClick={() => setOpen(!open)}>
        <DotsThree size={20} weight="bold" />
        {view.blur && <span className="absolute top-0.75 right-0.75 h-1.75 w-1.75 rounded-[50%] bg-primary" aria-hidden />}
      </button>
      {open && (
        <div ref={menu.ref} className={cn(POPOVER, "call-popover right-2")} role="menu" aria-label={t("Mehr", "More")} onKeyDown={menu.onKeyDown}>
          {view.speaker && mediaSupported() && (
            <button type="button" role="menuitemcheckbox" aria-checked={view.blur} disabled={!video} className={MENU_ITEM} onClick={pick(() => session.toggleBlur().catch(() => showError("unknown")))}>
              <Aperture size={18} aria-hidden /> <span className={MENU_TEXT}>{background}</span>
              <Check size={16} className={MENU_CHECK} aria-hidden />
            </button>
          )}
          <button type="button" role="menuitemcheckbox" aria-checked={view.audioOnly} className={MENU_ITEM} onClick={pick(() => session.setAudioOnly(!view.audioOnly).catch(() => showError("unknown")))}>
            <WifiLow size={18} aria-hidden /> <span className={MENU_TEXT}>{t("Nur Ton", "Audio only")}</span>
            <Check size={16} className={MENU_CHECK} aria-hidden />
          </button>
          <button type="button" role="menuitem" aria-haspopup="dialog" className={MENU_ITEM} onClick={openSettings}>
            <GearSix size={18} aria-hidden /> <span className={MENU_TEXT}>{t("Geräte und Einstellungen", "Devices and settings")}</span>
          </button>
          {view.call?.displays && !session.guest && (
            <button type="button" role="menuitem" className={MENU_ITEM} onClick={send}>
              <MonitorPlay size={18} aria-hidden /> <span className={MENU_TEXT}>{t("An Display senden", "Send to a display")}</span>
            </button>
          )}
          <button type="button" role="menuitem" className={MENU_ITEM} onClick={pick(onTools)}>
            <Wrench size={18} aria-hidden /> <span className={MENU_TEXT}>{t("Werkzeuge", "Tools")}</span>
          </button>
        </div>
      )}
      {sending && <SendDisplay view={view} session={session} anchor={sending} onClose={stopSending} />}
    </>
  );
}

// Reactions float up over the panel for a few seconds.
function Floating({ view }: { view: SessionView }) {
  if (!view.reactions.length) return null;
  return (
    <div className="pointer-events-none absolute right-3 bottom-[calc(100%+0.5rem)] flex flex-col items-end gap-1" aria-live="polite">
      {view.reactions.map((r) => (
        <span key={r.id} className="animate-call-rise rounded-control bg-popover px-2 py-0.5 text-xs shadow-raised">
          <span className="text-[1.125rem]">{r.emoji}</span> {r.name}
        </span>
      ))}
    </div>
  );
}

// The chat of the call: a channel's or direct conversation's call writes
// into the conversation (when the chat is on and the space not encrypted),
// a page's call keeps its own.
function CallChat({ view, session, active }: { view: SessionView; session: CallSession; active: boolean }) {
  const chatOn = moduleShownIn(useHiddenModules(), "chat");
  const conversation = view.context.kind !== "page" && chatOn ? view.context.id : null;
  const [access, setAccess] = useState<{ conversation: string | null; allowed: boolean | null }>({ conversation, allowed: null });
  if (conversation !== access.conversation) {
    setAccess({ conversation, allowed: conversation && access.conversation ? null : false });
  }
  const check = useCallback(async (signal: AbortSignal) => {
    if (!conversation) return false;
    const answer = await fetch("/api/chat/channel?id=" + encodeURIComponent(conversation), { cache: "no-store", signal });
    const channel: { encrypted?: boolean } | null = answer.ok ? await answer.json() : null;
    return !!channel && !channel.encrypted;
  }, [conversation]);
  useAbortableTask(check, {
    onSuccess: (allowed) => {
      if (conversation) setAccess({ conversation, allowed });
    },
    onError: () => setAccess({ conversation, allowed: false }),
  });
  const takes = conversation ? access.allowed : false;
  if (takes === null) return null;
  if (takes && conversation) return <ConversationCallChat channelId={conversation} self={view.self} mayWrite={view.speaker} />;
  return <Chat view={view} session={session} active={active} />;
}

// The call's chat: kept in this tab only, gone when the call ends. Read
// (no more unread count) while its tab is shown.
function Chat({ view, session, active }: { view: SessionView; session: CallSession; active: boolean }) {
  const t = useT();
  const [text, setText] = useState("");
  const list = useRef<HTMLOListElement | null>(null);
  useLayoutSync(() => {
    if (!active) return;
    if (view.chat.length) list.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
    session.readChat();
  }, [view.chat.length, active, session]);
  const [sending, setSending] = useState(false);
  const submit = () => {
    const line = text.trim();
    if (!line || sending || !view.speaker) return;
    setSending(true);
    session.say(line)
      .then(() => setText((draft) => draft === text ? "" : draft))
      .finally(() => setSending(false))
      .catch(() => showError("unknown"));
  };
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };
  return (
    <section className={CHAT} aria-label={t("Chat im Anruf", "Chat in the call")}>
      <p className={hint("subtle")}>{t("Nur für diesen Anruf – wird nicht gespeichert.", "Only for this call – not stored.")}</p>
      <ol ref={list} className={CHAT_LIST}>
        {view.chat.map((line) => (
          <li key={line.id} className={CHAT_LINE}>
            <span className={chatName(line.mine)}>{line.mine ? t("Du", "You") : line.name}</span>
            <span className={CHAT_TEXT}>{line.text}</span>
          </li>
        ))}
      </ol>
      {view.speaker ? (
        <form
          className={CHAT_FORM}
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <textarea className={CHAT_FIELD} value={text} rows={1} maxLength={2000} placeholder={t("Nachricht an alle im Anruf", "Message to everyone in the call")} aria-label={t("Nachricht an alle im Anruf", "Message to everyone in the call")} onChange={(e) => setText(e.target.value)} onKeyDown={key} />
          <button type="submit" className="icon-button" aria-label={t("Senden", "Send")} title={t("Senden", "Send")} disabled={sending || !text.trim()}>
            <PaperPlaneRight size={18} />
          </button>
        </form>
      ) : (
        <p className={hint("subtle")}>{t("Mitschreiben kannst du, sobald du sprechen darfst.", "You can write once you may speak.")}</p>
      )}
    </section>
  );
}

// The small bar: the call goes on while the column shows something else.
// `waiting`: how many wait in the waiting room (moderators): a button
// that opens the call, where they are let in.
function CallBar({ session, view, pageId, waiting = 0 }: { session: CallSession | null; view: SessionView | null; pageId: string | null; waiting?: number }) {
  const t = useT();
  const people = view?.call?.people.length ?? 0;
  if (!session || !view) return null;
  if (view.status !== "joined")
    return (
      <div className={BAR} role="status">
        <span>{view.status === "consent" ? view.error : view.status === "choose" ? t("Du bist schon auf einem anderen Gerät in diesem Anruf.", "You are already in this call on another device.") : statusText(t, view)}</span>
        {(view.status === "consent" || view.status === "choose") && (
          <button type="button" className="button compact" onClick={() => showCall(true)}>
            {t("Öffnen", "Open")}
          </button>
        )}
        <button type="button" className="button compact" onClick={() => closeCall().catch(() => showError("unknown"))}>
          {t("Schließen", "Close")}
        </button>
      </div>
    );
  return (
    <div className={BAR} role="region" aria-label={t("Anruf", "Call")}>
      <PhoneCall size={18} aria-hidden />
      <span className="text-sm whitespace-nowrap max-phone:flex-1">{t(`Im Anruf · ${people}`, `In the call · ${people}`)}</span>
      {view.call?.recording?.status === "recording" && (
        <span className="inline-flex items-center gap-1 text-xs text-danger" title={t("Wird aufgezeichnet", "Recording||running")}>
          <Record size={14} weight="fill" className="flex-none text-danger" aria-hidden /> {t("Wird aufgezeichnet", "Recording||running")}
        </span>
      )}
      {view.speaker && (
        <button type="button" className={control({ on: view.mic, small: true })} aria-pressed={view.mic} aria-label={view.mic ? t("Stummschalten", "Mute||microphone") : t("Mikrofon an", "Unmute||microphone")} title={view.mic ? t("Stummschalten", "Mute||microphone") : t("Mikrofon an", "Unmute||microphone")} onClick={() => session.toggleMic().catch(() => showError("unknown"))}>
          {view.mic ? <Microphone size={18} /> : <MicrophoneSlash size={18} />}
        </button>
      )}
      {waiting > 0 && (
        <button type="button" className="button compact border-waiting-edge bg-call-waiting whitespace-nowrap" onClick={() => showCall(true)}>
          {waiting === 1 ? t("1 wartet", "1 waiting") : t(`${waiting} warten`, `${waiting} waiting`)}
        </button>
      )}
      {pageId && (
        <a className="button compact" href={`#page=${pageId}`} onClick={() => showCall(true)}>
          {t("Zur Seite", "To the page")}
        </a>
      )}
      <button type="button" className="button compact" onClick={() => showCall(true)}>
        {t("Öffnen", "Open")}
      </button>
      <button type="button" className={control({ leave: true, small: true })} aria-label={t("Auflegen", "Leave")} title={t("Auflegen", "Leave")} onClick={() => closeCall().catch(() => showError("unknown"))}>
        <PhoneDisconnect size={18} />
      </button>
    </div>
  );
}
