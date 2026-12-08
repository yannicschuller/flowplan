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
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from "react";
import {
  Aperture,
  CaretLeft,
  CaretRight,
  ChatText,
  Devices,
  DotsThree,
  Ear,
  GearSix,
  HandPalm,
  Microphone,
  MicrophoneSlash,
  MonitorArrowUp,
  PaperPlaneRight,
  PhoneCall,
  PhoneDisconnect,
  Record,
  SidebarSimple,
  Smiley,
  SpeakerHigh,
  SpeakerSlash,
  VideoCamera,
  VideoCameraSlash,
  X,
} from "@phosphor-icons/react";
import { REACTIONS } from "@/lib/calls/signal";
import { CALL_AUDIO_ONLY_FROM, CALL_MAX_SCREENS, CALL_REDUCED_FROM, videoAllowed } from "@/lib/calls/limits";
import type { Participant } from "@/lib/calls/store";
import { useT } from "../i18n";
import { Avatar } from "../ui";
import { SidePanel } from "../side-panel";
import { activeCall, closeCall, reclaimCall, serverActiveCall, showCall, subscribeActiveCall } from "./call-store";
import { devicePeers, screenShares, screensShared, type CallSession, type Notice, type PointerShown, type SessionView } from "./call-session";
import { CallMediaSettings } from "./call-media-settings";
import { mediaSupported, outputSelectable, playOn, screenSupported, type Device } from "./media";
import { BreakoutBar, Broadcasts, CallTools, ConsentGate, noticeText, QuestionList, RecordingNotice } from "./call-extras";
import type { RemoteMedia } from "./transport";
import { CallGuestLinkTool, CallWaitingGuests, CallWaitingNotice, useCallWaitingRoom } from "./call-guests";
import { PreJoinPanel } from "./pre-join";
import { CallFeatures, CallFeatureTools, CaptionSender } from "./call-features";
import "@/app/calls.css";
import dynamic from "next/dynamic";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";

// A conversation's call writes its chat into the conversation (#951),
// loaded only for such a call.
const ConversationCallChat = dynamic(() => import("./call-conversation-chat").then((m) => ({ default: m.ConversationCallChat })), { ssr: false });

type Self = { id: string; name: string; admin?: boolean };
const noop = () => () => {};
const none = () => null;

export function CallScreen({ self }: { self: Self }) {
  const active = useSyncExternalStore(subscribeActiveCall, activeCall, serverActiveCall);
  const session = active?.session ?? null;
  const view = useSyncExternalStore(session?.subscribe ?? noop, session?.snapshot ?? none, none);
  // Who waits to be let in (moderators): a banner in the call, a notice.
  const room = useCallWaitingRoom(view);
  if (!active) return null;
  // The device check before joining (components/calls/pre-join.tsx).
  if (active.prepare) return <PreJoinPanel self={active.prepare.self} />;
  return (
    <>
      {view && <RemoteAudio view={view} />}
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
function Video({ stream, mirrored = false, className = "" }: { stream: MediaStream; mirrored?: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    void el.play().catch(() => {});
  }, [stream]);
  return <video ref={ref} className={`call-video${mirrored ? " mirrored" : ""} ${className}`.trim()} autoPlay playsInline muted />;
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
  const [chatOpen, setChatOpen] = useState(false);
  const [settings, setSettings] = useState(false);
  const [reactions, setReactions] = useState(false);
  const [tools, setTools] = useState(false);
  const people = view?.call?.people ?? [];
  const status = statusText(t, view);
  const joined = view?.status === "joined" && session;
  const notice = session?.notice();
  return (
    <SidePanel
      kind="call"
      owner="call"
      label={t("Anruf", "Call")}
      title={people.length ? t(`Anruf · ${people.length}`, `Call · ${people.length}`) : t("Anruf", "Call")}
      icon={<PhoneCall size={18} className="side-panel-icon" aria-hidden />}
      autoFocus={false}
      actions={
        joined ? (
          <button type="button" className="icon-button" title={t("Als kleine Leiste zeigen", "Show as a small bar")} aria-label={t("Als kleine Leiste zeigen", "Show as a small bar")} onClick={() => showCall(false)}>
            <SidebarSimple size={18} />
          </button>
        ) : null
      }
      // Closing the column keeps the call: it goes on as the small bar.
      onClose={() => (joined ? showCall(false) : void closeCall())}
    >
      <div className="call-panel" data-call-status={view?.status ?? "joining"}>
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
            <CallWaitingGuests room={room} />
            <Hints view={view} self={self} />
            <PromotedPrompt view={view} session={session} />
            <RecordingNotice view={view} session={session} />
            <BreakoutBar view={view} />
            <Broadcasts view={view} session={session} />
            <CallFeatures view={view} session={session} />
            <Stage view={view} session={session} />
            <Tiles view={view} self={self} session={session} />
            <Hands view={view} session={session} />
            <QuestionList view={view} session={session} />
            <div className="call-controls-area">
              <CallNotice notice={notice ?? null} />
              <Controls
                view={view}
                session={session}
                chatOpen={chatOpen}
                onChat={() => {
                  setChatOpen(!chatOpen);
                  session.readChat();
                }}
                settings={settings}
                onSettings={() => setSettings(!settings)}
                reactions={reactions}
                onReactions={() => setReactions(!reactions)}
                tools={tools}
                onTools={() => setTools(!tools)}
              />
            </div>
            {reactions && <ReactionPicker session={session} onDone={() => setReactions(false)} />}
            {tools && <CallGuestLinkTool view={view} />}
            {tools && <CallTools view={view} session={session} admin={!!self.admin} />}
            {tools && <CallFeatureTools view={view} session={session} />}
            {settings && <Settings view={view} session={session} />}
            {chatOpen && <CallChat view={view} session={session} />}
            <Floating view={view} />
          </>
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
function CallNotice({ notice }: { notice: Notice | null }) {
  const t = useT();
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
    <div className="call-notice" role="alert">
      <p>{noticeText(t, notice.text)}</p>
      <button type="button" className="icon-button" aria-label={t("Hinweis schließen", "Close the notice")} title={t("Schließen", "Close")} onClick={() => setClosed(notice.at)}>
        <X size={14} />
      </button>
    </div>
  );
}

function Hints({ view, self }: { view: SessionView; self: Self }) {
  const t = useT();
  const people = view.call?.people.length ?? 0;
  const failed = view.remote.filter((r) => r.state === "failed");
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
          {self.admin && <> {t("Für größere Anrufe mit Video kann die Instanz einen Medienserver (LiveKit) bekommen.", "For larger calls with video, the instance can get a media server (LiveKit).")}</>}
        </p>
      ) : people >= CALL_REDUCED_FROM ? (
        <p className="call-hint">{t(`Ab ${CALL_REDUCED_FROM} Personen wird Video kleiner gesendet, damit alle verbunden bleiben.`, `From ${CALL_REDUCED_FROM} people on, video is sent smaller so everyone stays connected.`)}</p>
      ) : null}
      {failed.length > 0 && (
        <p className="call-hint warn" role="status">
          {view.turn
            ? t(`Keine Verbindung zu ${failed.map((r) => names.get(r.userId) ?? "?").join(", ")} – es wird weiter versucht.`, `No connection to ${failed.map((r) => names.get(r.userId) ?? "?").join(", ")} – still trying.`)
            : t(
                `Keine Verbindung zu ${failed.map((r) => names.get(r.userId) ?? "?").join(", ")}. Hinter strengen Firewalls braucht ein Anruf ohne Medienserver einen TURN-Server – die Administration kann ihn einrichten.`,
                `No connection to ${failed.map((r) => names.get(r.userId) ?? "?").join(", ")}. Behind strict firewalls, a call without a media server needs a TURN server – the administrators can set one up.`,
              )}
        </p>
      )}
    </>
  );
}

// The shared screens (several at once, components/calls/call-session.ts
// screenShares), each large with the pointers of everyone on it.
function Stage({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const shares = screenShares(view);
  if (!shares.length || !videoAllowed(view.mode)) return null;
  const pointers = view.pointers.filter((p) => p.at > Date.now() - 3000);
  return (
    <>
      {shares.map((share) => (
        <figure key={share.peer} className="call-stage" data-screen={share.peer}>
          <ScreenWithPointers stream={share.stream} sharer={share.peer} pointers={pointers.filter((p) => !p.screen || p.screen === share.peer)} canMark={view.speaker} onPoint={session.point} label={t(`Bildschirm von ${share.name}`, `${share.name}'s screen`)} />
          <figcaption>
            {share.mine
              ? share.audio
                ? t("Du teilst deinen Bildschirm mit Ton. Die anderen können darauf zeigen.", "You are sharing your screen with sound. The others can point at it.")
                : t("Du teilst deinen Bildschirm. Die anderen können darauf zeigen.", "You are sharing your screen. The others can point at it.")
              : share.audio
                ? t(`${share.name} teilt den Bildschirm mit Ton – zeige darauf mit der Maus.`, `${share.name} is sharing their screen with sound – point at it with the mouse.`)
                : t(`${share.name} teilt den Bildschirm – zeige darauf mit der Maus.`, `${share.name} is sharing their screen – point at it with the mouse.`)}
          </figcaption>
        </figure>
      ))}
    </>
  );
}
function ScreenWithPointers({
  stream,
  sharer,
  pointers,
  canMark,
  onPoint,
  label,
}: {
  stream: MediaStream;
  sharer: string;
  pointers: PointerShown[];
  canMark: boolean;
  onPoint: CallSession["point"];
  label: string;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const held = useRef(false);
  const at = (e: PointerEvent<HTMLDivElement>) => {
    const rect = box.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)), y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)) };
  };
  return (
    <div
      ref={box}
      className={`call-screen${canMark ? " can-mark" : ""}`}
      role="img"
      aria-label={label}
      onPointerMove={(e) => {
        if (!canMark) return;
        const p = at(e);
        onPoint(sharer, p.x, p.y, held.current);
      }}
      onPointerDown={(e) => {
        if (!canMark) return;
        held.current = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        const p = at(e);
        onPoint(sharer, p.x, p.y, true);
      }}
      onPointerUp={() => (held.current = false)}
      onPointerCancel={() => (held.current = false)}
    >
      <Video stream={stream} className="call-screen-video" />
      {pointers.map((p, i) => (
        <PointerDot key={`${p.from}-${p.at}-${i}`} pointer={p} />
      ))}
    </div>
  );
}
function PointerDot({ pointer }: { pointer: PointerShown }) {
  const ref = useCallback(
    (el: HTMLSpanElement | null) => {
      if (!el) return;
      el.style.setProperty("--call-pointer-x", `${(pointer.x * 100).toFixed(2)}%`);
      el.style.setProperty("--call-pointer-y", `${(pointer.y * 100).toFixed(2)}%`);
    },
    [pointer.x, pointer.y],
  );
  return (
    <span ref={ref} className={`call-pointer${pointer.mark ? " mark" : ""}`} data-avatar-tint={(pointer.name.charCodeAt(0) || 0) % 4}>
      {!pointer.mark && <span className="call-pointer-name">{pointer.name}</span>}
    </span>
  );
}

// The people of the call (of this breakout room), a page of tiles at a
// time. With the media server the one speaking shows large, and only the
// cameras on screen are received (#954); a webinar shows its stage, the
// audience as a number.
export const TILES_PER_PAGE = 12;
function Tiles({ view, self, session }: { view: SessionView; self: Self; session: CallSession }) {
  const t = useT();
  const all = (view.call?.people ?? []).filter((p) => (p.room ?? 0) === view.room);
  const webinar = !!view.call?.webinar;
  const people = webinar ? all.filter((p) => p.speaker || p.id === self.id) : all;
  const audience = webinar ? all.filter((p) => !p.speaker).length : 0;
  const remote = new Map(view.remote.map((r) => [r.userId, r]));
  // The one speaking stays large until someone else speaks.
  const lastSpeaker = useRef<string | null>(null);
  const speaking = view.speaking.find((id) => people.some((p) => p.id === id));
  if (speaking) lastSpeaker.current = speaking;
  const large = view.call?.media === "livekit" && people.length > 2 ? (people.find((p) => p.id === lastSpeaker.current) ?? null) : null;
  const rest = large ? people.filter((p) => p.id !== large.id) : people;
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rest.length / TILES_PER_PAGE));
  const at = Math.min(page, pages - 1);
  const current = rest.slice(at * TILES_PER_PAGE, (at + 1) * TILES_PER_PAGE);
  const visible = [...(large ? [large] : []), ...current].filter((p) => (p.id !== self.id || view.added) && p.media.cam).map((p) => p.id);
  const visibleKey = visible.join(",");
  useEffect(() => {
    session.setVisible(visibleKey ? visibleKey.split(",") : [], large?.id ?? null);
  }, [session, visibleKey, large?.id]);
  return (
    <>
      {large && (
        <ul className="call-tiles large" aria-label={t("Spricht gerade", "Speaking now")}>
          <Tile person={large} me={large.id === self.id} remote={remote.get(large.id)} view={view} speaking />
        </ul>
      )}
      <ul className={`call-tiles${current.length > 4 ? " many" : ""}`} aria-label={t("Im Anruf", "In the call")}>
        {current.map((p) => (
          <Tile key={p.id} person={p} me={p.id === self.id} remote={remote.get(p.id)} view={view} speaking={view.speaking.includes(p.id)} />
        ))}
      </ul>
      {pages > 1 && (
        <div className="call-pages" role="group" aria-label={t("Seiten", "Pages")}>
          <button type="button" className="icon-button" disabled={at === 0} aria-label={t("Vorherige Seite", "Previous page")} title={t("Vorherige Seite", "Previous page")} onClick={() => setPage(at - 1)}>
            <CaretLeft size={16} />
          </button>
          <span>{t(`Seite ${at + 1} von ${pages}`, `Page ${at + 1} of ${pages}`)}</span>
          <button type="button" className="icon-button" disabled={at >= pages - 1} aria-label={t("Nächste Seite", "Next page")} title={t("Nächste Seite", "Next page")} onClick={() => setPage(at + 1)}>
            <CaretRight size={16} />
          </button>
        </div>
      )}
      {audience > 0 && <p className="call-hint subtle">{t(`${audience} im Publikum`, `${audience} in the audience`)}</p>}
    </>
  );
}
// A person once, however many devices they are on ("Yannic (2 Geräte)"):
// their main device's camera, muted only when no device sends sound, a hand
// raised on any of them.
function Tile({ person, me, remote, view, speaking = false }: { person: Participant; me: boolean; remote?: RemoteMedia; view: SessionView; speaking?: boolean }) {
  const t = useT();
  // This tab's own camera when it is the main device (or an added one that shows its camera).
  const own = me && (!view.added || view.cam);
  const camera = own ? (view.cam ? view.preview : null) : person.media.cam && person.speaker ? (remote?.camera ?? null) : null;
  const connecting = !me && person.speaker && remote && remote.state !== "connected";
  const devices = 1 + (person.devices?.length ?? 0);
  const mic = person.media.mic || !!person.devices?.some((d) => d.media.mic);
  const hand = !!person.hand || !!person.devices?.some((d) => d.hand);
  const name = me
    ? devices > 1
      ? t(`${person.name} (du, ${devices} Geräte)`, `${person.name} (you, ${devices} devices)`)
      : t(`${person.name} (du)`, `${person.name} (you)`)
    : devices > 1
      ? t(`${person.name} (${devices} Geräte)`, `${person.name} (${devices} devices)`)
      : person.name;
  return (
    <li className={`call-tile${camera ? " has-video" : ""}${me ? " me" : ""}${speaking ? " speaking" : ""}`} data-devices={devices}>
      {camera && videoAllowed(view.mode) ? <Video stream={camera} mirrored={own} /> : <Avatar name={person.name} userId={person.id} />}
      <span className="call-tile-name">
        {name}
        {devices > 1 && (
          <span className="call-badge" title={t(`Auf ${devices} Geräten im Anruf`, `In the call on ${devices} devices`)}>
            <Devices size={12} aria-label={t(`Auf ${devices} Geräten im Anruf`, `In the call on ${devices} devices`)} />
          </span>
        )}
        {!person.speaker && (
          <span className="call-badge" title={t("Hört zu", "Listening")}>
            <Ear size={12} aria-label={t("Hört zu", "Listening")} />
          </span>
        )}
        {person.speaker && !mic && (
          <span className="call-badge" title={t("Stummgeschaltet", "Muted")}>
            <MicrophoneSlash size={12} aria-label={t("Stummgeschaltet", "Muted")} />
          </span>
        )}
        {hand && (
          <span className="call-badge hand" title={t("Hand gehoben", "Hand raised")}>
            <HandPalm size={12} weight="fill" aria-label={t("Hand gehoben", "Hand raised")} />
          </span>
        )}
        {connecting && <span className="call-badge subtle">{t("verbindet …", "connecting …")}</span>}
      </span>
    </li>
  );
}

// Raised hands: whoever may speak lets listeners speak (or takes it back).
function Hands({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  if (view.right !== "speak") return null;
  // A webinar's stage is the moderators' business.
  if (view.call?.webinar && !view.moderator) return null;
  const raised = (view.call?.people ?? []).filter((p) => p.id !== view.self.id && (p.hand || p.devices?.some((d) => d.hand) || p.admitted));
  if (!raised.length) return null;
  return (
    <ul className="call-hands" aria-label={t("Gehobene Hände", "Raised hands")}>
      {raised.map((p) => (
        <li key={p.id}>
          <HandPalm size={14} weight={p.hand || p.devices?.some((d) => d.hand) ? "fill" : "regular"} aria-hidden />
          <span className="call-hands-name">{p.name}</span>
          {!p.speaker ? (
            <button type="button" className="button compact" onClick={() => void session.allow(p.id, true)}>
              {view.call?.webinar ? t("Auf die Bühne holen", "Bring on stage") : t("Sprechen lassen", "Let speak")}
            </button>
          ) : (
            p.admitted && (
              <button type="button" className="button compact" onClick={() => void session.allow(p.id, false)}>
                {t("Wieder zuhören lassen", "Back to listening")}
              </button>
            )
          )}
        </li>
      ))}
    </ul>
  );
}

function Controls({
  view,
  session,
  chatOpen,
  onChat,
  settings,
  onSettings,
  reactions,
  onReactions,
  tools,
  onTools,
}: {
  view: SessionView;
  session: CallSession;
  chatOpen: boolean;
  onChat: () => void;
  settings: boolean;
  onSettings: () => void;
  reactions: boolean;
  onReactions: () => void;
  tools: boolean;
  onTools: () => void;
}) {
  const t = useT();
  const video = videoAllowed(view.mode);
  const supported = mediaSupported();
  // Enough screens are shared already (by others or another device of this person).
  const screensFull = !view.screen && screensShared(view) >= CALL_MAX_SCREENS;
  return (
    <div className="call-controls" role="toolbar" aria-label={t("Anruf steuern", "Call controls")}>
      {view.speaker && supported && (
        <>
          <button type="button" className={`call-control${view.mic ? " on" : ""}`} aria-pressed={view.mic} title={view.mic ? t("Stummschalten", "Mute") : t("Mikrofon an", "Unmute")} aria-label={view.mic ? t("Stummschalten", "Mute") : t("Mikrofon an", "Unmute")} onClick={() => void session.toggleMic()}>
            {view.mic ? <Microphone size={20} /> : <MicrophoneSlash size={20} />}
          </button>
          <button type="button" className={`call-control${view.cam ? " on" : ""}`} aria-pressed={view.cam} disabled={!video} title={video ? (view.cam ? t("Kamera aus", "Camera off") : t("Kamera an", "Camera on")) : t("Nur Audio in diesem Anruf", "Audio only in this call")} aria-label={view.cam ? t("Kamera aus", "Camera off") : t("Kamera an", "Camera on")} onClick={() => void session.toggleCam()}>
            {view.cam ? <VideoCamera size={20} /> : <VideoCameraSlash size={20} />}
          </button>
          {screenSupported() && (
            <button type="button" className={`call-control${view.screen ? " on" : ""}`} aria-pressed={view.screen} disabled={!video || screensFull} title={screensFull ? t("Es teilen schon drei ihren Bildschirm – mehr gehen nicht gleichzeitig.", "Three people are already sharing their screen – no more at the same time.") : view.screen ? t("Teilen beenden", "Stop sharing") : t("Bildschirm teilen", "Share screen")} aria-label={view.screen ? t("Teilen beenden", "Stop sharing") : t("Bildschirm teilen", "Share screen")} onClick={() => void session.toggleScreen()}>
              <MonitorArrowUp size={20} />
            </button>
          )}
          <button
            type="button"
            className={`call-control${view.blur ? " on" : ""}`}
            aria-pressed={view.blur}
            disabled={!video}
            title={(view.blur ? view.effect : view.lastEffect).kind === "image" ? t("Virtueller Hintergrund", "Virtual background") : t("Hintergrund weichzeichnen", "Blur background")}
            aria-label={(view.blur ? view.effect : view.lastEffect).kind === "image" ? t("Virtueller Hintergrund", "Virtual background") : t("Hintergrund weichzeichnen", "Blur background")}
            onClick={() => void session.toggleBlur()}
          >
            <Aperture size={20} />
          </button>
        </>
      )}
      {(view.added || view.handedOver || !view.sound) && (
        <button type="button" className={`call-control${view.sound ? " on" : ""}`} aria-pressed={view.sound} title={view.sound ? t("Ton auf diesem Gerät aus", "Sound off on this device") : t("Ton auf diesem Gerät an", "Sound on on this device")} aria-label={view.sound ? t("Ton auf diesem Gerät aus", "Sound off on this device") : t("Ton auf diesem Gerät an", "Sound on on this device")} onClick={() => session.toggleSound()}>
          {view.sound ? <SpeakerHigh size={20} /> : <SpeakerSlash size={20} />}
        </button>
      )}
      <button type="button" className={`call-control${view.hand ? " on" : ""}`} aria-pressed={view.hand} title={view.hand ? t("Hand senken", "Lower hand") : t("Hand heben", "Raise hand")} aria-label={view.hand ? t("Hand senken", "Lower hand") : t("Hand heben", "Raise hand")} onClick={() => void session.toggleHand()}>
        <HandPalm size={20} weight={view.hand ? "fill" : "regular"} />
      </button>
      <button type="button" className={`call-control${reactions ? " on" : ""}`} aria-expanded={reactions} title={t("Reagieren", "React")} aria-label={t("Reagieren", "React")} onClick={onReactions}>
        <Smiley size={20} />
      </button>
      <button type="button" className={`call-control${chatOpen ? " on" : ""}`} aria-expanded={chatOpen} title={t("Chat im Anruf", "Chat in the call")} aria-label={view.unread && !chatOpen ? t(`Chat im Anruf (${view.unread} neu)`, `Chat in the call (${view.unread} new)`) : t("Chat im Anruf", "Chat in the call")} onClick={onChat}>
        <ChatText size={20} />
        {view.unread > 0 && !chatOpen && <small className="call-count">{view.unread}</small>}
      </button>
      <button type="button" className={`call-control${settings ? " on" : ""}`} aria-expanded={settings} title={t("Geräte", "Devices")} aria-label={t("Geräte", "Devices")} onClick={onSettings}>
        <GearSix size={20} />
      </button>
      <button type="button" className={`call-control${tools ? " on" : ""}`} aria-expanded={tools} title={t("Weitere Werkzeuge", "More tools")} aria-label={t("Weitere Werkzeuge", "More tools")} onClick={onTools}>
        <DotsThree size={20} weight="bold" />
      </button>
      <button type="button" className="call-control leave" title={t("Auflegen", "Leave")} aria-label={t("Auflegen", "Leave")} onClick={() => void closeCall()}>
        <PhoneDisconnect size={20} />
      </button>
    </div>
  );
}

function ReactionPicker({ session, onDone }: { session: CallSession; onDone: () => void }) {
  const t = useT();
  return (
    <div className="call-reactions" role="group" aria-label={t("Reaktionen", "Reactions")}>
      {REACTIONS.map((emoji) => (
        <button
          key={emoji}
          type="button"
          className="call-reaction"
          onClick={() => {
            void session.react(emoji);
            onDone();
          }}
        >
          {emoji}
        </button>
      ))}
    </div>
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

function Settings({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const of = (kind: Device["kind"]) => view.devices.filter((d) => d.kind === kind);
  const choose = (kind: Device["kind"], label: string, list: Device[]) =>
    list.length > 0 && (
      <label className="call-device">
        <span>{label}</span>
        <select value={view.choice[kind] ?? ""} onChange={(e) => void session.choose(kind, e.target.value)}>
          <option value="">{t("Standard", "Default")}</option>
          {list.map((d) => (
            <option key={d.id} value={d.id}>
              {d.label}
            </option>
          ))}
        </select>
      </label>
    );
  return (
    <div className="call-settings">
      {choose("audioinput", t("Mikrofon", "Microphone"), of("audioinput"))}
      {choose("videoinput", t("Kamera", "Camera"), of("videoinput"))}
      {outputSelectable() && choose("audiooutput", t("Lautsprecher", "Speaker"), of("audiooutput"))}
      {!view.devices.length && <p className="call-hint">{t("Die Geräte zeigen sich, sobald du Mikrofon oder Kamera einmal erlaubt hast.", "The devices show once you have allowed the microphone or camera.")}</p>}
      {view.speaker && mediaSupported() && <CallMediaSettings view={view} session={session} />}
      {view.googleStun && <p className="call-hint subtle">{t("Verbindungsaufbau über Googles STUN-Server – dabei sieht Google deine IP-Adresse.", "Connections are set up through Google's STUN server – Google sees your IP address.")}</p>}
      <p className="call-hint subtle">
        {view.context.kind === "page"
          ? t("Ton und Bild gehen direkt zwischen den Browsern, verschlüsselt. Flowplan speichert nichts davon – auch den Chat nicht.", "Sound and picture go directly between the browsers, encrypted. Flowplan stores none of it – not the chat either.")
          : t("Ton und Bild gehen direkt zwischen den Browsern, verschlüsselt. Flowplan speichert nichts davon – der Chat des Anrufs geht in die Unterhaltung.", "Sound and picture go directly between the browsers, encrypted. Flowplan stores none of it – the call's chat goes into the conversation.")}
      </p>
    </div>
  );
}

// The chat of the call: a channel's or direct conversation's call writes
// into the conversation (when the chat is on and the space not encrypted),
// a page's call keeps its own.
function CallChat({ view, session }: { view: SessionView; session: CallSession }) {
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
  return <Chat view={view} session={session} />;
}

// The call's chat: kept in this tab only, gone when the call ends.
function Chat({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const [text, setText] = useState("");
  const list = useRef<HTMLOListElement | null>(null);
  useEffect(() => {
    list.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
    session.readChat();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.chat.length]);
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
      <ol ref={list} className="call-chat-list">
        {view.chat.map((line) => (
          <li key={line.id} className={line.mine ? "mine" : undefined}>
            <span className="call-chat-name">{line.mine ? t("Du", "You") : line.name}</span>
            <span className="call-chat-text">{line.text}</span>
          </li>
        ))}
      </ol>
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
      <span className="call-bar-label">{t(`Im Anruf · ${people}`, `In the call · ${people}`)}</span>
      {view.call?.recording?.status === "recording" && (
        <span className="call-bar-rec" title={t("Wird aufgezeichnet", "Recording")}>
          <Record size={14} weight="fill" className="call-rec-dot" aria-hidden /> {t("Wird aufgezeichnet", "Recording")}
        </span>
      )}
      {view.speaker && (
        <button type="button" className={`call-control small${view.mic ? " on" : ""}`} aria-pressed={view.mic} aria-label={view.mic ? t("Stummschalten", "Mute") : t("Mikrofon an", "Unmute")} title={view.mic ? t("Stummschalten", "Mute") : t("Mikrofon an", "Unmute")} onClick={() => void session.toggleMic()}>
          {view.mic ? <Microphone size={18} /> : <MicrophoneSlash size={18} />}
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
