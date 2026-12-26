"use client";
// The call's own controls (calls package, B1), beside the call screen's
// toolbar (modules/calls/ui/call-panel.tsx):
//   - in its header: speaker view or gallery, "Groß anzeigen" (the call
//     over the whole workspace – sidebar and page hidden) and from there
//     "Vollbild" (F, the browser's full screen; Esc goes back step by
//     step), picture-in-picture;
//   - a notice of the network: the own video sent smaller, "Nur Ton"
//     suggested and switched back with one click; push to talk while held;
//   - in the settings: "Nur Ton", picture-in-picture by itself, the
//     keyboard shortcuts;
//   - the keyboard shortcuts themselves (modules/calls/shortcuts.ts).
// Phones turned sideways show the call in the full view by themselves.
import { useRef } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { ArrowsIn, ArrowsOut, CornersIn, CornersOut, PictureInPicture, SquaresFour, UserSquare, WifiLow, X } from "@phosphor-icons/react";
import { formatCombo, isMacPlatform, matchAction } from "@/modules/ui/keymap";
import { desktopApp } from "@/modules/ui/native-app";
import { setIdentityCall } from "@/modules/workspaces/desktop-identity";
import { callKeyAction, CALL_SHORTCUTS, focusContext } from "@/modules/calls/shortcuts";
import { showError } from "@/modules/ui/ui/ui";
import { useT } from "@/modules/i18n/ui/i18n";
import { cn } from "@/modules/ui/cn";
import { SettingsBlock, SettingsGroup, SettingsToggle } from "@/modules/settings-kit/ui/settings-dialog";
import { hint } from "./call-parts";
import type { CallSession, SessionView } from "./call-session";
import { callViewState, fullscreenSupported, resetCallView, setAutoPip, setCallFull, setCallLayout, toggleFullscreen, useCallViewState } from "./call-view-state";
import { pipSupported, usePipControls } from "./call-pip";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";

const panelElement = () => document.querySelector<HTMLElement>(".side-panel-call");
// Dialogs, menus and lists that take Escape themselves (as modules/settings-kit/ui/side-panel.tsx).
const OWN_ESCAPE = "[aria-modal=true], [role=menu], [role=listbox], [role=dialog], [data-radix-popper-content-wrapper], .dropdown";
const LANDSCAPE_PHONE = "(orientation: landscape) and (max-height: 500px)";
// The network's notice over the controls (call-network: the hook of specs).
const NETWORK = cn("call-network mb-2 flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5 rounded-md border border-border bg-surface px-2.5 py-2 text-sm [&_p]:m-0 [&_p]:flex [&_p]:items-start [&_p]:gap-1.5");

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
        aria-pressed={gallery}
        title={gallery ? t("Sprecheransicht", "Speaker view") : t("Galerieansicht", "Gallery view")}
        aria-label={gallery ? t("Zur Sprecheransicht wechseln", "Switch to the speaker view") : t("Zur Galerieansicht wechseln", "Switch to the gallery view")}
        onClick={() => setCallLayout(gallery ? "speaker" : "gallery")}
      >
        {gallery ? <UserSquare size={18} /> : <SquaresFour size={18} />}
      </button>
      {prefs.full && fullscreenSupported() && (
        <button type="button" className="icon-button" title={t("Vollbild (F)", "Full screen (F)")} aria-label={t("Vollbild", "Full screen")} onClick={() => toggleFullscreen(panelElement()).catch(() => showError("unknown"))}>
          {globalThis.document?.fullscreenElement ? <CornersIn size={18} /> : <CornersOut size={18} />}
        </button>
      )}
      <button
        type="button"
        className="icon-button"
        aria-pressed={prefs.full}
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
          onClick={() => pip.open ? pip.close() : pip.start().catch(() => showError("unknown"))}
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
  useSubscription(() => {
    if (!prefs.full) return () => {};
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
  useSubscription(() => {
    if (!joined) return () => {};
    const media = window.matchMedia?.(LANDSCAPE_PHONE);
    const apply = () => {
      if (!media) return;
      if (media.matches && !callViewState().full) {
        auto.current = true;
        setCallFull(true);
      } else if (!media.matches && auto.current) {
        auto.current = false;
        setCallFull(false);
      }
    };
    apply();
    media?.addEventListener?.("change", apply);
    return () => {
      media?.removeEventListener?.("change", apply);
      auto.current = false;
      resetCallView();
    };
  }, [joined]);
  return prefs.full;
}

// ⌘/Ctrl+D microphone, ⌘/Ctrl+E camera, Space held to talk while muted,
// F full screen in the full view (modules/calls/shortcuts.ts). Works with the
// call docked or as the small bar, and on the guest page. In the desktop
// app also its global shortcut for the microphone (flowplan-desktop
// call-mute.js).
export function useCallKeys(session: CallSession | null, view: SessionView | null) {
  const latestRef = useLiveRef(view);
  const joined = view?.status === "joined" && !!session;
  useSubscription(() => {
    if (!joined) return () => {};
    const mac = isMacPlatform();
    let talking = false;
    const down = (e: KeyboardEvent) => {
      const v = latestRef.current;
      if (v?.status !== "joined" || e.defaultPrevented || e.isComposing) return;
      const where = focusContext(e.target);
      const action = callKeyAction(e, {
        mac,
        ...where,
        full: callViewState().full,
      });
      if (!action) return;
      // Full screen shows the panel alone and would hide an open dialog (the settings).
      if (action === "fullscreen" && document.querySelector(".modal")) return;
      // A global shortcut set to the same combination wins.
      if ((action === "mic" || action === "cam") && matchAction(e, where.typing, mac)) return;
      if (action === "talk") {
        if (!v.speaker || (v.mic && !talking)) return;
        e.preventDefault();
        if (e.repeat || talking) return;
        talking = true;
        session.talk(true).catch(() => showError("unknown"));
        return;
      }
      e.preventDefault();
      if (e.repeat) return;
      if (action === "mic" && v.speaker) session.toggleMic().catch(() => showError("unknown"));
      else if (action === "cam" && v.speaker) session.toggleCam().catch(() => showError("unknown"));
      else if (action === "fullscreen") toggleFullscreen(panelElement()).catch(() => showError("unknown"));
    };
    const up = (e: KeyboardEvent) => {
      if (!talking || (e.key !== " " && e.code !== "Space")) return;
      talking = false;
      session.talk(false).catch(() => showError("unknown"));
    };
    // Focus left the window while Space was held: stop talking.
    const blur = () => {
      if (!talking) return;
      talking = false;
      session.talk(false).catch(() => showError("unknown"));
    };
    // The desktop app's global shortcut ("Stummschalten im Anruf"), from
    // any app in front – active only while this call runs.
    const muteFromApp = () => {
      const v = latestRef.current;
      if (v?.status === "joined" && v.speaker) session.toggleMic().catch(() => showError("unknown"));
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    window.addEventListener("flowplan:call-mute", muteFromApp);
    const app = desktopApp();
    try {
      app?.callActive?.(true);
    } catch {
      console.warn("Desktop call shortcut unavailable");
    }
    // The green dot by this profile's tile in the app's instance rail.
    setIdentityCall(true);
    return () => {
      try {
        app?.callActive?.(false);
      } catch {
        console.warn("Desktop call shortcut could not be released");
      }
      setIdentityCall(false);
      window.removeEventListener("flowplan:call-mute", muteFromApp);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
      if (talking) session.talk(false).catch(() => showError("unknown"));
    };
  }, [joined, session, latestRef]);
}

// The network's notice and push to talk, over the controls.
export function CallNetworkNotice({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  if (view.talking)
    return (
      <p className={cn(hint(), "call-talking mb-2 font-semibold text-ok")} role="status">
        {t("Du sprichst – lass die Leertaste los, um wieder stumm zu sein.", "You're talking – let go of Space to be muted again.")}
      </p>
    );
  if (view.audioOnly)
    return (
      <div className={NETWORK} role="status">
        <p>
          <WifiLow size={16} aria-hidden /> {t("Nur Ton: Video wird weder gesendet noch empfangen.", "Audio only: no video is sent or received.")}
        </p>
        <button type="button" className="button compact" onClick={() => session.setAudioOnly(false).catch(() => showError("unknown"))}>
          {t("Video wieder an", "Video back on")}
        </button>
      </div>
    );
  if (view.suggestAudioOnly)
    return (
      <div className={cn(NETWORK, "border-warn")} role="alert">
        <p>
          <WifiLow size={16} aria-hidden />{" "}
          {t(
            "Deine Verbindung ist schwach. Nur Ton schont sie – Video kannst du mit einem Klick wieder anschalten.",
            "Your connection is weak. Audio only spares it – you can switch video back on with one click.",
          )}
        </p>
        <span className="no-select flex items-center gap-1">
          <button type="button" className="button compact primary" onClick={() => session.setAudioOnly(true).catch(() => showError("unknown"))}>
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
      <p className={hint("subtle")} role="status">
        <WifiLow size={14} aria-hidden /> {t("Schwache Verbindung – dein Video wird kleiner gesendet.", "Weak connection – your video is sent smaller.")}
      </p>
    );
  return null;
}

// In the call's settings.
export function CallViewSettings({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const prefs = useCallViewState();
  const mac = !!globalThis.navigator && isMacPlatform();
  return (
    <SettingsGroup title={t("Ansicht und Verbindung", "View and connection")}>
      <SettingsToggle
        label={t("Nur Ton", "Audio only")}
        hint={t("Kein Video senden oder empfangen – für eine schwache Verbindung.", "Send and receive no video – for a weak connection.")}
        checked={view.audioOnly}
        onChange={(on) => session.setAudioOnly(on).catch(() => showError("unknown"))}
      />
      {pipSupported() && <SettingsToggle label={t("Bild im Bild, wenn du den Tab wechselst", "Picture-in-picture when you switch tabs")} checked={prefs.autoPip} onChange={setAutoPip} />}
      <SettingsBlock>
        <p className={hint()}>
          {t(
            `${formatCombo(CALL_SHORTCUTS.mic, mac)} Mikrofon, ${formatCombo(CALL_SHORTCUTS.cam, mac)} Kamera, Leertaste halten: sprechen, solange du stumm bist.`,
            `${formatCombo(CALL_SHORTCUTS.mic, mac)} microphone, ${formatCombo(CALL_SHORTCUTS.cam, mac)} camera, hold Space: talk while muted.`,
          )}
        </p>
      </SettingsBlock>
    </SettingsGroup>
  );
}
