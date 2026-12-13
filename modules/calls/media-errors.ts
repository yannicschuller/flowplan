// Why a microphone, camera or screen could not be started in a call (#952):
// the DOMException of getUserMedia / getDisplayMedia as a notice code of the
// session ("media:camera:denied", modules/calls/ui/call-session.ts) and the
// code as a helpful text (modules/calls/ui/call-extras.tsx noticeText) –
// never the browser's own English ("Permission denied"). Pure
// (tests/call-media-errors.test.ts).
import { z } from "zod";

export type MediaKind = "microphone" | "camera" | "screen";
export type MediaProblem = "denied" | "missing" | "busy" | "failed";
// Where the page runs: the desktop app, and whether that app knows calls
// (its bridge has callRing; older apps cannot share camera and screen).
export type MediaEnv = { desktop: boolean; desktopCalls: boolean };

const PREFIX = "media:";

// The notice code of a failed start, or null when nothing went wrong worth
// saying (the person cancelled the screen picker).
const mediaFailure = z.custom<{ name?: unknown; message?: unknown }>((value) => z.util.isObject(value) || Array.isArray(value) || z.function().safeParse(value).success);
export function mediaNoticeCode(kind: MediaKind, error: Parameters<typeof mediaFailure.safeParse>[0], env: MediaEnv): string | null {
  const failure = mediaFailure.safeParse(error).data;
  const name = failure?.name;
  const message = String(failure?.message ?? "");
  let problem: MediaProblem;
  if (name === "AbortError") return null;
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") {
    // Chromium's screen picker closed with "Cancel" is a NotAllowedError
    // "Permission denied"; a refusal of the system says "… by system". In
    // the desktop app there is no picker to cancel: it is a refusal.
    if (kind === "screen" && !env.desktop && !/system/i.test(message)) return null;
    problem = "denied";
  } else if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError" || name === "NotSupportedError") problem = "missing";
  else if (name === "NotReadableError" || name === "TrackStartError") problem = "busy";
  else problem = "failed";
  const update = env.desktop && !env.desktopCalls && kind !== "microphone";
  return `${PREFIX}${kind}:${problem}${update ? ":update" : ""}`;
}

type T = (de: string, en: string) => string;

// The text of a media notice code, or null for any other notice.
export function mediaNoticeText(t: T, code: string): string | null {
  if (!code.startsWith(PREFIX)) return null;
  const [kind, problem, update] = code.slice(PREFIX.length).split(":");
  const text = problemText(t, kind, problem);
  if (!text) return null;
  return update === "update" ? `${text} ${t("Aktualisiere die Desktop-App, um Kamera und Bildschirm zu teilen.", "Update the desktop app to share your camera and screen.")}` : text;
}

function problemText(t: T, kind: string, problem: string | undefined): string | null {
  if (kind === "microphone") {
    if (problem === "denied")
      return t(
        "Mikrofon nicht erlaubt. Erlaube K-Note den Zugriff in den Browser- bzw. Systemeinstellungen (macOS: Datenschutz & Sicherheit → Mikrofon).",
        "Microphone not allowed. Allow K-Note access in your browser or system settings (macOS: Privacy & Security → Microphone).",
      );
    if (problem === "missing") return t("Kein Mikrofon gefunden. Schließ eins an oder wähle in den Einstellungen des Anrufs ein anderes.", "No microphone found. Connect one or choose another in the call's settings.");
    if (problem === "busy") return t("Das Mikrofon wird gerade von einem anderen Programm benutzt.", "The microphone is in use by another app.");
    if (problem === "failed") return t("Das Mikrofon ließ sich nicht starten.", "The microphone could not be started.");
  }
  if (kind === "camera") {
    if (problem === "denied")
      return t(
        "Kamera nicht erlaubt. Erlaube K-Note den Zugriff in den Browser- bzw. Systemeinstellungen (macOS: Datenschutz & Sicherheit → Kamera).",
        "Camera not allowed. Allow K-Note access in your browser or system settings (macOS: Privacy & Security → Camera).",
      );
    if (problem === "missing") return t("Keine Kamera gefunden. Schließ eine an oder wähle in den Einstellungen des Anrufs eine andere.", "No camera found. Connect one or choose another in the call's settings.");
    if (problem === "busy") return t("Die Kamera wird gerade von einem anderen Programm benutzt.", "The camera is in use by another app.");
    if (problem === "failed") return t("Die Kamera ließ sich nicht starten.", "The camera could not be started.");
  }
  if (kind === "screen") {
    if (problem === "denied")
      return t(
        "Bildschirmfreigabe nicht erlaubt. Erlaube K-Note die Aufnahme in den Browser- bzw. Systemeinstellungen (macOS: Datenschutz & Sicherheit → Bildschirm- und Systemaudioaufnahme).",
        "Screen sharing not allowed. Allow K-Note to record the screen in your browser or system settings (macOS: Privacy & Security → Screen & System Audio Recording).",
      );
    if (problem === "missing") return t("Bildschirmfreigabe wird hier nicht unterstützt.", "Screen sharing isn't supported here.");
    if (problem === "busy") return t("Der Bildschirm ließ sich gerade nicht aufnehmen. Versuch es noch einmal.", "The screen could not be captured just now. Try again.");
    if (problem === "failed") return t("Die Bildschirmfreigabe ließ sich nicht starten.", "Screen sharing could not be started.");
  }
  return null;
}
