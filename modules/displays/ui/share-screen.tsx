"use client";
// /share-screen/<code> (#1477, modules/displays/share.ts): a laptop shares its
// screen to the display in the room, without an account. The code on the
// display, a name, the browser's own choice of screen, and then this page
// stays open while the screen is shown: it keeps the share alive and follows
// it into a call the room joins. The ticket lives in this tab's memory only.
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { CheckCircle, MonitorArrowUp, XCircle } from "@phosphor-icons/react";
import { serverMessage } from "@/modules/i18n/server-message";
import { useT } from "@/modules/i18n/ui/i18n";
import { errorText } from "@/modules/platform/error-message";
import { MEET_CARD, MEET_PUBLIC, MEET_TITLE } from "@/modules/scheduling/ui/meet-page";
import { cn } from "@/modules/ui/cn";
import { useSubscription } from "@/modules/ui/ui/effects";
import type { ScreenMedia, ScreenTransport } from "./screen-transport";

type Step = "code" | "ready" | "starting" | "sharing" | "ended";
// The server said no, with its HTTP status.
class Refused extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
const ALIVE_MS = 5000;

// As the other pages without an account (modules/scheduling/ui/guest-meeting.tsx).
const STATE = cn("display-grid justify-items-center gap-2 px-3 pt-2 pb-2 text-center");
const STATE_TITLE = cn(MEET_TITLE, "text-[1.1875rem] leading-[1.2] at-sheet:text-[1.375rem]");
const STATE_TEXT = cn("m-0 max-w-[42ch] leading-[1.5] text-secondary-text");
const PRIMARY = cn("button primary min-h-11 justify-center text-base");
const NAME = cn("m-0 display-grid gap-1.5 font-semibold");
const FIELD = cn("input min-h-11 w-full text-[1rem] font-normal");
const CODE = cn("input min-h-11 w-full text-center font-mono text-[1.25rem] font-normal tracking-[0.12em]");
const HINT = cn("m-0 text-md leading-[1.5] text-muted-foreground");
const ERROR = cn("m-0 rounded-[0.5rem] bg-danger-soft px-3 py-2 text-md text-danger meet-error");

// Phones have no screen to choose; Safari on iPad neither.
const canShare = () => !!navigator.mediaDevices?.getDisplayMedia;
const unchanging = () => () => {};

async function ask<T>(action: string, body: { code?: string; ticket?: string; name?: string; room?: string }): Promise<T> {
  const r = await fetch(`/api/share-screen/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data: T & { error?: string } = await r.json().catch(() => ({}));
  if (!r.ok) throw new Refused(serverMessage(data.error) || `HTTP ${r.status}`, r.status);
  return data;
}
const letters = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
const spaced = (code: string) => letters(code).replace(/^(.{4})(.+)$/, "$1 $2");

export function ShareScreen({ initial }: { initial: string }) {
  const t = useT();
  const [step, setStep] = useState<Step>("code");
  const [code, setCode] = useState(spaced(initial));
  const [name, setName] = useState("");
  const [display, setDisplay] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const possible = useSyncExternalStore(unchanging, canShare, () => true);
  const live = useRef<{ ticket: string; room: string; stream: MediaStream | null; transport: ScreenTransport | null; timer: ReturnType<typeof setInterval> | undefined }>({ ticket: "", room: "", stream: null, transport: null, timer: undefined });

  const finish = useCallback((tell: boolean) => {
    const s = live.current;
    if (!s.ticket) return;
    const { ticket } = s;
    clearInterval(s.timer);
    s.transport?.close();
    for (const track of s.stream?.getTracks() ?? []) track.stop();
    live.current = { ticket: "", room: "", stream: null, transport: null, timer: undefined };
    if (tell) ask("stop", { ticket }).catch(console.error);
    setStep("ended");
  }, []);
  // Closing the page ends it at once, not only after a minute's silence.
  useSubscription(() => {
    const bye = () => {
      const { ticket } = live.current;
      if (ticket) navigator.sendBeacon("/api/share-screen/stop", new Blob([JSON.stringify({ ticket })], { type: "application/json" }));
    };
    window.addEventListener("pagehide", bye);
    return () => {
      window.removeEventListener("pagehide", bye);
      finish(true);
    };
  }, [finish]);

  const open = async () => {
    setBusy(true);
    setError("");
    try {
      const answer = await ask<{ ticket: string; display: string }>("open", { code });
      live.current.ticket = answer.ticket;
      setDisplay(answer.display);
      setStep("ready");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const share = async () => {
    setError("");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });
    } catch {
      // Closed without choosing: the button is still there.
      return;
    }
    const track = stream.getVideoTracks()[0];
    if ("contentHint" in track) track.contentHint = "detail";
    setStep("starting");
    const s = live.current;
    s.stream = stream;
    // "Stop sharing" of the browser.
    track.addEventListener("ended", () => finish(true));
    try {
      const { screenTransport } = await import("./screen-transport");
      const started = await ask<{ room: string; media: ScreenMedia }>("start", { ticket: s.ticket, name: name.trim() });
      s.room = started.room;
      const transport = await screenTransport(started.media, track, () => {
        beat().catch(console.error);
      });
      // Ended while it connected.
      if (live.current !== s || !s.ticket) return transport.close();
      s.transport = transport;
      let running = false;
      const beat = async () => {
        if (running || live.current !== s) return;
        running = true;
        try {
          const next = await ask<{ room: string; media?: ScreenMedia }>("alive", { ticket: s.ticket, room: s.room });
          if (next.media && live.current === s) {
            await transport.move(next.media);
            s.room = next.room;
          }
        } catch (e) {
          // Stopped at the display, or not allowed any more; a hiccup of the
          // network is tried again.
          if (e instanceof Refused && (e.status === 410 || e.status === 403)) finish(false);
        } finally {
          running = false;
        }
      };
      s.timer = setInterval(() => {
        beat().catch(console.error);
      }, ALIVE_MS);
      setStep("sharing");
    } catch (e) {
      const refused = e instanceof Refused ? e : null;
      for (const x of stream.getTracks()) x.stop();
      s.stream = null;
      if (refused?.status === 410) return finish(false);
      setError(refused ? refused.message : t("Der Medienserver ist gerade nicht erreichbar. Versuch es noch einmal.", "The media server can't be reached right now. Try again."));
      setStep("ready");
    }
  };

  return (
    <main className={MEET_PUBLIC}>
      <section className={MEET_CARD} aria-labelledby="share-screen-title">
        {step === "ended" ? (
          <div className={STATE} role="status">
            <CheckCircle size={36} className="text-muted-foreground" aria-hidden />
            <h1 id="share-screen-title" className={STATE_TITLE}>{t("Das Teilen ist beendet", "Sharing has ended")}</h1>
            <p className={STATE_TEXT}>{t("Zum erneuten Teilen gib den neuen Code vom Display ein.", "To share again, enter the new code on the display.")}</p>
            <button
              type="button"
              className={PRIMARY}
              onClick={() => {
                setCode("");
                setError("");
                setStep("code");
              }}
            >
              {t("Erneut teilen", "Share again")}
            </button>
          </div>
        ) : !possible ? (
          <div className={STATE} data-tone="stop" role="alert">
            <XCircle size={36} className="text-danger" aria-hidden />
            <h1 id="share-screen-title" className={STATE_TITLE}>{t("Hier geht das nicht", "That doesn't work here")}</h1>
            <p className={STATE_TEXT}>{t("Dieser Browser kann keinen Bildschirm teilen. Öffne die Adresse vom Display auf einem Computer.", "This browser can't share a screen. Open the address on the display on a computer.")}</p>
          </div>
        ) : step === "sharing" ? (
          <div className={STATE} data-tone="ok" role="status">
            <MonitorArrowUp size={36} className="text-ok" aria-hidden />
            <h1 id="share-screen-title" className={STATE_TITLE}>{t(`Du teilst auf „${display}“`, `You are sharing to “${display}”`)}</h1>
            <p className={STATE_TEXT}>{t("Lass diese Seite offen. Alle im Raum sehen deinen Bildschirm; ist der Raum in einem Anruf, auch alle dort.", "Keep this page open. Everybody in the room sees your screen; if the room is in a call, so does everybody there.")}</p>
            <button type="button" className={PRIMARY} onClick={() => finish(true)}>
              {t("Teilen beenden", "Stop sharing")}
            </button>
          </div>
        ) : (
          <>
            <header className="display-grid gap-2">
              <span className="inline-flex flex-wrap items-center gap-1.5 text-sm font-semibold tracking-label text-muted-foreground uppercase">
                <MonitorArrowUp size={14} aria-hidden /> {t("Bildschirm teilen", "Share screen")}
              </span>
              <h1 id="share-screen-title" className={MEET_TITLE}>{step === "code" ? t("Auf ein Display teilen", "Share to a display") : display}</h1>
            </header>
            <form
              className="display-grid min-w-0 gap-4 border-t border-t-border pt-5"
              onSubmit={(e) => {
                e.preventDefault();
                if (step === "code") return open();
                if (name.trim()) return share();
              }}
            >
              {step === "code" ? (
                <>
                  <label className={NAME}>
                    <span>{t("Code auf dem Display", "Code on the display")}</span>
                    <input className={CODE} autoCapitalize="characters" autoCorrect="off" spellCheck={false} autoComplete="off" required placeholder="7K4M 2QXP" value={code} onChange={(e) => setCode(spaced(e.target.value))} />
                  </label>
                  <p className={HINT}>{t("Der Code steht in der Raumansicht und gilt einmal.", "The code is shown in the room view and works once.")}</p>
                </>
              ) : (
                <>
                  <label className={NAME}>
                    <span>{t("Dein Name", "Your name")}</span>
                    <input className={FIELD} value={name} maxLength={60} required autoComplete="name" autoFocus placeholder={t("So steht er auf dem Display", "As the display shows it")} onChange={(e) => setName(e.target.value)} />
                  </label>
                  <p className={HINT}>{t("Als Nächstes fragt dein Browser, welchen Bildschirm oder welches Fenster du zeigst. Ton wird nicht übertragen.", "Next, your browser asks which screen or window to show. Sound is not transmitted.")}</p>
                </>
              )}
              {error && (
                <p className={ERROR} role="alert">
                  {error}
                </p>
              )}
              <button type="submit" className={PRIMARY} disabled={busy || step === "starting" || (step === "code" ? letters(code).length !== 8 : !name.trim())}>
                {step === "code" ? t("Weiter", "Continue") : step === "starting" ? t("Verbindet …", "Connecting …") : t("Bildschirm auswählen", "Choose screen")}
              </button>
            </form>
          </>
        )}
      </section>
    </main>
  );
}
