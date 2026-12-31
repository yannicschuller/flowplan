"use client";
// /share-screen/<code> (#1477, lib/displays/share.ts): a laptop shares its
// screen to the display in the room, without an account. The code on the
// display, a name, the browser's own choice of screen, and then this page
// stays open while the screen is shown: it keeps the share alive and follows
// it into a call the room joins. The ticket lives in this tab's memory only.
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle, MonitorArrowUp, XCircle } from "@phosphor-icons/react";
import { serverMessage } from "@/lib/server-message";
import { useT } from "../i18n";
import type { ScreenMedia, ScreenTransport } from "./screen-transport";
import "@/app/scheduling.css";

type Step = "code" | "ready" | "starting" | "sharing" | "ended";
type Refused = Error & { status: number };
const ALIVE_MS = 5000;

async function ask<T>(action: string, body: Record<string, unknown>): Promise<T> {
  const r = await fetch(`/api/share-screen/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw Object.assign(new Error(serverMessage(data.error) || `HTTP ${r.status}`), { status: r.status });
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
  // Phones have no screen to choose; Safari on iPad neither.
  const [possible, setPossible] = useState(true);
  useEffect(() => setPossible(!!navigator.mediaDevices?.getDisplayMedia), []);
  const live = useRef<{ ticket: string; room: string; stream: MediaStream | null; transport: ScreenTransport | null; timer: ReturnType<typeof setInterval> | undefined }>({ ticket: "", room: "", stream: null, transport: null, timer: undefined });

  const finish = useCallback((tell: boolean) => {
    const s = live.current;
    if (!s.ticket) return;
    const { ticket } = s;
    clearInterval(s.timer);
    s.transport?.close();
    for (const track of s.stream?.getTracks() ?? []) track.stop();
    live.current = { ticket: "", room: "", stream: null, transport: null, timer: undefined };
    if (tell) void ask("stop", { ticket }).catch(() => {});
    setStep("ended");
  }, []);
  // Closing the page ends it at once, not only after a minute's silence.
  useEffect(() => {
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
      setError((e as Error).message);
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
      const transport = await screenTransport(started.media, track, () => void beat());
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
          if ((e as Refused).status === 410 || (e as Refused).status === 403) finish(false);
        } finally {
          running = false;
        }
      };
      s.timer = setInterval(() => void beat(), ALIVE_MS);
      setStep("sharing");
    } catch (e) {
      const refused = e as Refused;
      for (const x of stream.getTracks()) x.stop();
      s.stream = null;
      if (refused.status === 410) return finish(false);
      setError(refused.status ? refused.message : t("Der Medienserver ist gerade nicht erreichbar. Versuch es noch einmal.", "The media server can't be reached right now. Try again."));
      setStep("ready");
    }
  };

  return (
    <main className="meet-public">
      <section className="meet-card meet-card-narrow" aria-labelledby="share-screen-title">
        {step === "ended" ? (
          <div className="meet-state" role="status">
            <CheckCircle size={36} aria-hidden />
            <h1 id="share-screen-title">{t("Das Teilen ist beendet", "Sharing has ended")}</h1>
            <p>{t("Zum erneuten Teilen gib den neuen Code vom Display ein.", "To share again, enter the new code on the display.")}</p>
            <button
              type="button"
              className="button primary meet-primary"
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
          <div className="meet-state" data-tone="stop" role="alert">
            <XCircle size={36} aria-hidden />
            <h1 id="share-screen-title">{t("Hier geht das nicht", "That doesn't work here")}</h1>
            <p>{t("Dieser Browser kann keinen Bildschirm teilen. Öffne die Adresse vom Display auf einem Computer.", "This browser can't share a screen. Open the address on the display on a computer.")}</p>
          </div>
        ) : step === "sharing" ? (
          <div className="meet-state" data-tone="ok" role="status">
            <MonitorArrowUp size={36} aria-hidden />
            <h1 id="share-screen-title">{t(`Du teilst auf „${display}“`, `You are sharing to “${display}”`)}</h1>
            <p>{t("Lass diese Seite offen. Alle im Raum sehen deinen Bildschirm; ist der Raum in einem Anruf, auch alle dort.", "Keep this page open. Everybody in the room sees your screen; if the room is in a call, so does everybody there.")}</p>
            <button type="button" className="button primary meet-primary" onClick={() => finish(true)}>
              {t("Teilen beenden", "Stop sharing")}
            </button>
          </div>
        ) : (
          <>
            <header className="meet-head">
              <span className="meet-eyebrow">
                <MonitorArrowUp size={14} aria-hidden /> {t("Bildschirm teilen", "Share screen")}
              </span>
              <h1 id="share-screen-title">{step === "code" ? t("Auf ein Display teilen", "Share to a display") : display}</h1>
            </header>
            <form
              className="meet-join"
              onSubmit={(e) => {
                e.preventDefault();
                if (step === "code") void open();
                else if (name.trim()) void share();
              }}
            >
              {step === "code" ? (
                <>
                  <label key="code" className="meet-name">
                    <span>{t("Code auf dem Display", "Code on the display")}</span>
                    <input className="input share-screen-code" autoCapitalize="characters" autoCorrect="off" spellCheck={false} autoComplete="off" required placeholder="7K4M 2QXP" value={code} onChange={(e) => setCode(spaced(e.target.value))} />
                  </label>
                  <p className="meet-hint">{t("Der Code steht in der Raumansicht und gilt einmal.", "The code is shown in the room view and works once.")}</p>
                </>
              ) : (
                <>
                  {/* Keys: the name is a field of its own and takes the focus. */}
                  <label key="name" className="meet-name">
                    <span>{t("Dein Name", "Your name")}</span>
                    <input className="input" value={name} maxLength={60} required autoComplete="name" autoFocus placeholder={t("So steht er auf dem Display", "As the display shows it")} onChange={(e) => setName(e.target.value)} />
                  </label>
                  <p className="meet-hint">{t("Als Nächstes fragt dein Browser, welchen Bildschirm oder welches Fenster du zeigst. Ton wird nicht übertragen.", "Next, your browser asks which screen or window to show. Sound is not transmitted.")}</p>
                </>
              )}
              {error && (
                <p className="meet-error" role="alert">
                  {error}
                </p>
              )}
              <button type="submit" className="button primary meet-primary" disabled={busy || step === "starting" || (step === "code" ? letters(code).length !== 8 : !name.trim())}>
                {step === "code" ? t("Weiter", "Continue") : step === "starting" ? t("Verbindet …", "Connecting …") : t("Bildschirm auswählen", "Choose screen")}
              </button>
            </form>
          </>
        )}
      </section>
    </main>
  );
}
