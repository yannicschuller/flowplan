"use client";
// The guest link of a meeting (#953, /meet/<token>): people without an
// account give their name, wait until a moderator lets them in, and then
// join the meeting's call – audio, video and screen sharing only – once it
// runs. A page shared through a share link shows beside it when a
// moderator chose one. A recording (#954) is asked for on this page like
// in the app: the guest agrees or declines, and joins a recorded call only
// agreeing – or not at all, then joins again later with the button.
// Nothing is kept in the browser: no cookie, no storage; the guest's key
// lives in this tab's memory only.
// The guest link of a running call (#974) opens here as well: no time, the
// call runs already, and the link ends with it.
//
// The page (in the app's style, light and dark, phone and desktop): a card
// with the title, the time and who organises it; before knocking a name
// field, the device check (components/calls/device-check.tsx – camera,
// microphone level, speaker, with or without microphone and camera; kept
// in memory only) and one button; then a calm waiting state with the
// place in the line; a clear message when refused or over.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { loadView } from "../load-view";
import dynamic from "next/dynamic";
import { CalendarBlank, Clock, PhoneCall, UserCircle, XCircle } from "@phosphor-icons/react";
import { focusSoon } from "../focus-after";
import { useT } from "../i18n";
import { LoadFailed } from "../load-state";
import { LOCALE_TAG, tr } from "@/lib/locale-tag";
import { serverAsk } from "@/lib/server-fetch";
import { JOIN_DEFAULT } from "@/lib/calls/prejoin";
import { activeCall, joinCall, serverActiveCall, subscribeActiveCall } from "../calls/call-store";
import type { JoinStart } from "../calls/call-session";
import { useGuestCallShare } from "../calls/call-features";
import { SIDE_DOCK_ROOT } from "../side-panel";
import { formatWhen } from "./meeting-format";
import "@/app/scheduling.css";

const CallScreen = dynamic(() => loadView(() => import("../calls/call-panel").then((m) => ({ default: m.CallScreen }))), { ssr: false });
// The device check opens camera and microphone: only in the browser.
const DeviceCheck = dynamic(() => loadView(() => import("../calls/device-check").then((m) => ({ default: m.DeviceCheck }))), { ssr: false });

type Landing = { kind?: "meeting" | "call"; title: string; start: number | null; duration: number; timeZone: string; running: boolean; call: boolean; share: string | null; organizer?: string | null };
type Me = { guest: string; key: string; name: string };
// "ended": the link no longer counts – the call ended, the link was withdrawn.
type State = "waiting" | "admitted" | "refused" | "incall" | "ended";

const ask = <T extends object>(url: string, body?: unknown) => serverAsk<T>(tr, url, body);
const statusOf = (e: unknown) => (e as { status?: number }).status;

// `footer`: the legal links under the card, away while the call runs.
export function GuestMeeting({ token, footer }: { token: string; footer?: ReactNode }) {
  const t = useT();
  const [landing, setLanding] = useState<Landing | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [me, setMe] = useState<Me | null>(null);
  const [state, setState] = useState<State | null>(null);
  const [position, setPosition] = useState<number | null>(null);
  const [callRuns, setCallRuns] = useState(false);
  // The waiting room got no answer: what it said last still counts.
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState(false);
  // How the guest joins (the device check): in this tab's memory only.
  const [media, setMedia] = useState<JoinStart>({ ...JOIN_DEFAULT, choice: {} });
  // False after the guest left the call (or did not agree to its
  // recording): no joining again until they ask.
  const [wantCall, setWantCall] = useState(true);
  const joined = useRef(false);
  const active = useSyncExternalStore(subscribeActiveCall, activeCall, serverActiveCall);
  // A page shared in the call ("Seite freigeben", lib/calls/page-share.ts):
  // its call-scoped link, once unlocked for this guest – shown instead of
  // the link's page while it runs.
  const callShare = useGuestCallShare();

  const load = useCallback(() => {
    setFailed(null);
    ask<Landing>(`/api/meet/guest?t=${encodeURIComponent(token)}`)
      .then((l) => {
        setFailed(null);
        setLanding(l);
        setCallRuns(l.call);
      })
      .catch(setFailed);
  }, [token]);
  useEffect(load, [load]);

  // An answer that comes in after that of a newer request is dropped.
  const polls = useRef({ sent: 0, answered: 0 });
  const poll = useCallback(async () => {
    if (!me) return;
    const n = ++polls.current.sent;
    const late = () => {
      if (n < polls.current.answered) return true;
      polls.current.answered = n;
      return false;
    };
    try {
      const q = new URLSearchParams({ t: token, guest: me.guest, key: me.key });
      const s = await ask<{ state: State; call: boolean; position?: number }>(`/api/meet/guest/wait?${q}`);
      if (late()) return;
      setLost(false);
      setState(s.state);
      setPosition(s.position ?? null);
      setCallRuns(s.call);
    } catch (e) {
      if (late()) return;
      // Only the server's own answer turns a guest away.
      const status = statusOf(e);
      setLost(status !== 403 && status !== 404);
      if (status === 404) setState("ended");
      else if (status === 403) setState("refused");
    }
  }, [me, token]);
  useEffect(() => {
    if (!me) return;
    void poll();
    const timer = window.setInterval(() => void poll(), 3000);
    return () => window.clearInterval(timer);
  }, [me, poll]);
  // Let in and the call runs: join it (once per admission), with the
  // device check's choice.
  useEffect(() => {
    if (!me || !wantCall || joined.current || (state !== "admitted" && state !== "incall") || !callRuns) return;
    joined.current = true;
    void joinCall({ kind: "meeting", id: me.guest }, { id: me.guest, name: me.name }, { base: "/api/meet/guest/call", extra: { t: token, guest: me.guest, key: me.key } }, undefined, { start: media });
  }, [me, state, callRuns, token, wantCall, media]);
  useEffect(() => {
    if (!active && joined.current) {
      joined.current = false;
      setWantCall(false);
    }
  }, [active]);
  // Leaving the page leaves the waiting room.
  useEffect(() => {
    if (!me) return;
    const bye = () => navigator.sendBeacon("/api/meet/guest/leave", new Blob([JSON.stringify({ t: token, guest: me.guest, key: me.key })], { type: "application/json" }));
    window.addEventListener("pagehide", bye);
    return () => window.removeEventListener("pagehide", bye);
  }, [me, token]);

  const waiting = useRef<HTMLHeadingElement>(null);
  async function knock() {
    setBusy(true);
    setError(null);
    try {
      const answer = await ask<Me>("/api/meet/guest/knock", { t: token, name });
      setMe(answer);
      setState("waiting");
      focusSoon(() => waiting.current);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!landing)
    return (
      <main className="meet-public">
        <div className="meet-card meet-card-narrow">
          {statusOf(failed ?? {}) === 404 ? (
            <div className="meet-state" data-tone="stop" role="alert">
              <XCircle size={36} aria-hidden />
              <h1>{t("Dieser Link gilt nicht mehr", "This link no longer works")}</h1>
              <p>{(failed as Error).message}</p>
            </div>
          ) : failed ? (
            <LoadFailed error={failed} onRetry={load} size="sm" />
          ) : (
            <p className="meet-loading" role="status">
              {t("Wird geladen …", "Loading …")}
            </p>
          )}
        </div>
        {footer}
      </main>
    );
  const shared = callShare ?? landing.share;
  const sharing = !!shared && !!state && state !== "waiting" && state !== "refused" && state !== "ended";
  const inCall = !!active;
  const title = landing.title || (landing.kind === "call" ? t("Anruf", "Call") : t("Meeting", "Meeting"));
  return (
    <main className="meet-public">
      <div className="meet-guest" data-share={sharing ? "true" : "false"} data-call={inCall ? "true" : "false"}>
        <section className="meet-card" aria-labelledby="meet-title">
          <header className="meet-head">
            <span className="meet-eyebrow">
              <PhoneCall size={14} aria-hidden /> {landing.kind === "call" ? t("Einladung zum Anruf", "Invitation to a call") : t("Einladung zum Meeting", "Invitation to a meeting")}
              {(landing.running || callRuns) && <span className="meet-live">{t("läuft", "live")}</span>}
            </span>
            <h1 id="meet-title">{title}</h1>
            <ul className="meet-facts">
              {landing.start !== null && (
                <li>
                  <CalendarBlank size={16} aria-hidden />
                  <span>{formatWhen(landing.start, landing.duration, landing.timeZone, LOCALE_TAG)}</span>
                  <small>{landing.timeZone}</small>
                </li>
              )}
              {landing.organizer && (
                <li>
                  <UserCircle size={16} aria-hidden />
                  <span>{landing.kind === "call" ? t(`Eingeladen von ${landing.organizer}`, `Invited by ${landing.organizer}`) : t(`Organisiert von ${landing.organizer}`, `Organised by ${landing.organizer}`)}</span>
                </li>
              )}
            </ul>
          </header>
          {!me && (
            <form
              className="meet-join"
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim()) void knock();
              }}
            >
              <label className="meet-name">
                <span>{t("Dein Name", "Your name")}</span>
                <input className="input" value={name} maxLength={60} required autoComplete="name" placeholder={t("So sehen dich die anderen", "How the others see you")} onChange={(e) => setName(e.target.value)} />
              </label>
              <DeviceCheck value={media} onChange={setMedia} remember={false} name={name.trim() || "?"} />
              <p className="meet-hint">{t("Du nimmst als Gast teil: nur mit Ton, Kamera und Bildschirm. Jemand aus dem Meeting lässt dich herein.", "You join as a guest: with sound, camera and screen only. Someone from the meeting lets you in.")}</p>
              {error && (
                <p className="meet-error" role="alert">
                  {error}
                </p>
              )}
              <button type="submit" className="button primary meet-primary" disabled={busy || !name.trim()}>
                {t("In den Warteraum", "Enter the waiting room")}
              </button>
            </form>
          )}
          {me && state === "waiting" && (
            <div className="meet-state" data-tone="wait">
              <span className="meet-pulse" aria-hidden>
                <span />
                <span />
                <span />
              </span>
              <h2 ref={waiting}>{t("Du bist im Warteraum.", "You are in the waiting room.")}</h2>
              <p>{t("Gleich lässt dich jemand herein. Lass diese Seite offen.", "Someone will let you in shortly. Keep this page open.")}</p>
              <p className={position === null ? "sr-only" : "meet-position"} role="status">
                {position === null ? "" : position <= 1 ? t("Du bist als Nächstes dran.", "You are next.") : t(`Vor dir warten ${position - 1}.`, `${position - 1} waiting before you.`)}
              </p>
            </div>
          )}
          {me && (state === "admitted" || state === "incall") && !callRuns && (
            <div className="meet-state" data-tone="ok" role="status">
              <Clock size={32} aria-hidden />
              <h2>{t("Du bist dabei.", "You are in.")}</h2>
              <p>{t("Der Anruf beginnt, sobald jemand aus dem Meeting ihn startet.", "The call begins as soon as someone from the meeting starts it.")}</p>
            </div>
          )}
          {me && (state === "admitted" || state === "incall") && callRuns && !wantCall && !active && (
            <div className="meet-state" data-tone="ok">
              <p>{t("Du hast den Anruf verlassen.", "You left the call.")}</p>
              <button type="button" className="button primary meet-primary" onClick={() => setWantCall(true)}>
                {t("Dem Anruf beitreten", "Join the call")}
              </button>
            </div>
          )}
          {me && state === "refused" && (
            <div className="meet-state" data-tone="stop" role="alert">
              <XCircle size={36} aria-hidden />
              <h2>{t("Du wurdest nicht hereingelassen.", "You were not let in.")}</h2>
              <p>{t("Wenn das ein Versehen war, frag die Person, die dich eingeladen hat.", "If that was a mistake, ask the person who invited you.")}</p>
            </div>
          )}
          {me && state === "ended" && (
            <div className="meet-state" data-tone="stop" role="alert">
              <XCircle size={36} aria-hidden />
              <h2>{t("Das Meeting ist vorbei.", "The meeting is over.")}</h2>
              <p>{t("Der Anruf wurde beendet oder der Link gilt nicht mehr.", "The call ended or the link no longer works.")}</p>
            </div>
          )}
          {me && lost && state !== "refused" && state !== "ended" && (
            <p className="meet-hint" role="status">
              {t("Keine Verbindung. Es wird weiter versucht …", "No connection. Still trying …")}
            </p>
          )}
          <div id={SIDE_DOCK_ROOT} className="meet-dock" />
          {active && <CallScreen self={{ id: me?.guest ?? "", name: me?.name ?? "" }} />}
        </section>
        {sharing && <iframe key={shared!} className="meet-share-frame" src={`/share/${encodeURIComponent(shared!)}`} title={t("Geteilte Seite", "Shared page")} sandbox="allow-scripts allow-same-origin allow-forms allow-popups" />}
      </div>
      {!inCall && footer}
    </main>
  );
}
