"use client";
// The call's own controls (calls package, B1), beside the call screen's
// toolbar (components/calls/call-panel.tsx):
//   - in its header: speaker view or gallery, "Groß anzeigen" (the call
//     over the whole workspace – sidebar and page hidden) and from there
//     "Vollbild" (F, the browser's full screen; Esc goes back step by
//     step), picture-in-picture;
//   - a notice of the network: the own video sent smaller, "Nur Ton"
//     suggested and switched back with one click; push to talk while held;
//   - in the settings: "Nur Ton", picture-in-picture by itself, the
//     keyboard shortcuts;
//   - the keyboard shortcuts themselves (lib/calls/shortcuts.ts).
// Phones turned sideways show the call in the full view by themselves.
import { useEffect, useRef } from "react";
import { ArrowsIn, ArrowsOut, CircleNotch, CornersIn, CornersOut, PictureInPicture, SquaresFour, UserSquare, WifiLow, X } from "@phosphor-icons/react";
import { formatCombo, isMacPlatform, matchAction } from "@/lib/keymap";
import { idleRingAction } from "@/lib/calls/ring-keys";
import { desktopApp } from "@/lib/native-app";
import { setIdentityCall } from "@/lib/desktop-identity";
import { callKeyAction, CALL_SHORTCUTS, focusContext } from "@/lib/calls/shortcuts";
import { useT } from "../i18n";
import { SettingsBlock, SettingsGroup, SettingsToggle } from "../settings-dialog";
import type { CallSession, SessionView } from "./call-session";
import { callViewState, fullscreenSupported, resetCallView, setAutoPip, setCallFull, setCallLayout, toggleFullscreen, useCallViewState } from "./call-view-state";
import { pipSupported, usePipControls } from "./call-pip";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { announce } from "@/lib/announce";

const panelElement = () => document.querySelector<HTMLElement>(".side-panel-call");
// Dialogs, menus and lists that take Escape themselves (as components/side-panel.tsx).
const OWN_ESCAPE = "[aria-modal=true], [role=menu], [role=listbox], [role=dialog], [data-radix-popper-content-wrapper], .dropdown, .fp-select-list";
const LANDSCAPE_PHONE = "(orientation: landscape) and (max-height: 500px)";

export function CallViewActions() {
  const keyHints = useKeyboardHints();
  const t = useT();
  const prefs = useCallViewState();
  const pip = usePipControls();
  const gallery = prefs.layout === "gallery";
  return (
    <>
      <button
        type="button"
        className="icon-button"
        title={gallery ? t("Sprecheransicht", "Speaker view") : t("Galerieansicht", "Gallery view")}
        aria-label={gallery ? t("Zur Sprecheransicht wechseln", "Switch to the speaker view") : t("Zur Galerieansicht wechseln", "Switch to the gallery view")}
        onClick={() => setCallLayout(gallery ? "speaker" : "gallery")}
      >
        {gallery ? <UserSquare size={18} /> : <SquaresFour size={18} />}
      </button>
      {prefs.full && fullscreenSupported() && (
        <button type="button" className="icon-button" title={t("Vollbild", "Full screen") + keyHints.suffix("F")} aria-label={t("Vollbild", "Full screen")} onClick={() => void toggleFullscreen(panelElement())}>
          {typeof document !== "undefined" && document.fullscreenElement ? <CornersIn size={18} /> : <CornersOut size={18} />}
        </button>
      )}
      <button
        type="button"
        className="icon-button"
        title={prefs.full ? t("Wieder neben der Seite zeigen", "Back beside the page") + keyHints.suffix("Escape") : t("Groß anzeigen", "Show large")}
        aria-label={prefs.full ? t("Wieder neben der Seite zeigen", "Back beside the page") : t("Groß anzeigen", "Show large")}
        onClick={() => setCallFull(!prefs.full)}
      >
        {prefs.full ? <ArrowsIn size={18} /> : <ArrowsOut size={18} />}
      </button>
      {pip.supported && (
        <button
          type="button"
          className="icon-button"
          aria-pressed={pip.open}
          title={t("Bild im Bild", "Picture-in-picture")}
          aria-label={t("Bild im Bild", "Picture-in-picture")}
          onClick={() => void (pip.open ? pip.close() : pip.start())}
        >
          <PictureInPicture size={18} />
        </button>
      )}
    </>
  );
}

// The full view's keys and the phone turned sideways; the class that lays
// the call over the workspace.
export function useCallFullView(joined: boolean) {
  const prefs = useCallViewState();
  // A new call (or none) starts docked and unpinned.
  useEffect(() => {
    if (!joined) return;
    return () => resetCallView();
  }, [joined]);
  useEffect(() => {
    if (!prefs.full) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || document.fullscreenElement) return;
      if ([...document.querySelectorAll(OWN_ESCAPE)].some((el) => el.getClientRects().length > 0)) return;
      // Before the side panel's own Escape (which would close it to the bar).
      e.preventDefault();
      e.stopPropagation();
      setCallFull(false);
    };
    document.addEventListener("keydown", key, true);
    document.documentElement.classList.add("call-full-open");
    return () => {
      document.removeEventListener("keydown", key, true);
      document.documentElement.classList.remove("call-full-open");
    };
  }, [prefs.full]);
  // Sideways on a phone: the full view by itself (and back when upright).
  const auto = useRef(false);
  useEffect(() => {
    if (!joined || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(LANDSCAPE_PHONE);
    const apply = () => {
      if (media.matches && !callViewState().full) {
        auto.current = true;
        setCallFull(true);
      } else if (!media.matches && auto.current) {
        auto.current = false;
        setCallFull(false);
      }
    };
    apply();
    media.addEventListener?.("change", apply);
    return () => media.removeEventListener?.("change", apply);
  }, [joined]);
  return prefs.full;
}

// ⌘/Ctrl+D microphone, ⌘/Ctrl+E camera, Space held to talk while muted,
// F full screen in the full view (lib/calls/shortcuts.ts). Works with the
// call docked or as the small bar, and on the guest page. In the desktop
// app also its global shortcut for the microphone (flowplan-desktop
// call-mute.js).
export function useCallKeys(session: CallSession | null, view: SessionView | null) {
  const latest = useRef({ session, view });
  latest.current = { session, view };
  const joined = view?.status === "joined" && !!session;
  const t = useT();
  // Switched with a shortcut, away from the button that shows it: the new
  // state is said once it is there.
  const asked = useRef({ mic: false, cam: false });
  const asking = useRef({ mic: 0, cam: 0 });
  const mic = !!view?.mic,
    cam = !!view?.cam;
  useEffect(() => {
    if (asked.current.mic) announce(mic ? t("Das Mikrofon ist an.", "The microphone is on.") : t("Das Mikrofon ist aus.", "The microphone is off."));
    asked.current.mic = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mic]);
  useEffect(() => {
    if (asked.current.cam) announce(cam ? t("Die Kamera ist an.", "The camera is on.") : t("Die Kamera ist aus.", "The camera is off."));
    asked.current.cam = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cam]);
  useEffect(() => {
    if (!joined) return;
    const toggle = async (s: CallSession, what: "mic" | "cam") => {
      asked.current[what] = true;
      asking.current[what]++;
      await (what === "mic" ? s.toggleMic() : s.toggleCam());
      // Not switched: the call's notice said why. What the button does later
      // is not this shortcut's any more.
      if (!--asking.current[what]) asked.current[what] = false;
    };
    const mac = isMacPlatform();
    let talking = false;
    const down = (e: KeyboardEvent) => {
      const { session: s, view: v } = latest.current;
      if (!s || !v || e.defaultPrevented || e.isComposing) return;
      const where = focusContext(e.target);
      const action = callKeyAction(e, {
        mac,
        ...where,
        full: callViewState().full,
      });
      if (!action) return;
      // Full screen shows the panel alone and would hide the open settings.
      if (action === "fullscreen" && document.querySelector(".call-settings-dialog")) return;
      // A global shortcut set to the same combination wins – the one for an
      // incoming call only while one rings.
      const global = action === "mic" || action === "cam" ? matchAction(e, where.typing, mac) : null;
      if (global && !idleRingAction(global)) return;
      if (action === "talk") {
        if (!v.speaker || (v.mic && !talking)) return;
        e.preventDefault();
        if (e.repeat || talking) return;
        talking = true;
        void s.talk(true);
        return;
      }
      e.preventDefault();
      if (e.repeat) return;
      if ((action === "mic" || action === "cam") && v.speaker) void toggle(s, action);
      else if (action === "fullscreen") void toggleFullscreen(panelElement());
    };
    const up = (e: KeyboardEvent) => {
      if (!talking || (e.key !== " " && e.code !== "Space")) return;
      talking = false;
      void latest.current.session?.talk(false);
    };
    // Focus left the window while Space was held: stop talking.
    const blur = () => {
      if (!talking) return;
      talking = false;
      void latest.current.session?.talk(false);
    };
    // The desktop app's global shortcut ("Stummschalten im Anruf"), from
    // any app in front – active only while this call runs.
    const muteFromApp = () => {
      const { session: s, view: v } = latest.current;
      if (s && v?.speaker) void toggle(s, "mic");
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    window.addEventListener("flowplan:call-mute", muteFromApp);
    const app = desktopApp();
    try {
      app?.callActive?.(true);
    } catch {}
    // The green dot by this profile's tile in the app's instance rail.
    setIdentityCall(true);
    return () => {
      try {
        app?.callActive?.(false);
      } catch {}
      setIdentityCall(false);
      window.removeEventListener("flowplan:call-mute", muteFromApp);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
      if (talking) void latest.current.session?.talk(false);
    };
  }, [joined]);
}

// The network's notice and push to talk, over the controls.
export function CallNetworkNotice({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  if (view.talking)
    return (
      <p className="call-hint call-talking" role="status">
        {t("Du sprichst – lass die Leertaste los, um wieder stumm zu sein.", "You're talking – let go of Space to be muted again.")}
      </p>
    );
  // The server or the media server is away: the call comes back by itself.
  if (view.reconnecting || view.mediaLost)
    return (
      <p className="call-hint subtle call-connecting" role="status">
        <CircleNotch size={14} aria-hidden /> {t("Verbindung wird wiederhergestellt …", "Reconnecting …")}
      </p>
    );
  if (view.audioOnly)
    return (
      <div className="call-network" role="status">
        <p>
          <WifiLow size={16} aria-hidden /> {t("Nur Ton: Video wird weder gesendet noch empfangen.", "Audio only: no video is sent or received.")}
        </p>
        <button type="button" className="button compact" onClick={() => void session.setAudioOnly(false)}>
          {t("Video wieder an", "Video back on")}
        </button>
      </div>
    );
  if (view.suggestAudioOnly)
    return (
      <div className="call-network warn" role="alert">
        <p>
          <WifiLow size={16} aria-hidden />{" "}
          {t(
            "Deine Verbindung ist schwach. Nur Ton schont sie – Video kannst du mit einem Klick wieder anschalten.",
            "Your connection is weak. Audio only spares it – you can switch video back on with one click.",
          )}
        </p>
        <span className="call-network-actions">
          <button type="button" className="button compact primary" onClick={() => void session.setAudioOnly(true)}>
            {t("Nur Ton", "Audio only")}
          </button>
          <button type="button" className="icon-button" title={t("Nein danke", "No thanks")} aria-label={t("Nein danke", "No thanks")} onClick={() => session.dismissAudioOnly()}>
            <X size={14} />
          </button>
        </span>
      </div>
    );
  if (view.lowered && (view.cam || view.screen))
    return (
      <p className="call-hint subtle" role="status">
        <WifiLow size={14} aria-hidden /> {t("Schwache Verbindung – dein Video wird kleiner gesendet.", "Weak connection – your video is sent smaller.")}
      </p>
    );
  return null;
}

// In the call's settings.
export function CallViewSettings({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const prefs = useCallViewState();
  const mac = typeof navigator !== "undefined" && isMacPlatform();
  return (
    <SettingsGroup title={t("Ansicht und Verbindung", "View and connection")}>
      <SettingsToggle
        label={t("Nur Ton", "Audio only")}
        hint={t("Kein Video senden oder empfangen – für eine schwache Verbindung.", "Send and receive no video – for a weak connection.")}
        checked={view.audioOnly}
        onChange={(on) => void session.setAudioOnly(on)}
      />
      {pipSupported() && <SettingsToggle label={t("Bild im Bild, wenn du den Tab wechselst", "Picture-in-picture when you switch tabs")} checked={prefs.autoPip} onChange={setAutoPip} />}
      <SettingsBlock>
        <p className="call-hint">
          {t(
            `${formatCombo(CALL_SHORTCUTS.mic, mac)} Mikrofon, ${formatCombo(CALL_SHORTCUTS.cam, mac)} Kamera, Leertaste halten: sprechen, solange du stumm bist.`,
            `${formatCombo(CALL_SHORTCUTS.mic, mac)} microphone, ${formatCombo(CALL_SHORTCUTS.cam, mac)} camera, hold Space: talk while muted.`,
          )}
        </p>
      </SettingsBlock>
    </SettingsGroup>
  );
}
