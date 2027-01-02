"use client";
// Picture-in-picture of the call (calls package, B1): a small window that
// stays in front while the person is in another tab or app. Where the
// browser has a document picture-in-picture window (Chrome, Edge) it shows
// who speaks (or the shared screen) with the own microphone and camera
// buttons; elsewhere the video of who speaks goes into the browser's video
// picture-in-picture. Started with the header's button, or by itself when
// the tab is left during the call (the browser's "enterpictureinpicture"
// media session action – Chrome allows it for calls) unless switched off
// in the call's settings ("Bild im Bild, wenn du den Tab wechselst").
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CircleNotch, Microphone, MicrophoneSlash, PhoneDisconnect, VideoCamera, VideoCameraSlash } from "@phosphor-icons/react";
import { videoAllowed } from "@/lib/calls/limits";
import { useT } from "../i18n";
import { useToolbarKeys } from "../toolbar-keys";
import { Avatar } from "../ui";
import { closeCall } from "./call-store";
import { isStarting, screenShares, type CallSession, type SessionView } from "./call-session";
import { Video } from "./call-stage";
import { useCallViewState } from "./call-view-state";

type DocumentPip = {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
  window: Window | null;
};
const documentPip = (): DocumentPip | null => (typeof window !== "undefined" ? ((window as unknown as { documentPictureInPicture?: DocumentPip }).documentPictureInPicture ?? null) : null);
const videoPip = () => typeof document !== "undefined" && !!document.pictureInPictureEnabled;
export const pipSupported = () => !!documentPip() || videoPip();

// Who the small window shows: a shared screen, else who speaks (the last
// one), else anyone with a camera, else this tab's own camera.
export function pipSubject(
  view: SessionView,
  lastSpeaker: string | null,
): {
  name: string;
  id: string;
  stream: MediaStream | null;
  mirrored: boolean;
} | null {
  const people = (view.call?.people ?? []).filter((p) => (p.room ?? 0) === view.room && p.kind !== "display");
  const video = videoAllowed(view.mode) && !view.audioOnly;
  const share = video ? screenShares(view).find((s) => !s.mine) : undefined;
  if (share)
    return {
      name: share.name,
      id: share.peer,
      stream: share.stream,
      mirrored: false,
    };
  const remote = new Map(view.remote.map((r) => [r.userId, r]));
  const camOf = (id: string) => (video && people.find((p) => p.id === id)?.media.cam ? (remote.get(id)?.camera ?? null) : null);
  const others = people.filter((p) => p.id !== view.self.id);
  const speaker = others.find((p) => p.id === lastSpeaker) ?? others.find((p) => camOf(p.id)) ?? others[0];
  if (speaker)
    return {
      name: speaker.name,
      id: speaker.id,
      stream: camOf(speaker.id),
      mirrored: false,
    };
  return {
    name: view.self.name,
    id: view.self.id,
    stream: view.cam ? view.preview : null,
    mirrored: true,
  };
}

// The styles of this page in the small window (same origin: the same
// stylesheets; the theme's attributes on its root element).
function copyStyles(target: Window) {
  const doc = target.document;
  for (const attr of [...document.documentElement.attributes]) if (attr.name !== "style") doc.documentElement.setAttribute(attr.name, attr.value);
  for (const node of [...document.querySelectorAll('link[rel="stylesheet"], style')]) {
    const copy = node.cloneNode(true) as HTMLElement & { nonce?: string };
    const nonce = (node as HTMLElement & { nonce?: string }).nonce;
    if (nonce) copy.nonce = nonce;
    doc.head.appendChild(copy);
  }
  doc.body.classList.add("call-pip-body");
}

// The header's button reaches the one picture-in-picture of the call
// screen (CallPip, mounted with the call – docked or as the small bar).
type PipControls = {
  supported: boolean;
  open: boolean;
  start: () => Promise<void>;
  close: () => void;
};
let controls: PipControls = {
  supported: false,
  open: false,
  start: async () => {},
  close: () => {},
};
const pipListeners = new Set<() => void>();
const subscribePip = (listener: () => void) => {
  pipListeners.add(listener);
  return () => void pipListeners.delete(listener);
};
export const usePipControls = () =>
  useSyncExternalStore(
    subscribePip,
    () => controls,
    () => controls,
  );

export function CallPip({ view, session }: { view: SessionView; session: CallSession }) {
  const pip = useCallPip(view, session);
  const { supported, open, start, close } = pip;
  useEffect(() => {
    controls = { supported, open, start, close };
    for (const listener of [...pipListeners]) listener();
  }, [supported, open, start, close]);
  return <>{pip.portal}</>;
}

function useCallPip(view: SessionView, session: CallSession): PipControls & { portal: ReactNode } {
  const prefs = useCallViewState();
  const [win, setWin] = useState<Window | null>(null);
  const [videoOpen, setVideoOpen] = useState(false);
  const lastSpeaker = useRef<string | null>(null);
  if (view.speaking[0]) lastSpeaker.current = view.speaking[0];
  const supported = pipSupported();
  const start = useCallback(async () => {
    const doc = documentPip();
    if (doc) {
      if (doc.window) return;
      try {
        const opened = await doc.requestWindow({ width: 360, height: 270 });
        copyStyles(opened);
        opened.addEventListener("pagehide", () => setWin(null), { once: true });
        setWin(opened);
        return;
      } catch {
        // Not allowed now (no click): the video's picture-in-picture below.
      }
    }
    if (!videoPip()) return;
    // The video of who speaks, as the call screen shows it.
    const el =
      document.querySelector<HTMLVideoElement>(".side-panel-call .call-view-stage video") ??
      document.querySelector<HTMLVideoElement>(".side-panel-call .call-tile.has-video:not(.me) video") ??
      document.querySelector<HTMLVideoElement>(".side-panel-call video");
    if (!el) return;
    try {
      await el.requestPictureInPicture();
      setVideoOpen(true);
      el.addEventListener("leavepictureinpicture", () => setVideoOpen(false), {
        once: true,
      });
    } catch {}
  }, []);
  const close = useCallback(() => {
    win?.close();
    setWin(null);
    if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => {});
    setVideoOpen(false);
  }, [win]);
  // By itself when the tab is left (where the browser offers it for calls).
  useEffect(() => {
    if (!prefs.autoPip || !supported || typeof navigator === "undefined" || !navigator.mediaSession) return;
    try {
      navigator.mediaSession.setActionHandler("enterpictureinpicture" as MediaSessionAction, () => void start());
    } catch {
      return;
    }
    return () => {
      try {
        navigator.mediaSession.setActionHandler("enterpictureinpicture" as MediaSessionAction, null);
      } catch {}
    };
  }, [prefs.autoPip, supported, start]);
  // The call ended (or this screen closed): the small window goes too.
  useEffect(() => () => win?.close(), [win]);
  const portal = win ? createPortal(<PipContent view={view} session={session} lastSpeaker={lastSpeaker.current} />, win.document.body) : null;
  return { supported, open: !!win || videoOpen, start, close, portal };
}

function PipContent({ view, session, lastSpeaker }: { view: SessionView; session: CallSession; lastSpeaker: string | null }) {
  const t = useT();
  const bar = useToolbarKeys<HTMLDivElement>();
  const subject = pipSubject(view, lastSpeaker);
  const video = videoAllowed(view.mode) && !view.audioOnly;
  return (
    <div className="call-pip">
      <div className="call-pip-picture">
        {subject?.stream ? <Video stream={subject.stream} mirrored={subject.mirrored} /> : subject ? <Avatar name={subject.name} userId={subject.id} /> : null}
        {subject && <span className="call-pip-name">{subject.name}</span>}
      </div>
      <div ref={bar} className="call-controls call-pip-controls" role="toolbar" aria-label={t("Anruf steuern", "Call controls")}>
        {view.speaker && (
          <>
            <button
              type="button"
              className={`call-control small${view.mic ? " on" : ""}`}
              title={view.mic ? t("Stummschalten", "Mute||microphone") : t("Mikrofon an", "Unmute||microphone")}
              aria-label={view.mic ? t("Stummschalten", "Mute||microphone") : t("Mikrofon an", "Unmute||microphone")}
              aria-busy={isStarting(view, "mic") || undefined}
              onClick={() => void session.toggleMic()}
            >
              {isStarting(view, "mic") ? <CircleNotch size={18} className="spin" aria-hidden /> : view.mic ? <Microphone size={18} /> : <MicrophoneSlash size={18} />}
            </button>
            <button
              type="button"
              className={`call-control small${view.cam ? " on" : ""}`}
              disabled={!video && !view.audioOnly}
              title={view.cam ? t("Kamera aus", "Camera off") : t("Kamera an", "Camera on")}
              aria-label={view.cam ? t("Kamera aus", "Camera off") : t("Kamera an", "Camera on")}
              aria-busy={isStarting(view, "cam") || undefined}
              onClick={() => void session.toggleCam()}
            >
              {isStarting(view, "cam") ? <CircleNotch size={18} className="spin" aria-hidden /> : view.cam ? <VideoCamera size={18} /> : <VideoCameraSlash size={18} />}
            </button>
          </>
        )}
        <button type="button" className="call-control small leave" title={t("Auflegen", "Leave")} aria-label={t("Auflegen", "Leave")} onClick={() => void closeCall()}>
          <PhoneDisconnect size={18} />
        </button>
      </div>
    </div>
  );
}
