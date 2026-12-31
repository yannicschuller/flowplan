"use client";
// The "Personen" tab of the call screen (components/calls/call-tabs.tsx):
// who waits in the waiting room (moderators let them in), everyone in the
// call with their microphone, hand and connection as small icons, and what
// whoever runs the call does with them – let a raised hand speak (or back to
// listening), ask for the microphone or camera, co-moderation, the breakout
// room, remove; "Alle stummschalten" and "Alle Hände senken" above the list.
// Guests see the same list without the actions. No inline styles
// (app/calls.css).
import { useState } from "react";
import { CircleNotch, Crown, Devices, Door, Ear, HandPalm, Microphone, MicrophoneSlash, Monitor, SpeakerSlash, UserMinus, VideoCamera, WarningCircle } from "@phosphor-icons/react";
import type { Participant } from "@/lib/calls/store";
import { useT } from "../i18n";
import { api, Avatar } from "../ui";
import { confirmAsk, confirmDanger } from "../confirm-dialog";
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
  const run = (path: string, body: Record<string, unknown>) =>
    session
      .request(path, body)
      .then(() => setError(null))
      .catch((e) => setError((e as Error).message));
  // The display this person sent the call to (#1518); moderators remove it as anybody else.
  const takeBack = (id: string) =>
    api(`/api/displays/send/${id}/end`, { call: call.id, client: session.client })
      .then(() => setError(null))
      .catch((e) => setError((e as Error).message));
  // Who is taken out stays out while the call runs. A display somebody sent
  // the call to can be sent it again: not asked, as with the sender's own.
  const remove = async (p: Participant) => {
    const ok =
      !!p.sent ||
      (p.guest
        ? await confirmAsk(t(`${p.name} entfernen? Über den Gastlink geht es dann nur zurück in den Warteraum.`, `Remove ${p.name}? The guest link then only leads back to the waiting room.`), t("Entfernen", "Remove"))
        : await confirmDanger(t(`${p.name} aus dem Anruf entfernen? Wieder beitreten geht nicht, solange er läuft.`, `Remove ${p.name} from the call? Joining again is not possible while it runs.`), t("Entfernen", "Remove")));
    if (ok) await session.remove(p.id);
  };
  // Who may let a raised hand speak: whoever may speak; a webinar's stage is the moderators' business.
  const mayLet = view.right === "speak" && !(call.webinar && !view.moderator);
  const self = view.self.id;
  // Raised hands first, then oneself, then the others as they came.
  const order = (p: Participant) => (p.id !== self && handRaised(p) ? 0 : p.id === self ? 1 : 2);
  const people = [...call.people].sort((a, b) => order(a) - order(b) || (a.hand ?? 0) - (b.hand ?? 0));
  const moderate = view.moderator && !session.guest;
  return (
    <div className="call-people-tab">
      <CallWaitingGuests room={room} />
      {view.moderator && (
        <div className="call-tool-row">
          <button type="button" className="button compact" onClick={() => void session.muteAll()}>
            <SpeakerSlash size={14} aria-hidden /> {t("Alle stummschalten", "Mute everyone")}
          </button>
          <button type="button" className="button compact" onClick={() => void session.lowerHands()}>
            {t("Alle Hände senken", "Lower all hands")}
          </button>
        </div>
      )}
      <ul className="call-roster" aria-label={t("Im Anruf", "In the call")}>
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
            <li key={p.id} className={`call-roster-row${hand ? " hand" : ""}`} data-person={p.id}>
              {p.kind ? (
                <span className="call-roster-room" aria-hidden>
                  {p.kind === "room" ? <Door size={16} /> : <Monitor size={16} />}
                </span>
              ) : (
                <Avatar name={p.name} userId={p.guest ? null : p.id} small />
              )}
              <span className="call-roster-who">
                <span className="call-roster-name">{me ? t(`${p.name} (du)`, `${p.name} (you)`) : p.name}</span>
                {(role || (call.breakout && p.room > 0 && !moderate)) && (
                  <small className="call-roster-role">
                    {[role, call.breakout && p.room > 0 && !moderate ? t(`Raum ${p.room}`, `Room ${p.room}`) : null].filter(Boolean).join(" · ")}
                  </small>
                )}
              </span>
              <span className="call-roster-state">
                {hand && (
                  <span className="call-badge hand" title={t("Hand gehoben", "Hand raised")}>
                    <HandPalm size={14} weight="fill" aria-label={t("Hand gehoben", "Hand raised")} />
                  </span>
                )}
                {!p.speaker ? (
                  <span className="call-badge subtle" title={t("Hört zu", "Listening")}>
                    <Ear size={14} aria-label={t("Hört zu", "Listening")} />
                  </span>
                ) : !mic ? (
                  <span className="call-badge muted" title={t("Stummgeschaltet", "Muted||microphone")}>
                    <MicrophoneSlash size={14} aria-label={t("Stummgeschaltet", "Muted||microphone")} />
                  </span>
                ) : (
                  <span className="call-badge subtle" title={t("Mikrofon ist an", "Microphone is on")}>
                    <Microphone size={14} aria-label={t("Mikrofon ist an", "Microphone is on")} />
                  </span>
                )}
                {devices > 1 && !p.kind && (
                  <span className="call-badge" title={t(`Auf ${devices} Geräten im Anruf`, `In the call on ${devices} devices`)}>
                    <Devices size={14} aria-label={t(`Auf ${devices} Geräten im Anruf`, `In the call on ${devices} devices`)} />
                  </span>
                )}
                {connecting && remote && view.stalled.includes(remote.userId) ? (
                  <span className="call-badge call-stalled" title={stalledText(t, view.turn)}>
                    <WarningCircle size={14} aria-label={stalledText(t, view.turn)} />
                  </span>
                ) : connecting ? (
                  <span className="call-badge subtle call-connecting" title={t("verbindet …", "connecting …")}>
                    <CircleNotch size={14} aria-label={t("verbindet …", "connecting …")} />
                  </span>
                ) : (
                  <QualityMark quality={me ? view.ownQuality : (view.quality[p.id] ?? "unknown")} />
                )}
              </span>
              {!view.moderator && p.sent?.by === self && (
                <span className="call-roster-actions">
                  <button type="button" className="icon-button" title={t(`${p.name} entfernen`, `Remove ${p.name}`)} aria-label={t(`${p.name} entfernen`, `Remove ${p.name}`)} onClick={() => void takeBack(p.sent!.id)}>
                    <UserMinus size={16} />
                  </button>
                </span>
              )}
              {!me && view.moderator && (
                <span className="call-roster-actions">
                  {p.kind === "room" && p.media.mic && (
                    <button type="button" className="icon-button" title={t(`${p.name} stummschalten`, `Mute ${p.name}`)} aria-label={t(`${p.name} stummschalten`, `Mute ${p.name}`)} onClick={() => void run("mute-room", { user: p.id })}>
                      <MicrophoneSlash size={16} />
                    </button>
                  )}
                  {moderate && !p.kind && p.speaker && !p.media.mic && (
                    <button type="button" className="icon-button" title={t(`${p.name} bitten, das Mikrofon einzuschalten`, `Ask ${p.name} to switch on the microphone`)} aria-label={t(`${p.name} bitten, das Mikrofon einzuschalten`, `Ask ${p.name} to switch on the microphone`)} onClick={() => void run("ask", { user: p.id, what: "mic" })}>
                      <Microphone size={16} />
                    </button>
                  )}
                  {moderate && !p.kind && p.speaker && !p.media.cam && (
                    <button type="button" className="icon-button" title={t(`${p.name} bitten, die Kamera einzuschalten`, `Ask ${p.name} to switch on the camera`)} aria-label={t(`${p.name} bitten, die Kamera einzuschalten`, `Ask ${p.name} to switch on the camera`)} onClick={() => void run("ask", { user: p.id, what: "cam" })}>
                      <VideoCamera size={16} />
                    </button>
                  )}
                  {moderate && !p.guest && p.speaker && (co || !p.moderator) && (
                    <button type="button" className="icon-button" aria-pressed={co} title={co ? t(`Co-Moderation von ${p.name} beenden`, `End ${p.name}'s co-moderation`) : t(`${p.name} zur Co-Moderation machen`, `Make ${p.name} a co-moderator`)} aria-label={co ? t(`Co-Moderation von ${p.name} beenden`, `End ${p.name}'s co-moderation`) : t(`${p.name} zur Co-Moderation machen`, `Make ${p.name} a co-moderator`)} onClick={() => void run("co-moderator", { user: p.id, on: !co })}>
                      <Crown size={16} weight={co ? "fill" : "regular"} />
                    </button>
                  )}
                  {view.moderator && (
                    <button type="button" className="icon-button" title={t(`${p.name} entfernen`, `Remove ${p.name}`)} aria-label={t(`${p.name} entfernen`, `Remove ${p.name}`)} onClick={() => void remove(p)}>
                      <UserMinus size={16} />
                    </button>
                  )}
                </span>
              )}
              {(let_ || (view.moderator && call.breakout && !p.kind)) && (
                <span className="call-roster-more">
                  {let_ === "let" && (
                    <button type="button" className="button compact" onClick={() => void session.allow(p.id, true)}>
                      {call.webinar ? t("Auf die Bühne holen", "Bring on stage") : t("Sprechen lassen", "Let speak")}
                    </button>
                  )}
                  {let_ === "back" && (
                    <button type="button" className="button compact" onClick={() => void session.allow(p.id, false)}>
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
      {moderate && call.people.length > 1 && <p className="call-hint subtle">{t("Eine Bitte schaltet nichts ein – nur die Person selbst.", "A request switches nothing on – only the person themselves can.")}</p>}
      {error && (
        <p className="call-hint warn" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
