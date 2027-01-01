"use client";
// The call screen (#952), loaded with the first call (components/calls/
// call-host.tsx). Docked beside the page or whiteboard in the shell's right
// column (components/side-panel.tsx, kind "call") – the page stays usable
// next to it, with its facilitation tools (follow me, voting, timer,
// private mode) – or, when that column is needed for something else or the
// person goes on, a small bar at the bottom. Remote audio keeps playing in
// both. Everything it shows comes from the session (components/calls/
// call-session.ts); no inline styles: positions go through CSS custom
// properties set from script (app/calls.css).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { loadView } from "../load-view";
import {
  Aperture,
  CaretUp,
  Check,
  CircleNotch,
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
import { REACTIONS } from "@/lib/calls/signal";
import { CALL_AUDIO_ONLY_FROM, CALL_MAX_SCREENS, CALL_REDUCED_FROM, videoAllowed } from "@/lib/calls/limits";
import { useT } from "../i18n";
import { Avatar } from "../ui";
import { SidePanel } from "../side-panel";
import { activeCall, closeCall, reclaimCall, serverActiveCall, showCall, subscribeActiveCall } from "./call-store";
import { devicePeers, isStarting, screensShared, type CallSession, type Notice, type SessionView } from "./call-session";
import { CallSettings, type CallSettingsSection } from "./call-settings";
import { mediaSupported, playOn, screenSupported } from "./media";
import { BreakoutBar, Broadcasts, ConsentGate, MediaPlanHint, noticeText, RecordingNotice, useNoticeRole } from "./call-extras";
import { CallView } from "./call-stage";
import { CallNetworkNotice, CallViewActions, useCallFullView, useCallKeys } from "./call-view-controls";
import { CallPip } from "./call-pip";
import { CallWaitingNotice, useCallWaitingRoom } from "./call-guests";
import { PreJoinPanel } from "./pre-join";
import { CallFeatures, CaptionSender } from "./call-features";
import { CallTabs, useCallTab, waitingCount, type CallTab } from "./call-tabs";
import { useMenuKeys } from "../menu-keys";
import { useToolbarKeys } from "../toolbar-keys";
import { useMedia } from "../use-media";
import { SHEET_MEDIA } from "@/lib/sheet-media";
import "@/app/calls.css";
import dynamic from "next/dynamic";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";

// A conversation's call writes its chat into the conversation (#951),
// loaded only for such a call.
const ConversationCallChat = dynamic(() => loadView(() => import("./call-conversation-chat").then((m) => ({ default: m.ConversationCallChat }))), { ssr: false });

// The displays a call can go to (#1518), loaded when somebody asks for them.
const SendDisplay = dynamic(() => loadView(() => import("./send-display")), { ssr: false });

// On phones "Reagieren" and "Mehr" are the bottom sheet of every menu there,
// loaded when one opens.
const MenuModal = dynamic(() => loadView(() => import("../ui").then((m) => ({ default: m.Modal }))), { ssr: false });

type Self = { id: string; name: string; admin?: boolean };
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
  // The device check before joining (components/calls/pre-join.tsx).
  if (active.prepare) return <PreJoinPanel self={active.prepare.self} />;
  return (
    <>
      {view && <RemoteAudio view={view} />}
      {view?.status === "joined" && session && <CallPip view={view} session={session} />}
      {view && session && <CaptionSender view={view} session={session} />}
      <CallWaitingNotice room={room} />
      {active.docked ? (
        <CallPanel session={session} view={view} self={self} pageId={active.context.kind === "page" ? active.context.id : null} room={room} />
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
  const peers = devicePeers(view.call?.people ?? [], view.peer).filter((d) => d.person.speaker);
  const speakers = new Set(peers.filter((d) => d.media.mic).map((d) => d.id));
  const sharing = new Set(peers.filter((d) => d.media.screen && d.media.screenAudio).map((d) => d.id));
  if (!view.sound) return null;
  return (
    <div className="call-audio" aria-hidden>
      {view.remote
        .filter((r) => r.audio && speakers.has(r.userId))
        .map((r) => (
          <Audio key={r.userId} stream={r.audio!} sink={view.choice.audiooutput} />
        ))}
      {view.remote
        .filter((r) => r.screenAudio && sharing.has(r.userId))
        .map((r) => (
          <Audio key={`${r.userId}-screen`} stream={r.screenAudio!} sink={view.choice.audiooutput} />
        ))}
    </div>
  );
}
function Audio({ stream, sink }: { stream: MediaStream; sink?: string }) {
  const ref = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    void el.play().catch(() => {});
  }, [stream]);
  useEffect(() => {
    if (ref.current) void playOn(ref.current, sink);
  }, [sink]);
  return <audio ref={ref} autoPlay />;
}
function statusText(t: ReturnType<typeof useT>, view: SessionView | null) {
  if (!view || view.status === "joining") return t("Verbinde …", "Connecting …");
  if (view.status === "replaced") return t("Auf ein anderes Gerät übertragen.", "Transferred to another device.");
  if (view.status === "choose") return null;
  if (view.status === "error") return view.error || t("Beitreten hat nicht geklappt.", "Joining did not work.");
  if (view.status === "ended") return t("Der Anruf ist für dich beendet.", "The call has ended for you.");
  if (view.status === "removed") return t("Du wurdest aus dem Anruf entfernt.", "You were removed from the call.");
  return null;
}

function CallPanel({ session, view, self, pageId, room }: { session: CallSession | null; view: SessionView | null; self: Self; pageId: string | null; room: ReturnType<typeof useCallWaitingRoom> }) {
  const t = useT();
  // The settings dialog's open section (components/calls/call-settings.tsx).
  const [settings, setSettings] = useState<CallSettingsSection | null>(null);
  // The button it was opened from: focus goes back there.
  const opener = useRef<HTMLElement | null>(null);
  const openSettings = (section: CallSettingsSection, from: HTMLElement | null) => {
    opener.current = from;
    // The browser's full screen shows the panel alone, a dialog would stay hidden.
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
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
  const inCall = !!joined;
  useEffect(() => {
    if (!inCall) setSettings(null);
  }, [inCall]);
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
      onClose={() => (joined ? showCall(false) : void closeCall())}
    >
      <div className="call-panel" data-call-status={view?.status ?? "joining"} data-side={full && !side ? "closed" : "open"}>
        <div className="call-panel-main">
          <div className="call-panel-stage">
            {status && (
              <div className="call-status" role="status">
                <p>{status}</p>
                {view?.status === "replaced" && (
                  <button type="button" className="button compact primary" onClick={() => void reclaimCall(self)}>
                    {t("Hierher zurückholen", "Bring it back here")}
                  </button>
                )}
                {view && view.status !== "joining" && view.status !== "joined" && view.status !== "consent" && (
                  <button type="button" className="button compact" onClick={() => void closeCall()}>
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
          <div className="call-controls-area">
            <CallNotice notice={notice ?? null} covered={!!settings} />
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
// dropped out, lib/calls/store.ts "Promotion"): sound and microphone stayed
// off – the screen asks once, clearly.
function PromotedPrompt({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  if (!view.promoted) return null;
  return (
    <section className="call-consent call-promoted" role="alert" aria-label={t("Dieses Gerät ist jetzt im Anruf", "This device is now in the call")}>
      <p>
        <Devices size={16} aria-hidden /> {t("Du bist jetzt hier im Anruf – Ton an?", "You're now in the call on this device – turn the sound on?")}
      </p>
      {view.speaker && !view.mic && <p className="call-hint subtle">{t("Dein Mikrofon ist noch aus.", "Your microphone is still off.")}</p>}
      <div className="call-consent-actions">
        <button type="button" className="button compact primary" onClick={() => session.answerPromoted(true)}>
          <SpeakerHigh size={14} aria-hidden /> {t("Ton an", "Sound on")}
        </button>
        {view.speaker && !view.mic && (
          <button
            type="button"
            className="button compact"
            onClick={() => {
              session.answerPromoted(true);
              void session.toggleMic();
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
// the call here (lib/calls/store.ts "Devices").
function DeviceChoiceGate({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const options = view.deviceChoice?.options ?? ["transfer"];
  return (
    <section className="call-consent" aria-label={t("Anderes Gerät", "Other device")}>
      <p>
        <Devices size={16} aria-hidden /> {t("Du bist schon auf einem anderen Gerät in diesem Anruf.", "You are already in this call on another device.")}
      </p>
      {options.includes("add") ? (
        <p className="call-hint subtle">{t("Hinzugefügt startet dieses Gerät stumm, ohne Kamera und ohne Ton – gut zum Bildschirm teilen oder fürs Whiteboard.", "Added, this device starts muted, without camera and sound – handy for sharing a screen or the whiteboard.")}</p>
      ) : (
        <p className="call-hint subtle">{t("Du bist schon mit 3 Geräten im Anruf – mehr gehen nicht.", "You are already in the call with 3 devices – no more are possible.")}</p>
      )}
      <div className="call-consent-actions">
        {options.includes("add") && (
          <button type="button" className="button compact primary" onClick={() => session.chooseDevice("add")}>
            {t("Dieses Gerät hinzufügen", "Add this device")}
          </button>
        )}
        <button type="button" className={`button compact${options.includes("add") ? "" : " primary"}`} onClick={() => session.chooseDevice("transfer")}>
          {t("Hierher übertragen", "Transfer here")}
        </button>
        <button type="button" className="button compact" onClick={() => void closeCall()}>
          {t("Abbrechen", "Cancel")}
        </button>
      </div>
    </section>
  );
}

// A notice of the session over the controls (they never move): a device that
// would not start stays until closed, any other notice goes after 8 s.
// `covered`: the settings are open over it, and say it themselves.
function CallNotice({ notice, covered }: { notice: Notice | null; covered: boolean }) {
  const t = useT();
  const role = useNoticeRole(covered ? null : notice);
  const [closed, setClosed] = useState(0);
  const [, setTick] = useState(0);
  const sticky = !!notice?.text.startsWith("media:") || notice?.text === "effect:unavailable";
  useEffect(() => {
    if (!notice || sticky) return;
    const left = notice.at + 8000 - Date.now();
    if (left <= 0) return;
    const timer = window.setTimeout(() => setTick((n) => n + 1), left);
    return () => window.clearTimeout(timer);
  }, [notice, sticky]);
  if (!notice || notice.at <= closed || (!sticky && Date.now() - notice.at >= 8000)) return null;
  return (
    <div className="call-notice" role={role}>
      <p key={notice.at}>{noticeText(t, notice.text)}</p>
      <button type="button" className="icon-button" aria-label={t("Hinweis schließen", "Close the notice")} title={t("Schließen", "Close")} onClick={() => setClosed(notice.at)}>
        <X size={14} />
      </button>
    </div>
  );
}

function Hints({ view, self }: { view: SessionView; self: Self }) {
  const t = useT();
  // Over the media server the call stays in full quality at any size (lib/calls/limits.ts callMode).
  const people = view.call?.media === "livekit" ? 0 : (view.call?.people.length ?? 0);
  const plan = view.call?.features.plan;
  // Failed, or still without a connection after a while (#1020, lib/calls/stalled.ts).
  const failed = view.remote.filter((r) => r.state === "failed" || view.stalled.includes(r.userId));
  const names = new Map(devicePeers(view.call?.people ?? [], view.peer).map((d) => [d.id, d.person.name]));
  return (
    <>
      {!view.speaker && (
        <p className="call-hint">
          <Ear size={16} aria-hidden /> {t("Du hörst und siehst zu. Hebe die Hand, um zu sprechen.", "You are listening and watching. Raise your hand to speak.")}
        </p>
      )}
      {people >= CALL_AUDIO_ONLY_FROM ? (
        <p className="call-hint">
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
        <p className="call-hint">{t(`Ab ${CALL_REDUCED_FROM} Personen wird Video kleiner gesendet, damit alle verbunden bleiben.`, `From ${CALL_REDUCED_FROM} people on, video is sent smaller so everyone stays connected.`)}</p>
      ) : null}
      {failed.length > 0 && (
        <p className="call-hint warn" role="status">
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
  const bar = useToolbarKeys<HTMLDivElement>();
  const video = videoAllowed(view.mode);
  const supported = mediaSupported();
  // Enough screens are shared already (by others or another device of this person).
  const screensFull = !view.screen && screensShared(view) >= CALL_MAX_SCREENS;
  return (
    <div ref={bar} className="call-controls call-toolbar" role="toolbar" aria-label={t("Anruf steuern", "Call controls")}>
      <div className="call-toolbar-main">
        {view.speaker && supported && (
          <>
            <div className="call-split">
              <button type="button" className={`call-control${view.mic ? " on" : ""}`} title={view.mic ? t("Stummschalten", "Mute||microphone") : t("Mikrofon an", "Unmute||microphone")} aria-label={view.mic ? t("Stummschalten", "Mute||microphone") : t("Mikrofon an", "Unmute||microphone")} aria-busy={isStarting(view, "mic") || undefined} onClick={() => void session.toggleMic()}>
                {isStarting(view, "mic") ? <CircleNotch size={20} className="spin" aria-hidden /> : view.mic ? <Microphone size={20} /> : <MicrophoneSlash size={20} />}
              </button>
              <SettingsArrow label={t("Audioeinstellungen", "Audio settings")} open={settings === "audio"} onOpen={(from) => onSettings("audio", from)} />
            </div>
            <div className="call-split">
              <button type="button" className={`call-control${view.cam ? " on" : ""}`} disabled={!video} title={video ? (view.cam ? t("Kamera aus", "Camera off") : t("Kamera an", "Camera on")) : t("Nur Audio in diesem Anruf", "Audio only in this call")} aria-label={view.cam ? t("Kamera aus", "Camera off") : t("Kamera an", "Camera on")} aria-busy={isStarting(view, "cam") || undefined} onClick={() => void session.toggleCam()}>
                {isStarting(view, "cam") ? <CircleNotch size={20} className="spin" aria-hidden /> : view.cam ? <VideoCamera size={20} /> : <VideoCameraSlash size={20} />}
              </button>
              <SettingsArrow label={t("Video und Hintergrund", "Video and background")} open={settings === "video"} onOpen={(from) => onSettings("video", from)} />
            </div>
            {screenSupported() && (
              <button type="button" className={`call-control${view.screen ? " on" : ""}`} disabled={!video || screensFull} title={screensFull ? t("Es teilen schon drei ihren Bildschirm – mehr gehen nicht gleichzeitig.", "Three people are already sharing their screen – no more at the same time.") : view.screen ? t("Teilen beenden", "Stop sharing") : t("Bildschirm teilen", "Share screen")} aria-label={view.screen ? t("Teilen beenden", "Stop sharing") : t("Bildschirm teilen", "Share screen")} aria-busy={isStarting(view, "screen") || undefined} onClick={() => void session.toggleScreen()}>
                {isStarting(view, "screen") ? <CircleNotch size={20} className="spin" aria-hidden /> : <MonitorArrowUp size={20} />}
              </button>
            )}
          </>
        )}
        {(view.added || view.handedOver || !view.sound) && (
          <button type="button" className={`call-control${view.sound ? " on" : ""}`} title={view.sound ? t("Ton auf diesem Gerät aus", "Sound off on this device") : t("Ton auf diesem Gerät an", "Sound on on this device")} aria-label={view.sound ? t("Ton auf diesem Gerät aus", "Sound off on this device") : t("Ton auf diesem Gerät an", "Sound on on this device")} onClick={() => session.toggleSound()}>
            {view.sound ? <SpeakerHigh size={20} /> : <SpeakerSlash size={20} />}
          </button>
        )}
        <ReactMenu view={view} session={session} />
        <MoreMenu view={view} session={session} settings={!!settings} onSettings={(from) => onSettings("audio", from)} onTools={onTools} />
        {side && (
          <button type="button" className="call-control" title={t("Personen, Chat und Werkzeuge zeigen", "Show people, chat and tools")} aria-label={t("Personen, Chat und Werkzeuge zeigen", "Show people, chat and tools")} onClick={side.open}>
            <Users size={20} />
            {side.badge > 0 && <small className="call-count">{side.badge}</small>}
          </button>
        )}
      </div>
      <button type="button" className="call-control leave" title={t("Auflegen", "Leave")} aria-label={t("Auflegen", "Leave")} onClick={() => void closeCall()}>
        <PhoneDisconnect size={20} weight="fill" />
      </button>
    </div>
  );
}

// A menu above the bar, or its sheet on a phone.
function CallMenu({ sheet, title, side, className = "", menu, close, children }: { title: string; side: "start" | "end"; className?: string; sheet: boolean; menu: ReturnType<typeof useMenuKeys<HTMLDivElement>>; close: () => void; children: ReactNode }) {
  const list = (
    <div
      ref={menu.ref}
      className={sheet ? `call-menu-sheet-list ${className}` : `call-popover ${side} ${className}`}
      role="menu"
      aria-label={title}
      onKeyDown={menu.onKeyDown}
    >
      {children}
    </div>
  );
  return sheet ? (
    <MenuModal open title={title} onClose={close} className="context-menu-sheet call-menu-sheet">
      {list}
    </MenuModal>
  ) : (
    list
  );
}

// "Reagieren": the reactions and raising (or lowering) the hand, in one
// menu above the bar. The button shows a raised hand.
function ReactMenu({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const sheet = useMedia(SHEET_MEDIA);
  const button = useRef<HTMLButtonElement | null>(null);
  const menu = useMenuKeys<HTMLDivElement>({ open, close: () => setOpen(false), trigger: button, orientation: "both", dismissOnOutside: !sheet });
  const label = view.hand ? t("Reagieren oder Hand senken", "React or lower your hand") : t("Reagieren oder Hand heben", "React or raise your hand");
  return (
    <>
      <button ref={button} type="button" className={`call-control${open || view.hand ? " on" : ""}`} aria-haspopup="menu" aria-expanded={open} title={view.hand ? t("Reagieren · deine Hand ist gehoben", "React · your hand is raised") : label} aria-label={label} onClick={() => setOpen(!open)}>
        {view.hand ? <HandPalm size={20} weight="fill" /> : <Smiley size={20} />}
      </button>
      {open && (
        <CallMenu sheet={sheet} title={t("Reagieren", "React")} side="start" className="call-react-menu" menu={menu} close={() => setOpen(false)}>
          <div className="call-reactions" role="group" aria-label={t("Reaktionen", "Reactions")}>
            {REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                role="menuitem"
                className="call-reaction"
                onClick={() => {
                  void session.react(emoji);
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
            className="call-menu-item"
            onClick={() => {
              void session.toggleHand();
              setOpen(false);
            }}
          >
            <HandPalm size={18} weight={view.hand ? "fill" : "regular"} aria-hidden /> {view.hand ? t("Hand senken", "Lower hand") : t("Hand heben", "Raise hand")}
          </button>
        </CallMenu>
      )}
    </>
  );
}

// The arrow beside the microphone and the camera: their settings at once.
function SettingsArrow({ label, open, onOpen }: { label: string; open: boolean; onOpen: (from: HTMLElement) => void }) {
  return (
    <button type="button" className="call-split-arrow" aria-haspopup="dialog" aria-expanded={open} title={label} aria-label={label} onClick={(e) => onOpen(e.currentTarget)}>
      <CaretUp size={12} weight="bold" aria-hidden />
    </button>
  );
}

// "Mehr": the background, the devices and settings, audio only, and the
// call's tools (the "Werkzeuge" tab).
function MoreMenu({ view, session, settings, onSettings, onTools }: { view: SessionView; session: CallSession; settings: boolean; onSettings: (from: HTMLElement | null) => void; onTools: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false),
    [sending, setSending] = useState(false);
  const sheet = useMedia(SHEET_MEDIA);
  const button = useRef<HTMLButtonElement | null>(null);
  const menu = useMenuKeys<HTMLDivElement>({ open, close: () => setOpen(false), trigger: button, dismissOnOutside: !sheet });
  const stopSending = useCallback(() => setSending(false), []);
  const video = videoAllowed(view.mode);
  const background = (view.blur ? view.effect : view.lastEffect).kind === "image" ? t("Virtueller Hintergrund", "Virtual background") : t("Hintergrund weichzeichnen", "Blur background");
  // What an entry of the sheet opens comes after the sheet, not under it.
  const pick = (run: () => void) => () => {
    if (sheet) setTimeout(run, 0);
    else run();
    setOpen(false);
  };
  return (
    <>
      <button ref={button} type="button" className={`call-control${open || settings ? " on" : ""}`} aria-haspopup="menu" aria-expanded={open} title={t("Mehr: Hintergrund, Geräte, Werkzeuge", "More: background, devices, tools")} aria-label={t("Mehr", "More")} onClick={() => setOpen(!open)}>
        <DotsThree size={20} weight="bold" />
        {view.blur && <span className="call-control-dot" aria-hidden />}
      </button>
      {open && (
        <CallMenu sheet={sheet} title={t("Mehr", "More")} side="end" menu={menu} close={() => setOpen(false)}>
          {view.speaker && mediaSupported() && (
            <button type="button" role="menuitemcheckbox" aria-checked={view.blur} disabled={!video} className="call-menu-item" onClick={pick(() => void session.toggleBlur())}>
              <Aperture size={18} aria-hidden /> <span className="call-menu-text">{background}</span>
              <Check size={16} className="call-menu-check" aria-hidden />
            </button>
          )}
          <button type="button" role="menuitemcheckbox" aria-checked={view.audioOnly} className="call-menu-item" onClick={pick(() => void session.setAudioOnly(!view.audioOnly))}>
            <WifiLow size={18} aria-hidden /> <span className="call-menu-text">{t("Nur Ton", "Audio only")}</span>
            <Check size={16} className="call-menu-check" aria-hidden />
          </button>
          <button type="button" role="menuitem" aria-haspopup="dialog" className="call-menu-item" onClick={pick(() => onSettings(button.current))}>
            <GearSix size={18} aria-hidden /> <span className="call-menu-text">{t("Geräte und Einstellungen", "Devices and settings")}</span>
          </button>
          {view.call?.displays && !session.guest && (
            <button type="button" role="menuitem" className="call-menu-item" onClick={pick(() => setSending(true))}>
              <MonitorPlay size={18} aria-hidden /> <span className="call-menu-text">{t("An Display senden", "Send to a display")}</span>
            </button>
          )}
          <button type="button" role="menuitem" className="call-menu-item" onClick={pick(onTools)}>
            <Wrench size={18} aria-hidden /> <span className="call-menu-text">{t("Werkzeuge", "Tools")}</span>
          </button>
        </CallMenu>
      )}
      {sending && <SendDisplay view={view} session={session} onClose={stopSending} />}
    </>
  );
}

// Reactions float up over the panel for a few seconds.
function Floating({ view }: { view: SessionView }) {
  if (!view.reactions.length) return null;
  return (
    <div className="call-floating" aria-live="polite">
      {view.reactions.map((r) => (
        <span key={r.id} className="call-floating-item">
          <span className="call-floating-emoji">{r.emoji}</span> {r.name}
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
  const [takes, setTakes] = useState<boolean | null>(conversation ? null : false);
  useEffect(() => {
    if (!conversation) return setTakes(false);
    let live = true;
    void fetch(`/api/chat/channel?id=${encodeURIComponent(conversation)}`, { cache: "no-store" })
      .then(async (answer) => {
        const channel = answer.ok ? ((await answer.json()) as { encrypted?: boolean }) : null;
        if (live) setTakes(!!channel && !channel.encrypted);
      })
      .catch(() => live && setTakes(false));
    return () => {
      live = false;
    };
  }, [conversation]);
  if (takes === null) return null;
  if (takes && conversation) return <ConversationCallChat channelId={conversation} self={view.self} mayWrite={view.speaker} />;
  return <Chat view={view} session={session} active={active} />;
}

// The call's chat: kept in this tab only, gone when the call ends. Read
// (no more unread count) while its tab is shown.
export function Chat({ view, session, active }: { view: SessionView; session: CallSession; active: boolean }) {
  const t = useT();
  const [text, setText] = useState("");
  const list = useRef<HTMLOListElement | null>(null);
  // By its id: only the latest lines are kept, so their number stops growing.
  const newest = view.chat.at(-1)?.id;
  useEffect(() => {
    if (!active) return;
    list.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
    session.readChat();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newest, active]);
  const submit = async () => {
    const line = text.trim();
    if (!line) return;
    setText("");
    await session.say(line);
  };
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  };
  return (
    <section className="call-chat" aria-label={t("Chat im Anruf", "Chat in the call")}>
      <p className="call-hint subtle">{t("Nur für diesen Anruf – wird nicht gespeichert.", "Only for this call – not stored.")}</p>
      <div role="log" aria-label={t("Nachrichten", "Messages")}>
        <ol ref={list} className="call-chat-list">
          {view.chat.map((line) => (
            <li key={line.id} className={line.mine ? "mine" : undefined}>
              <span className="call-chat-name">{line.mine ? t("Du", "You") : line.name}</span>
              <span className="call-chat-text">{line.text}</span>
            </li>
          ))}
        </ol>
      </div>
      {view.speaker ? (
        <form
          className="call-chat-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <textarea value={text} rows={1} maxLength={2000} placeholder={t("Nachricht an alle im Anruf", "Message to everyone in the call")} aria-label={t("Nachricht an alle im Anruf", "Message to everyone in the call")} onChange={(e) => setText(e.target.value)} onKeyDown={key} />
          <button type="submit" className="icon-button" aria-label={t("Senden", "Send")} title={t("Senden", "Send")} disabled={!text.trim()}>
            <PaperPlaneRight size={18} />
          </button>
        </form>
      ) : (
        <p className="call-hint subtle">{t("Mitschreiben kannst du, sobald du sprechen darfst.", "You can write once you may speak.")}</p>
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
  const away = view.reconnecting || view.mediaLost;
  if (view.status !== "joined")
    return (
      <div className="call-bar" role="status">
        <span>{view.status === "consent" ? view.error : view.status === "choose" ? t("Du bist schon auf einem anderen Gerät in diesem Anruf.", "You are already in this call on another device.") : statusText(t, view)}</span>
        {(view.status === "consent" || view.status === "choose") && (
          <button type="button" className="button compact" onClick={() => showCall(true)}>
            {t("Öffnen", "Open")}
          </button>
        )}
        <button type="button" className="button compact" onClick={() => void closeCall()}>
          {t("Schließen", "Close")}
        </button>
      </div>
    );
  return (
    <div className="call-bar" role="region" aria-label={t("Anruf", "Call")}>
      <PhoneCall size={18} aria-hidden />
      <span className="call-bar-label" role={away ? "status" : undefined}>
        {away ? t("Verbindung wird wiederhergestellt …", "Reconnecting …") : t(`Im Anruf · ${people}`, `In the call · ${people}`)}
      </span>
      {view.call?.recording?.status === "recording" && (
        <span className="call-bar-rec" title={t("Wird aufgezeichnet", "Recording||running")}>
          <Record size={14} weight="fill" className="call-rec-dot" aria-hidden /> {t("Wird aufgezeichnet", "Recording||running")}
        </span>
      )}
      {view.speaker && (
        <button type="button" className={`call-control small${view.mic ? " on" : ""}`} aria-label={view.mic ? t("Stummschalten", "Mute||microphone") : t("Mikrofon an", "Unmute||microphone")} title={view.mic ? t("Stummschalten", "Mute||microphone") : t("Mikrofon an", "Unmute||microphone")} aria-busy={isStarting(view, "mic") || undefined} onClick={() => void session.toggleMic()}>
          {isStarting(view, "mic") ? <CircleNotch size={18} className="spin" aria-hidden /> : view.mic ? <Microphone size={18} /> : <MicrophoneSlash size={18} />}
        </button>
      )}
      {waiting > 0 && (
        <button type="button" className="button compact call-bar-waiting" onClick={() => showCall(true)}>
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
      <button type="button" className="call-control small leave" aria-label={t("Auflegen", "Leave")} title={t("Auflegen", "Leave")} onClick={() => void closeCall()}>
        <PhoneDisconnect size={18} />
      </button>
    </div>
  );
}
