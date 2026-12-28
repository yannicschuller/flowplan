"use client";
// The "Personen" tab of the call screen (modules/calls/ui/call-tabs.tsx):
// who waits in the waiting room (moderators let them in), everyone in the
// call with their microphone, hand and connection as small icons, and what
// whoever runs the call does with them – let a raised hand speak (or back to
// listening), ask for the microphone or camera, co-moderation, the breakout
// room, remove; "Alle stummschalten" and "Alle Hände senken" above the list.
// Guests see the same list without the actions. No inline styles
// (modules/calls/ui/calls.css).
import { useState } from "react";
import { CircleNotch, Crown, Devices, Door, Ear, HandPalm, Microphone, MicrophoneSlash, Monitor, SpeakerSlash, UserMinus, VideoCamera, WarningCircle } from "@phosphor-icons/react";
import type { Participant } from "@/modules/calls/store";
import { useT } from "@/modules/i18n/ui/i18n";
import { cn } from "@/modules/ui/cn";
import { classifyError } from "@/modules/shared/error-kinds";
import { api, Avatar, errorView, showError } from "@/modules/ui/ui/ui";
import { badge, hint, ROW } from "./call-parts";
import type { CallSession, SessionView } from "./call-session";
import { CallWaitingGuests, type useCallWaitingRoom } from "./call-guests";
import { RoomOf } from "./call-extras";
import { QualityMark, stalledText } from "./call-stage";

type Room = ReturnType<typeof useCallWaitingRoom>;

export const handRaised = (p: Participant) => !!p.hand || !!p.devices?.some((d) => d.hand);
// The raised hands someone who may let them speak sees (as the list below).
export function raisedHands(view: SessionView) {
  return (view.call?.people ?? []).filter((p) => p.id !== view.self.id && handRaised(p)).length;
}

export function CallPeople({ view, session, room }: { view: SessionView; session: CallSession; room: Room }) {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const call = view.call;
  if (!call) return null;
  const run = (path: "ask" | "co-moderator" | "mute-room", body: { user: string; what?: "mic" | "cam" } | { user: string; on: boolean }) => {
    session
      .request(path, body)
      .then(() => setError(null))
      .catch((e) => setError(errorView(classifyError(e).kind).title));
  };
  // The display this person sent the call to (#1518); moderators remove it as anybody else.
  const takeBack = (id: string) => {
    api(`/api/displays/send/${id}/end`, { call: call.id, client: session.client })
      .then(() => setError(null))
      .catch((e) => setError(errorView(classifyError(e).kind).title));
  };
  // Who may let a raised hand speak: whoever may speak; a webinar's stage is the moderators' business.
  const mayLet = view.right === "speak" && !(call.webinar && !view.moderator);
  const self = view.self.id;
  // Raised hands first, then oneself, then the others as they came.
  const order = (p: Participant) => (p.id !== self && handRaised(p) ? 0 : p.id === self ? 1 : 2);
  const people = [...call.people].sort((a, b) => order(a) - order(b) || (a.hand ?? 0) - (b.hand ?? 0));
  const moderate = view.moderator && !session.guest;
  return (
    <div className="flex flex-col gap-2.5">
      <CallWaitingGuests room={room} />
      {view.moderator && (
        <div className={ROW}>
          <button type="button" className="button compact" onClick={() => session.muteAll().catch(() => showError("unknown"))}>
            <SpeakerSlash size={14} aria-hidden /> {t("Alle stummschalten", "Mute everyone")}
          </button>
          <button type="button" className="button compact" onClick={() => session.lowerHands().catch(() => showError("unknown"))}>
            {t("Alle Hände senken", "Lower all hands")}
          </button>
        </div>
      )}
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0" aria-label={t("Im Anruf", "In the call")}>
        {people.map((p) => {
          const me = p.id === self;
          const devices = 1 + (p.devices?.length ?? 0);
          const mic = p.media.mic || !!p.devices?.some((d) => d.media.mic);
          const hand = handRaised(p);
          const remote = view.remote.find((r) => r.userId === p.id);
          const connecting = !me && p.speaker && !!remote && remote.state !== "connected";
          const co = call.coModerators.includes(p.id);
          const role = p.moderator ? (co ? t("Co-Moderation", "Co-moderator") : t("moderiert", "moderator")) : p.kind === "room" ? t("Raum", "Room||meeting room") : p.kind ? t("Display", "Display||device") : p.guest ? t("Gast", "Guest") : null;
          const let_ = mayLet && !me && (hand || p.admitted) ? (!p.speaker ? "let" : p.admitted ? "back" : null) : null;
          return (
            <li key={p.id} className={cn("display-grid min-h-10 grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-1 rounded-md px-1.5 py-1.25 text-sm", hand ? "bg-call-warn-faint" : "hover-any:bg-hover")} data-person={p.id}>
              {p.kind ? (
                <span className="display-grid size-6 place-items-center rounded-control bg-hover text-secondary-text" aria-hidden>
                  {p.kind === "room" ? <Door size={16} /> : <Monitor size={16} />}
                </span>
              ) : (
                <Avatar name={p.name} userId={p.guest ? null : p.id} small />
              )}
              <span className="flex min-w-0 flex-col">
                <span className="overflow-hidden text-ellipsis whitespace-nowrap">{me ? t(`${p.name} (du)`, `${p.name} (you)`) : p.name}</span>
                {(role || (call.breakout && p.room > 0 && !moderate)) && (
                  <small className="overflow-hidden text-xs text-ellipsis whitespace-nowrap text-muted-foreground">
                    {[role, call.breakout && p.room > 0 && !moderate ? t(`Raum ${p.room}`, `Room ${p.room}`) : null].filter(Boolean).join(" · ")}
                  </small>
                )}
              </span>
              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                {hand && (
                  <span className={badge("hand")} title={t("Hand gehoben", "Hand raised")}>
                    <HandPalm size={14} weight="fill" aria-label={t("Hand gehoben", "Hand raised")} />
                  </span>
                )}
                {!p.speaker ? (
                  <span className={badge("subtle")} title={t("Hört zu", "Listening")}>
                    <Ear size={14} aria-label={t("Hört zu", "Listening")} />
                  </span>
                ) : !mic ? (
                  <span className={badge("muted")} title={t("Stummgeschaltet", "Muted||microphone")}>
                    <MicrophoneSlash size={14} aria-label={t("Stummgeschaltet", "Muted||microphone")} />
                  </span>
                ) : (
                  <span className={badge("subtle")} title={t("Mikrofon ist an", "Microphone is on")}>
                    <Microphone size={14} aria-label={t("Mikrofon ist an", "Microphone is on")} />
                  </span>
                )}
                {devices > 1 && !p.kind && (
                  <span className={badge()} title={t(`Auf ${devices} Geräten im Anruf`, `In the call on ${devices} devices`)}>
                    <Devices size={14} aria-label={t(`Auf ${devices} Geräten im Anruf`, `In the call on ${devices} devices`)} />
                  </span>
                )}
                {connecting && remote && view.stalled.includes(remote.userId) ? (
                  <span className={badge("stalled")} title={stalledText(t, view.turn)}>
                    <WarningCircle size={14} aria-label={stalledText(t, view.turn)} />
                  </span>
                ) : connecting ? (
                  <span className={cn(badge("subtle"), "call-connecting [&_svg]:animate-call-spin")} title={t("verbindet …", "connecting …")}>
                    <CircleNotch size={14} aria-label={t("verbindet …", "connecting …")} />
                  </span>
                ) : (
                  <QualityMark quality={me ? view.ownQuality : (view.quality[p.id] ?? "unknown")} />
                )}
              </span>
              {!view.moderator && p.sent?.by === self && (
                <span className="no-select inline-flex items-center [&_.icon-button]:h-7 [&_.icon-button]:w-7">
                  <button type="button" className="icon-button" title={t(`${p.name} entfernen`, `Remove ${p.name}`)} aria-label={t(`${p.name} entfernen`, `Remove ${p.name}`)} onClick={() => takeBack(p.sent!.id)}>
                    <UserMinus size={16} />
                  </button>
                </span>
              )}
              {!me && view.moderator && (
                <span className="no-select inline-flex items-center [&_.icon-button]:h-7 [&_.icon-button]:w-7">
                  {p.kind === "room" && p.media.mic && (
                    <button type="button" className="icon-button" title={t(`${p.name} stummschalten`, `Mute ${p.name}`)} aria-label={t(`${p.name} stummschalten`, `Mute ${p.name}`)} onClick={() => run("mute-room", { user: p.id })}>
                      <MicrophoneSlash size={16} />
                    </button>
                  )}
                  {moderate && !p.kind && p.speaker && !p.media.mic && (
                    <button type="button" className="icon-button" title={t(`${p.name} bitten, das Mikrofon einzuschalten`, `Ask ${p.name} to switch on the microphone`)} aria-label={t(`${p.name} bitten, das Mikrofon einzuschalten`, `Ask ${p.name} to switch on the microphone`)} onClick={() => run("ask", { user: p.id, what: "mic" })}>
                      <Microphone size={16} />
                    </button>
                  )}
                  {moderate && !p.kind && p.speaker && !p.media.cam && (
                    <button type="button" className="icon-button" title={t(`${p.name} bitten, die Kamera einzuschalten`, `Ask ${p.name} to switch on the camera`)} aria-label={t(`${p.name} bitten, die Kamera einzuschalten`, `Ask ${p.name} to switch on the camera`)} onClick={() => run("ask", { user: p.id, what: "cam" })}>
                      <VideoCamera size={16} />
                    </button>
                  )}
                  {moderate && !p.guest && p.speaker && (co || !p.moderator) && (
                    <button type="button" className="icon-button" aria-pressed={co} title={co ? t(`Co-Moderation von ${p.name} beenden`, `End ${p.name}'s co-moderation`) : t(`${p.name} zur Co-Moderation machen`, `Make ${p.name} a co-moderator`)} aria-label={co ? t(`Co-Moderation von ${p.name} beenden`, `End ${p.name}'s co-moderation`) : t(`${p.name} zur Co-Moderation machen`, `Make ${p.name} a co-moderator`)} onClick={() => run("co-moderator", { user: p.id, on: !co })}>
                      <Crown size={16} weight={co ? "fill" : "regular"} />
                    </button>
                  )}
                  {view.moderator && (
                    <button type="button" className="icon-button" title={t(`${p.name} entfernen`, `Remove ${p.name}`)} aria-label={t(`${p.name} entfernen`, `Remove ${p.name}`)} onClick={() => session.remove(p.id).catch(() => showError("unknown"))}>
                      <UserMinus size={16} />
                    </button>
                  )}
                </span>
              )}
              {(let_ || (view.moderator && call.breakout && !p.kind)) && (
                <span className="col-[2/-1] flex flex-wrap items-center gap-1.5">
                  {let_ === "let" && (
                    <button type="button" className="button compact" onClick={() => session.allow(p.id, true).catch(() => showError("unknown"))}>
                      {call.webinar ? t("Auf die Bühne holen", "Bring on stage") : t("Sprechen lassen", "Let speak")}
                    </button>
                  )}
                  {let_ === "back" && (
                    <button type="button" className="button compact" onClick={() => session.allow(p.id, false).catch(() => showError("unknown"))}>
                      {t("Wieder zuhören lassen", "Back to listening")}
                    </button>
                  )}
                  {view.moderator && call.breakout && !p.kind && <RoomOf view={view} session={session} userId={p.id} />}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {moderate && call.people.length > 1 && <p className={hint("subtle")}>{t("Eine Bitte schaltet nichts ein – nur die Person selbst.", "A request switches nothing on – only the person themselves can.")}</p>}
      {error && (
        <p className={hint("warn")} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
