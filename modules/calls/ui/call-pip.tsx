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
import { useCallback, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Microphone, MicrophoneSlash, PhoneDisconnect, VideoCamera, VideoCameraSlash } from "@phosphor-icons/react";
import { videoAllowed } from "@/modules/shared/limits";
import { useT } from "@/modules/i18n/ui/i18n";
import { useSubscription } from "@/modules/ui/ui/effects";
import { Avatar, showError } from "@/modules/ui/ui/ui";
import { closeCall } from "./call-store";
import { screenShares, type CallSession, type SessionView } from "./call-session";
import { useLastSpeaker, Video } from "./call-stage";
import { control } from "./call-parts";
import { useCallViewState } from "./call-view-state";

type DocumentPip = {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
  window: Window | null;
};
declare global {
  interface MediaSession {
    setActionHandler(action: "enterpictureinpicture", handler: (() => void) | null): void;
  }
}
function documentPip() {
  const browser: Window & { documentPictureInPicture?: DocumentPip } = globalThis.window;
  return browser?.documentPictureInPicture ?? null;
}
const videoPip = () => !!globalThis.document?.pictureInPictureEnabled;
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
  for (const attr of document.documentElement.attributes) if (attr.name !== "style") doc.documentElement.setAttribute(attr.name, attr.value);
  for (const node of document.querySelectorAll('link[rel="stylesheet"], style')) {
    const copy = node.cloneNode(true);
    if (node instanceof HTMLElement && copy instanceof HTMLElement && node.nonce) copy.nonce = node.nonce;
    doc.head.appendChild(copy);
  }
  doc.body.classList.add("m-0", "bg-black");
}

// The header's button reaches the one picture-in-picture of the call
// screen (CallPip, mounted with the call – docked or as the small bar).
type PipControls = {
  supported: boolean;
  open: boolean;
  start: () => Promise<void>;
  close: () => void;
};
const idle: PipControls = {
  supported: false,
  open: false,
  start: async () => {},
  close: () => {},
};
let controls = idle;
const pipListeners = new Set<() => void>();
function notifyPip() {
  const listeners = [...pipListeners];
  for (const listener of listeners) listener();
}
const subscribePip = (listener: () => void) => {
  pipListeners.add(listener);
  return () => {
    pipListeners.delete(listener);
  };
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
  useSubscription(() => {
    const next = { supported, open, start, close };
    controls = next;
    notifyPip();
    return () => {
      if (controls !== next) return;
      controls = idle;
      notifyPip();
    };
  }, [supported, open, start, close]);
  return <>{pip.portal}</>;
}

function useCallPip(view: SessionView, session: CallSession): PipControls & { portal: ReactNode } {
  const prefs = useCallViewState();
  const [windowPip, setWindowPip] = useState<{ session: CallSession; win: Window } | null>(null);
  const [videoSession, setVideoSession] = useState<CallSession | null>(null);
  const win = windowPip?.session === session ? windowPip.win : null;
  const owner = useRef<{ session: CallSession; win?: Window; video?: HTMLVideoElement } | null>(null);
  useSubscription(() => {
    owner.current = { session };
    return () => {
      const active = owner.current;
      if (active?.session !== session) return;
      owner.current = null;
      setWindowPip(null);
      setVideoSession(null);
      active.win?.close();
      if (active.video && document.pictureInPictureElement === active.video) {
        document.exitPictureInPicture().catch(() => console.warn("Call picture-in-picture cleanup failed"));
      }
    };
  }, [session]);
  const lastSpeaker = useLastSpeaker(session, view.speaking[0]);
  const supported = pipSupported();
  const start = useCallback(async () => {
    const active = owner.current;
    if (active?.session !== session) return;
    const doc = documentPip();
    if (doc) {
      if (doc.window) return;
      try {
        const opened = await doc.requestWindow({ width: 360, height: 270 });
        if (active !== owner.current) return opened.close();
        active.win = opened;
        copyStyles(opened);
        opened.addEventListener("pagehide", () => {
          if (active === owner.current && active.win === opened) {
            active.win = undefined;
            setWindowPip(null);
          }
        }, { once: true });
        setWindowPip({ session, win: opened });
        return;
      } catch {
        active.win?.close();
        active.win = undefined;
      }
    }
    if (owner.current !== active || !videoPip()) return;
    // The video of who speaks, as the call screen shows it.
    const el =
      document.querySelector<HTMLVideoElement>(".side-panel-call .call-view-stage video") ??
      document.querySelector<HTMLVideoElement>(".side-panel-call .call-tile.has-video:not(.me) video") ??
      document.querySelector<HTMLVideoElement>(".side-panel-call video");
    if (!el) return;
    try {
      await el.requestPictureInPicture();
      if (active !== owner.current) {
        if (document.pictureInPictureElement === el) await document.exitPictureInPicture();
        return;
      }
      active.video = el;
      setVideoSession(session);
      el.addEventListener("leavepictureinpicture", () => {
        if (active === owner.current && active.video === el) {
          active.video = undefined;
          setVideoSession(null);
        }
      }, { once: true });
    } catch {
      console.warn("Call picture-in-picture unavailable");
    }
  }, [session]);
  const close = useCallback(() => {
    const active = owner.current;
    if (active?.session !== session) return;
    active.win?.close();
    active.win = undefined;
    setWindowPip(null);
    const video = active.video;
    if (video && document.pictureInPictureElement === video) {
      document.exitPictureInPicture().catch(() => {
        if (active === owner.current && active.video === video) setVideoSession(document.pictureInPictureElement === video ? session : null);
        console.warn("Call picture-in-picture could not be closed");
      });
    }
    setVideoSession(null);
  }, [session]);
  // By itself when the tab is left (where the browser offers it for calls).
  useSubscription(() => {
    const media = globalThis.navigator?.mediaSession;
    if (!prefs.autoPip || !supported || !media) return () => {};
    try {
      media.setActionHandler("enterpictureinpicture", () => start().catch(() => showError("unknown")));
    } catch {
      return () => {};
    }
    return () => {
      try {
        media.setActionHandler("enterpictureinpicture", null);
      } catch {
        console.warn("Automatic picture-in-picture could not be disabled");
      }
    };
  }, [prefs.autoPip, supported, start]);
  const portal = win ? createPortal(<PipContent view={view} session={session} lastSpeaker={lastSpeaker} />, win.document.body) : null;
  return { supported, open: !!win || videoSession === session, start, close, portal };
}

function PipContent({ view, session, lastSpeaker }: { view: SessionView; session: CallSession; lastSpeaker: string | null }) {
  const t = useT();
  const subject = pipSubject(view, lastSpeaker);
  const video = videoAllowed(view.mode) && !view.audioOnly;
  return (
    <div className="position-fixed inset-0 flex flex-col bg-black text-white">
      <div className="call-pip-picture relative flex min-h-0 flex-1 items-center justify-center">
        {subject?.stream ? <Video stream={subject.stream} mirrored={subject.mirrored} /> : subject ? <Avatar name={subject.name} userId={subject.id} /> : null}
        {subject && <span className="absolute bottom-1.5 left-2 text-xs text-shadow-call">{subject.name}</span>}
      </div>
      <div className="flex flex-wrap justify-center gap-1.5 bg-call-pip-bar p-1.5" role="toolbar" aria-label={t("Anruf steuern", "Call controls")}>
        {view.speaker && (
          <>
            <button
              type="button"
              className={control({ on: view.mic, small: true })}
              aria-pressed={view.mic}
              title={view.mic ? t("Stummschalten", "Mute||microphone") : t("Mikrofon an", "Unmute||microphone")}
              aria-label={view.mic ? t("Stummschalten", "Mute||microphone") : t("Mikrofon an", "Unmute||microphone")}
              onClick={() => session.toggleMic().catch(() => showError("unknown"))}
            >
              {view.mic ? <Microphone size={18} /> : <MicrophoneSlash size={18} />}
            </button>
            <button
              type="button"
              className={control({ on: view.cam, small: true })}
              aria-pressed={view.cam}
              disabled={!video && !view.audioOnly}
              title={view.cam ? t("Kamera aus", "Camera off") : t("Kamera an", "Camera on")}
              aria-label={view.cam ? t("Kamera aus", "Camera off") : t("Kamera an", "Camera on")}
              onClick={() => session.toggleCam().catch(() => showError("unknown"))}
            >
              {view.cam ? <VideoCamera size={18} /> : <VideoCameraSlash size={18} />}
            </button>
          </>
        )}
        <button type="button" className={control({ leave: true, small: true })} title={t("Auflegen", "Leave")} aria-label={t("Auflegen", "Leave")} onClick={() => closeCall().catch(() => showError("unknown"))}>
          <PhoneDisconnect size={18} />
        </button>
      </div>
    </div>
  );
}
