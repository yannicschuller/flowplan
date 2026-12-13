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
// field, the device check (modules/calls/ui/device-check.tsx – camera,
// microphone level, speaker, with or without microphone and camera; kept
// in memory only) and one button; then a calm waiting state with the
// place in the line; a clear message when refused or over.
import { useCallback, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import dynamic from "@/modules/ui/ui/lazy-view";
import { CalendarBlank, Clock, PhoneCall, UserCircle, XCircle } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { JOIN_DEFAULT } from "@/modules/calls/prejoin";
import { activeCall, joinCall, serverActiveCall, subscribeActiveCall } from "@/modules/calls/ui/call-store";
import type { JoinStart } from "@/modules/calls/ui/call-session";
import { useGuestCallShare } from "@/modules/calls/ui/call-features";
import { SIDE_DOCK_ROOT } from "@/modules/ui/side-panel";
import type { GuestRow, guestLanding, guestState, knock } from "@/modules/calls/guests";
import { GUEST_NAME_MAX } from "@/modules/calls/meeting-rules";
import { formatWhen } from "./meeting-format";
import { cn } from "@/modules/ui/cn";
import { MEET_CARD, MEET_PUBLIC, MEET_TITLE, ask } from "./meet-page";
import "@/modules/scheduling/ui/scheduling.css";

const CallScreen = dynamic(() => import("@/modules/calls/ui/call-panel").then((m) => ({ default: m.CallScreen })), { ssr: false });
// The device check opens camera and microphone: only in the browser.
const DeviceCheck = dynamic(() => import("@/modules/calls/ui/device-check").then((m) => ({ default: m.DeviceCheck })), { ssr: false });

type Landing = Awaited<ReturnType<typeof guestLanding>>;
type Me = Awaited<ReturnType<typeof knock>>;
// "ended": the link no longer counts – the call ended, the link was withdrawn.
type State = GuestRow["state"] | "ended";

// Waiting, let in, refused, over: an icon, a line, a calm sentence.
const STATE_BASE = cn("display-grid justify-items-center gap-2 px-3 pb-2 text-center");
const STATE = cn(STATE_BASE, "border-t border-t-border pt-7");
const STATE_HEADING = cn("m-0 text-[1.1875rem]");
const STATE_TEXT = cn("m-0 max-w-[42ch] leading-[1.5] text-secondary-text");
const PRIMARY = cn("button primary min-h-11 justify-center text-base");
// A line of the facts: the time, who organises it.
const FACT = cn("flex flex-wrap items-center gap-x-2 gap-y-1");
const FACT_ICON = cn("flex-none text-muted-foreground");
const ERROR = cn("m-0 rounded-[0.5rem] bg-danger-soft px-3 py-2 text-md text-danger meet-error");

export function GuestMeeting({ token }: { token: string }) {
  return <GuestRoom key={token} token={token} />;
}

function GuestRoom({ token }: { token: string }) {
  const t = useT();
  const [landing, setLanding] = useState<Landing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [me, setMe] = useState<Me | null>(null);
  const [state, setState] = useState<State | null>(null);
  const [position, setPosition] = useState<number | null>(null);
  const [callRuns, setCallRuns] = useState(false);
  const [busy, setBusy] = useState(false);
  // How the guest joins (the device check): in this tab's memory only.
  const [media, setMedia] = useState<JoinStart>({ ...JOIN_DEFAULT, choice: {} });
  // False after the guest left the call (or did not agree to its
  // recording): no joining again until they ask.
  const [wantCall, setWantCall] = useState(true);
  const joined = useRef(false);
  const active = useSyncExternalStore(subscribeActiveCall, activeCall, serverActiveCall);
  // A page shared in the call ("Seite freigeben", modules/calls/page-share.ts):
  // its call-scoped link, once unlocked for this guest – shown instead of
  // the link's page while it runs.
  const callShare = useGuestCallShare();

  const load = useCallback((signal: AbortSignal) => ask<Landing>(`/api/meet/guest?t=${encodeURIComponent(token)}`, undefined, signal), [token]);
  useAbortableTask(load, {
    onSuccess: (l) => {
      setLanding(l);
      setCallRuns(l.call);
    },
    onError: (e) => setError(e.message),
  });

  const poll = useEffectEvent((signal: AbortSignal) => {
    if (!me) return;
    const q = new URLSearchParams({ t: token, guest: me.guest, key: me.key });
    ask<Awaited<ReturnType<typeof guestState>>>(`/api/meet/guest/wait?${q}`, undefined, signal)
      .then((s) => {
        if (signal.aborted) return;
        setState(s.state);
        setPosition(s.position ?? null);
        setCallRuns(s.call);
      })
      .catch((e) => {
        if (signal.aborted) return;
        setState(e?.status === 404 ? "ended" : "refused");
        setError(e?.message);
      });
  });
  useSubscription(() => {
    const controller = new AbortController();
    const tick = () => poll(controller.signal);
    if (me) tick();
    const timer = me ? window.setInterval(tick, 3000) : undefined;
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [me]);
  // Let in and the call runs: join it (once per admission), with the
  // device check's choice.
  const join = useEffectEvent(() => {
    if (!me || joined.current) return;
    joined.current = true;
    joinCall({ kind: "meeting", id: me.guest }, { id: me.guest, name: me.name }, { base: "/api/meet/guest/call", extra: { t: token, guest: me.guest, key: me.key } }, undefined, { start: media })
      .catch((e) => {
        joined.current = false;
        setWantCall(false);
        setError(e?.message);
      });
  });
  useSubscription(() => {
    if (me && wantCall && (state === "admitted" || state === "incall") && callRuns) join();
    return subscribeActiveCall(() => {
      if (!activeCall() && joined.current) {
        joined.current = false;
        setWantCall(false);
      }
    });
  }, [me, state, callRuns, wantCall]);
  // Leaving the page leaves the waiting room.
  useWindowListener("pagehide", () => {
    if (me) navigator.sendBeacon("/api/meet/guest/leave", new Blob([JSON.stringify({ t: token, guest: me.guest, key: me.key })], { type: "application/json" }));
  });

  async function knock() {
    setBusy(true);
    setError(null);
    try {
      const answer = await ask<Me>("/api/meet/guest/knock", { t: token, name });
      setMe(answer);
      setState("waiting");
    } catch (e) {
      setError(e instanceof Error ? e.message : null);
    } finally {
      setBusy(false);
    }
  }

  if (!landing)
    return (
      <main className={MEET_PUBLIC}>
        <div className={MEET_CARD}>
          {error ? (
            <div className={cn(STATE_BASE, "pt-2")} data-tone="stop" role="alert">
              <XCircle size={36} className="text-danger" aria-hidden />
              <h1 className={cn(MEET_TITLE, "text-[1.1875rem] leading-[1.2] at-sheet:text-[1.375rem]")}>{t("Dieser Link gilt nicht mehr", "This link no longer works")}</h1>
              <p className={STATE_TEXT}>{error}</p>
            </div>
          ) : (
            <p className="m-0 text-muted-foreground" role="status">
              {t("Lädt …", "Loading …")}
            </p>
          )}
        </div>
      </main>
    );
  const shared = callShare ?? landing.share;
  const sharing = !!shared && !!state && state !== "waiting" && state !== "refused" && state !== "ended";
  const inCall = !!active;
  const title = landing.title || (landing.kind === "call" ? t("Anruf", "Call") : t("Meeting", "Meeting"));
  return (
    <main className={MEET_PUBLIC}>
      <div
        className={cn(
          "display-grid w-full max-w-350 grid-cols-[minmax(0,1fr)] justify-items-center gap-4",
          sharing && "grid-cols-[minmax(0,1fr)_minmax(20rem,26.25rem)] [align-items:start] meet-narrow:grid-cols-[minmax(0,1fr)]",
        )}
        data-share={sharing ? "true" : "false"}
        data-call={inCall ? "true" : "false"}
      >
        <section className={cn(MEET_CARD, sharing ? "w-full" : inCall && "w-[min(60rem,100%)]")} aria-labelledby="meet-title">
          <header className="display-grid gap-2">
            <span className="inline-flex flex-wrap items-center gap-1.5 text-sm font-semibold tracking-label text-muted-foreground uppercase">
              <PhoneCall size={14} aria-hidden /> {landing.kind === "call" ? t("Einladung zum Anruf", "Invitation to a call") : t("Einladung zum Meeting", "Invitation to a meeting")}
              {(landing.running || callRuns) && <span className="rounded-control bg-ok-soft px-2 py-px [letter-spacing:normal] text-ok normal-case">{t("läuft", "live")}</span>}
            </span>
            <h1 id="meet-title" className={MEET_TITLE}>
              {title}
            </h1>
            <ul className="m-0 display-grid list-none gap-1 p-0 text-secondary-text">
              {landing.start !== null && (
                <li className={FACT}>
                  <CalendarBlank size={16} className={FACT_ICON} aria-hidden />
                  <span>{formatWhen(landing.start, landing.duration, landing.timeZone, LOCALE_TAG)}</span>
                  <small className="text-sm text-muted-foreground">{landing.timeZone}</small>
                </li>
              )}
              {landing.organizer && (
                <li className={FACT}>
                  <UserCircle size={16} className={FACT_ICON} aria-hidden />
                  <span>{landing.kind === "call" ? t(`Eingeladen von ${landing.organizer}`, `Invited by ${landing.organizer}`) : t(`Organisiert von ${landing.organizer}`, `Organised by ${landing.organizer}`)}</span>
                </li>
              )}
            </ul>
          </header>
          {!me && (
            <form
              className="meet-join display-grid min-w-0 gap-4 border-t border-t-border pt-5"
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim()) return knock();
              }}
            >
              <label className="meet-name m-0 display-grid gap-1.5 font-semibold">
                <span>{t("Dein Name", "Your name")}</span>
                <input className="input min-h-11 w-full text-[1rem] font-normal" value={name} maxLength={GUEST_NAME_MAX} required autoComplete="name" placeholder={t("So sehen dich die anderen", "How the others see you")} onChange={(e) => setName(e.target.value)} />
              </label>
              <DeviceCheck value={media} onChange={setMedia} remember={false} name={name.trim() || "?"} />
              <p className="m-0 text-md leading-[1.5] text-muted-foreground">{t("Du nimmst als Gast teil: nur mit Ton, Kamera und Bildschirm. Jemand aus dem Meeting lässt dich herein.", "You join as a guest: with sound, camera and screen only. Someone from the meeting lets you in.")}</p>
              {error && (
                <p className={ERROR} role="alert">
                  {error}
                </p>
              )}
              <button type="submit" className={PRIMARY} disabled={busy || !name.trim()}>
                {t("In den Warteraum", "Enter the waiting room")}
              </button>
            </form>
          )}
          {me && state === "waiting" && (
            <div className={STATE} data-tone="wait" role="status">
              <span className="meet-pulse mb-2 inline-flex gap-2" aria-hidden>
                <span className="size-3 rounded-[50%] bg-primary animate-meet-breathe" />
                <span className="size-3 rounded-[50%] bg-primary animate-meet-breathe-2" />
                <span className="size-3 rounded-[50%] bg-primary animate-meet-breathe-3" />
              </span>
              <h2 className={STATE_HEADING}>{t("Du bist im Warteraum.", "You are in the waiting room.")}</h2>
              <p className={STATE_TEXT}>{t("Gleich lässt dich jemand herein. Lass diese Seite offen.", "Someone will let you in shortly. Keep this page open.")}</p>
              {position !== null && (
                <p className={cn(STATE_TEXT, "rounded-control bg-hover px-3 py-1 text-md leading-[1.5] font-medium")}>{position <= 1 ? t("Du bist als Nächstes dran.", "You are next.") : t(`Vor dir warten ${position - 1}.`, `${position - 1} waiting before you.`)}</p>
              )}
            </div>
          )}
          {me && (state === "admitted" || state === "incall") && !callRuns && (
            <div className={STATE} data-tone="ok" role="status">
              <Clock size={32} className="text-ok" aria-hidden />
              <h2 className={STATE_HEADING}>{t("Du bist dabei.", "You are in.")}</h2>
              <p className={STATE_TEXT}>{t("Der Anruf beginnt, sobald jemand aus dem Meeting ihn startet.", "The call begins as soon as someone from the meeting starts it.")}</p>
            </div>
          )}
          {me && (state === "admitted" || state === "incall") && callRuns && !wantCall && !active && (
            <div className={STATE} data-tone="ok">
              <p className={STATE_TEXT}>{t("Du hast den Anruf verlassen.", "You left the call.")}</p>
              <button type="button" className={PRIMARY} onClick={() => setWantCall(true)}>
                {t("Dem Anruf beitreten", "Join the call")}
              </button>
            </div>
          )}
          {me && state === "refused" && (
            <div className={STATE} data-tone="stop" role="alert">
              <XCircle size={36} className="text-danger" aria-hidden />
              <h2 className={STATE_HEADING}>{t("Du wurdest nicht hereingelassen.", "You were not let in.")}</h2>
              <p className={STATE_TEXT}>{t("Wenn das ein Versehen war, frag die Person, die dich eingeladen hat.", "If that was a mistake, ask the person who invited you.")}</p>
            </div>
          )}
          {me && state === "ended" && (
            <div className={STATE} data-tone="stop" role="alert">
              <XCircle size={36} className="text-danger" aria-hidden />
              <h2 className={STATE_HEADING}>{t("Das Meeting ist vorbei.", "The meeting is over.")}</h2>
              <p className={STATE_TEXT}>{t("Der Anruf wurde beendet oder der Link gilt nicht mehr.", "The call ended or the link no longer works.")}</p>
            </div>
          )}
          {me && error && state !== "refused" && state !== "ended" && <p className={ERROR} role="alert">{error}</p>}
          <div
            id={SIDE_DOCK_ROOT}
            className={cn("relative [&_.side-panel]:relative [&_.side-panel]:inset-auto [&_.side-panel]:h-full [&_.side-panel]:w-full", inCall && "min-h-[60vh]")}
          />
          {active && <CallScreen self={{ id: me?.guest ?? "", name: me?.name ?? "" }} />}
        </section>
        {sharing && <iframe key={shared!} className="meet-share-frame min-h-[70vh] w-full rounded-[0.75rem] border border-border bg-white" src={`/share/${encodeURIComponent(shared!)}`} title={t("Geteilte Seite", "Shared page")} sandbox="allow-scripts allow-same-origin allow-forms allow-popups" />}
      </div>
    </main>
  );
}
