"use client";
// The larger features of a call on the call screen (#954, components/calls/
// call-panel.tsx): recording with everyone's consent and its notice,
// messages to all breakout rooms, the tools of moderators (mute all, lower
// hands, remove, breakout rooms, webinar), and a webinar's Q&A. Without a
// media server, what needs one is shown greyed out with a hint for the
// administrators – or, where the instance has one but this call runs peer
// to peer because who started it has no plan with it (lib/calls/route.ts),
// with the plan hint (MediaPlanHint). No inline styles (app/calls.css).
import { useEffect, useMemo, useState } from "react";
import { ArrowUp, Check, Megaphone, Presentation, Question, Record, SquaresFour, Stop, Trash, X } from "@phosphor-icons/react";
import { BREAKOUT_MAX_ROOMS, QUESTION_MAX } from "@/lib/calls/media-rules";
import { mediaNoticeText } from "@/lib/calls/media-errors";
import { announce } from "@/lib/announce";
import { useAnnounced } from "../focus-after";
import { useT } from "../i18n";
import { NumberInput } from "../number-field";
import { Select } from "../select";
import type { CallSession, Notice, SessionView } from "./call-session";
import { closeCall } from "./call-store";

type T = ReturnType<typeof useT>;

// This call runs peer to peer although the instance has a media server:
// what needs it comes with a plan (lib/calls/route.ts), linked to the
// instance's plans page when it has one.
export function MediaPlanHint({ url }: { url: string | null }) {
  const t = useT();
  return (
    <>
      {t("Im Abo mit Medienserver – wer den Anruf startet, braucht es.", "With a plan that includes the media server – the person who starts the call needs it.")}
      {url && (
        <>
          {" "}
          <a href={url} target="_blank" rel="noopener noreferrer">
            {t("Abos ansehen", "See plans")}
          </a>
        </>
      )}
    </>
  );
}

// Before joining a call that is being recorded (or asked to be): agree, or
// stay out – members and a meeting's guests alike (#953).
export function ConsentGate({ session }: { session: CallSession }) {
  const t = useT();
  return (
    <section className="call-consent" aria-label={t("Aufzeichnung", "Recording")}>
      <p>
        <Record size={16} weight="fill" className="call-rec-dot" aria-hidden /> {t("Dieser Anruf wird aufgezeichnet. Beitreten kannst du, wenn du der Aufzeichnung zustimmst.", "This call is being recorded. You can join if you agree to the recording.")}
      </p>
      <div className="call-consent-actions">
        <button type="button" className="button compact primary" onClick={() => session.joinAgreeing()}>
          {t("Zustimmen und beitreten", "Agree and join")}
        </button>
        <button type="button" className="button compact" onClick={() => void closeCall()}>
          {t("Nicht beitreten", "Do not join")}
        </button>
      </div>
    </section>
  );
}

// What a notice code of the session says.
export function noticeText(t: T, text: string) {
  if (text === "recording:declined") return t("Die Aufzeichnung wurde abgelehnt.", "The recording was declined.");
  if (text === "recording:expired") return t("Nicht alle haben rechtzeitig zugestimmt – es wird nicht aufgezeichnet.", "Not everyone agreed in time – nothing is recorded.");
  if (text === "recording:failed") return t("Die Aufzeichnung ließ sich nicht starten.", "The recording could not be started.");
  if (text.startsWith("mute:")) return t(`${text.slice(5)} hat alle stummgeschaltet.`, `${text.slice(5)} muted everyone.`);
  // The camera's effects and the stronger noise suppression (components/calls/call-session.ts).
  if (text === "effect:unavailable") return t("In diesem Browser lässt sich der Hintergrund nicht weichzeichnen oder ersetzen – die anderen sehen ihn so, wie er ist.", "The background can't be blurred or replaced in this browser – the others see it as it is.");
  if (text === "effect:simple") return t("Die Personenerkennung ließ sich nicht laden – der Hintergrund wird einfacher weichgezeichnet.", "Person detection could not be loaded – the background is blurred more simply.");
  if (text === "effect:picture") return t("Dieses Bild ließ sich nicht verwenden.", "This picture could not be used.");
  if (text === "noise:failed") return t("Die verstärkte Rauschunterdrückung ließ sich nicht starten – es bleibt die des Browsers.", "The enhanced noise suppression could not be started – the browser's own stays on.");
  // A microphone or camera that went away while it ran.
  if (text === "device:mic-default") return t("Dein Mikrofon ist nicht mehr da. Es geht mit dem Standardmikrofon weiter.", "Your microphone is gone. The default microphone has taken over.");
  if (text === "device:mic-gone") return t("Dein Mikrofon ist nicht mehr da. Du bist jetzt stumm.", "Your microphone is gone. You are muted now.");
  if (text === "device:cam-gone") return t("Deine Kamera ist nicht mehr da. Sie ist jetzt aus.", "Your camera is gone. It is off now.");
  return mediaNoticeText(t, text) ?? text;
}

// A notice is said once, where it shows first: the settings over the call
// show it as well, and the panel is drawn anew after the small bar.
const noticed = new WeakSet<Notice>();
export function useNoticeRole(notice: Notice | null) {
  const role = useMemo(() => (notice && !noticed.has(notice) ? "alert" : undefined), [notice]);
  useEffect(() => void (notice && noticed.add(notice)), [notice]);
  return role;
}

// The recording's notice, for everyone while it is asked for or runs.
export function RecordingNotice({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const r = view.call?.recording;
  if (!r) return null;
  const what = r.kind === "audio" ? t("nur Ton", "audio only") : t("Bild und Ton", "video and audio");
  if (r.status === "consent") {
    const agreed = r.agreed.includes(view.self.id);
    const people = view.call?.people.filter((p) => p.kind !== "display").length ?? 0;
    return (
      <section className="call-recording asking" role="status" aria-label={t("Aufzeichnung", "Recording")}>
        <p>
          <Record size={16} aria-hidden />{" "}
          {r.transcript
            ? t(`${r.by ?? "Jemand"} möchte den Anruf aufzeichnen (${what}, mit Transkript). Aufgezeichnet wird erst, wenn alle zustimmen.`, `${r.by ?? "Someone"} would like to record the call (${what}, with a transcript). Recording starts only when everyone agrees.`)
            : t(`${r.by ?? "Jemand"} möchte den Anruf aufzeichnen (${what}). Aufgezeichnet wird erst, wenn alle zustimmen.`, `${r.by ?? "Someone"} would like to record the call (${what}). Recording starts only when everyone agrees.`)}
        </p>
        {agreed ? (
          <p className="call-hint subtle">{t(`${r.agreed.length} von ${people} haben zugestimmt.`, `${r.agreed.length} of ${people} have agreed.`)}</p>
        ) : (
          <div className="call-consent-actions">
            <button type="button" className="button compact primary" onClick={() => void session.consent(true)}>
              <Check size={14} aria-hidden /> {t("Zustimmen", "Agree")}
            </button>
            <button type="button" className="button compact" onClick={() => void session.consent(false)}>
              <X size={14} aria-hidden /> {t("Ablehnen", "Decline")}
            </button>
          </div>
        )}
      </section>
    );
  }
  return (
    <section className="call-recording live" role="status" aria-label={t("Aufzeichnung", "Recording")}>
      <p>
        <Record size={16} weight="fill" className="call-rec-dot" aria-hidden /> {r.status === "stopping" ? t("Aufzeichnung wird beendet …", "Stopping the recording …") : t(`Wird aufgezeichnet (${what})`, `Recording (${what})`)}
      </p>
      {r.status === "recording" && (
        <button type="button" className="button compact" onClick={() => void session.stopRecording()}>
          <Stop size={14} aria-hidden /> {t("Aufzeichnung beenden", "Stop recording")}
        </button>
      )}
    </section>
  );
}

// Messages a moderator sent to all rooms. Said once each, also when the
// panel is drawn anew (from the small bar).
const said = new Set<string>();
export function Broadcasts({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  useEffect(() => {
    for (const b of view.broadcasts) {
      if (said.has(b.id)) continue;
      said.add(b.id);
      announce(`${b.name}: ${b.text}`);
    }
  }, [view.broadcasts]);
  if (!view.broadcasts.length) return null;
  return (
    <ul className="call-broadcasts" aria-label={t("Nachrichten an alle", "Messages to everyone")}>
      {view.broadcasts.map((b) => (
        <li key={b.id}>
          <Megaphone size={14} aria-hidden /> <strong>{b.name}:</strong> <span>{b.text}</span>
          <button type="button" className="icon-button" aria-label={t("Ausblenden", "Dismiss")} title={t("Ausblenden", "Dismiss")} onClick={() => session.dismissBroadcast(b.id)}>
            <X size={14} />
          </button>
        </li>
      ))}
    </ul>
  );
}

// The breakout rooms' clock, and where this person is.
export function BreakoutBar({ view }: { view: SessionView }) {
  const t = useT();
  const b = view.call?.breakout;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!b?.endsAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [b?.endsAt]);
  const left = b?.endsAt ? Math.max(0, Math.round((b.endsAt - now) / 1000)) : null;
  // Said once, without the clock beside it.
  const place = !b ? "" : view.room > 0 ? t(`Du bist in Raum ${view.room}`, `You are in room ${view.room}`) : t("Breakout-Räume sind offen", "Breakout rooms are open");
  useAnnounced(place);
  useAnnounced(left !== null && left <= 60 && left > 0 ? t("Noch eine Minute in den Breakout-Räumen.", "One minute left in the breakout rooms.") : "");
  if (!b) return null;
  const clock = left === null ? "" : ` · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  // The rooms work on a whiteboard: a way there when it is not the call's own page.
  const board = b.board && view.call?.context !== `page:${b.board.pageId}` ? b.board : null;
  return (
    <p className="call-hint call-breakout-bar">
      <SquaresFour size={16} aria-hidden /> {place}
      {clock}
      {board && (
        <a className="call-breakout-board" href={`/#page=${board.pageId}`}>
          {view.room > 0 ? t("Zum Rahmen deines Raums", "To your room's frame") : t("Zum Whiteboard der Räume", "To the rooms' whiteboard")}
        </a>
      )}
    </p>
  );
}

// Who is in which room: moderators move people (the "Personen" tab,
// components/calls/call-people.tsx).
export function RoomOf({ view, session, userId }: { view: SessionView; session: CallSession; userId: string }) {
  const t = useT();
  const b = view.call?.breakout;
  const person = view.call?.people.find((p) => p.id === userId);
  if (!b || !person) return null;
  return (
    <Select aria-label={t(`Raum von ${person.name}`, `${person.name}'s room`)} value={person.room} onChange={(e) => void session.moveTo(userId, Number(e.target.value))}>
      <option value={0}>{t("Hauptraum", "Main room")}</option>
      {Array.from({ length: b.rooms }, (_, i) => (
        <option key={i + 1} value={i + 1}>
          {t(`Raum ${i + 1}`, `Room ${i + 1}`)}
        </option>
      ))}
    </Select>
  );
}

// The call's tools in the "Werkzeuge" tab: recording (greyed out for the
// others, with the reason), breakout rooms, webinar (moderators). Muting
// everyone, lowering hands and removing someone are in the "Personen" tab.
export function CallTools({ view, session, admin }: { view: SessionView; session: CallSession; admin: boolean }) {
  const t = useT();
  const call = view.call;
  const [kind, setKind] = useState<"av" | "audio">("av");
  const [transcript, setTranscript] = useState(true);
  const [rooms, setRooms] = useState(2);
  const [minutes, setMinutes] = useState(10);
  const [message, setMessage] = useState("");
  const [say, setSay] = useState("");
  // A frame per room on the call's whiteboard (on by default there), or a new whiteboard.
  const [onBoard, setOnBoard] = useState(true);
  const [newBoard, setNewBoard] = useState(false);
  if (!call) return null;
  const boards = call.boards ?? { context: false, create: false };
  const boardChoice: "context" | "new" | undefined = boards.context ? (onBoard ? "context" : undefined) : boards.create && newBoard ? "new" : undefined;
  const features = call.features;
  // Peer to peer by the starter's plan: the plan hint instead of the administrators' one.
  const plan = features.plan;
  const serverHint = plan ? (
    <MediaPlanHint url={plan.url} />
  ) : admin
    ? t("Dafür braucht die Instanz einen Medienserver (LiveKit) – siehe die Seite „Medienserver“ der Dokumentation.", "This needs a media server (LiveKit) for the instance – see the “Media server” page of the documentation.")
    : t("Dafür braucht die Instanz einen Medienserver – die Administration kann ihn einrichten.", "This needs a media server for the instance – the administrators can set one up.");
  const others = call.people.filter((p) => p.id !== view.self.id);
  const onlyModerators = t("Aufzeichnen kann, wer diesen Anruf moderiert.", "Only the call's moderators can record.");
  return (
    <section className="call-tools" aria-label={t("Weitere Werkzeuge", "More tools")}>
      <fieldset className="call-tool" disabled={!features.recording || !view.moderator || !!call.recording} title={features.recording && !view.moderator ? onlyModerators : undefined}>
        <legend>
          <Record size={14} aria-hidden /> {t("Aufzeichnen", "Record||action")}
        </legend>
        {!features.recording ? (
          <p className="call-hint subtle">{admin && !plan ? t("Aufzeichnungen brauchen einen Medienserver mit LiveKit Egress – siehe die Seite „Medienserver“ der Dokumentation.", "Recordings need a media server with LiveKit Egress – see the “Media server” page of the documentation.") : serverHint}</p>
        ) : !view.moderator ? (
          <p className="call-hint subtle">{onlyModerators}</p>
        ) : (
          <>
            <label className="call-device">
              <span>{t("Was", "What")}</span>
              <Select value={kind} onChange={(e) => setKind(e.target.value as "av" | "audio")}>
                <option value="av">{t("Bild und Ton (MP4)", "Video and audio (MP4)")}</option>
                <option value="audio">{t("Nur Ton", "Audio only")}</option>
              </Select>
            </label>
            <label className="call-check">
              <input type="checkbox" checked={transcript} onChange={(e) => setTranscript(e.target.checked)} /> {t("Mit Transkript und Zusammenfassung", "With transcript and summary")}
            </label>
            <button type="button" className="button compact" onClick={() => void session.record(kind, transcript)}>
              {t("Alle um Zustimmung bitten", "Ask everyone to agree")}
            </button>
            <p className="call-hint subtle">{t("Aufgezeichnet wird erst, wenn alle im Anruf zustimmen – auch Gäste. Die Aufnahme wird eine Datei der Seite oder Unterhaltung des Anrufs.", "Recording starts only when everyone in the call agrees – guests too. The recording becomes a file of the call's page or conversation.")}</p>
          </>
        )}
      </fieldset>
      {view.moderator && (
        <>
          <fieldset className="call-tool">
            <legend>
              <SquaresFour size={14} aria-hidden /> {t("Breakout-Räume", "Breakout rooms")}
            </legend>
            {call.breakout ? (
              <>
                <form
                  className="call-tool-row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (say.trim()) void session.broadcast(say.trim()).then(() => setSay(""));
                  }}
                >
                  <input type="text" value={say} maxLength={500} placeholder={t("Nachricht an alle Räume", "Message to all rooms")} aria-label={t("Nachricht an alle Räume", "Message to all rooms")} onChange={(e) => setSay(e.target.value)} />
                  <button type="submit" className="button compact" disabled={!say.trim()}>
                    <Megaphone size={14} aria-hidden /> {t("Senden", "Send")}
                  </button>
                </form>
                <button type="button" className="button compact" onClick={() => void session.closeBreakouts()}>
                  {t("Alle zurückholen", "Bring everyone back")}
                </button>
              </>
            ) : (
              <>
                <div className="call-tool-row">
                  <label className="call-device">
                    <span>{t("Räume", "Rooms")}</span>
                    <NumberInput min={1} max={BREAKOUT_MAX_ROOMS} value={rooms} onValue={setRooms} />
                  </label>
                  <label className="call-device">
                    <span>{t("Minuten (0: ohne Uhr)", "Minutes (0: no timer)")}</span>
                    <NumberInput min={0} max={240} fallback={0} value={minutes} onValue={setMinutes} />
                  </label>
                </div>
                <input type="text" value={message} maxLength={500} placeholder={t("Aufgabe für die Räume (optional)", "Task for the rooms (optional)")} aria-label={t("Aufgabe für die Räume (optional)", "Task for the rooms (optional)")} onChange={(e) => setMessage(e.target.value)} />
                {boards.context ? (
                  <label className="call-check">
                    <input type="checkbox" checked={onBoard} onChange={(e) => setOnBoard(e.target.checked)} /> {t("Jeder Raum bekommt einen Rahmen auf diesem Whiteboard", "Each room gets a frame on this whiteboard")}
                  </label>
                ) : (
                  boards.create && (
                    <label className="call-check">
                      <input type="checkbox" checked={newBoard} onChange={(e) => setNewBoard(e.target.checked)} /> {t("Whiteboard für die Räume erstellen", "Create a whiteboard for the rooms")}
                    </label>
                  )
                )}
                {boardChoice && <p className="call-hint subtle">{t("Alle springen zum Rahmen ihres Raums; zeichnen kann, wer das Whiteboard bearbeiten darf. Die Rahmen bleiben, wenn alle zurückkommen.", "Everyone jumps to their room's frame; whoever may edit the whiteboard can draw. The frames stay when everyone comes back.")}</p>}
                <button type="button" className="button compact" disabled={others.length < 1} onClick={() => void session.openBreakouts({ rooms, mode: "auto", minutes: minutes || null, message: message.trim() || undefined, ...(boardChoice ? { board: boardChoice } : {}) })}>
                  {t("Gleichmäßig aufteilen", "Split evenly")}
                </button>
                <p className="call-hint subtle">{t("Wer moderiert, bleibt im Hauptraum und kann danach jede Person in einen anderen Raum schieben.", "Moderators stay in the main room and can then move anyone into another room.")}</p>
              </>
            )}
          </fieldset>
          <fieldset className="call-tool" disabled={!features.webinar && !call.webinar}>
            <legend>
              <Presentation size={14} aria-hidden /> {t("Webinar", "Webinar")}
            </legend>
            <label className="call-check">
              <input type="checkbox" checked={call.webinar} onChange={(e) => void session.setWebinar(e.target.checked)} /> {t("Nur wer auf der Bühne ist, sendet Bild und Ton", "Only people on stage send video and audio")}
            </label>
            {!features.webinar && <p className="call-hint subtle">{serverHint}</p>}
          </fieldset>
        </>
      )}
      {!features.mediaServer && (
        <p className="call-hint subtle">
          {plan
            ? t(`Dieser Anruf läuft ohne Medienserver: bis zu ${features.maxPeople} Personen, ohne Aufzeichnung und Webinar.`, `This call runs without the media server: up to ${features.maxPeople} people, no recording or webinar.`)
            : t(`Ohne Medienserver haben Anrufe bis zu ${features.maxPeople} Personen.`, `Without a media server, calls take up to ${features.maxPeople} people.`)}{" "}
          {serverHint}
        </p>
      )}
    </section>
  );
}

// A webinar's questions: everyone asks and votes, moderators answer.
export function QuestionList({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const [text, setText] = useState("");
  if (!view.call?.webinar) return null;
  const questions = view.call.questions;
  return (
    <section className="call-questions" aria-label={t("Fragen", "Questions")}>
      <h3>
        <Question size={16} aria-hidden /> {t("Fragen", "Questions")}
      </h3>
      {questions.length === 0 && <p className="call-hint subtle">{t("Noch keine Fragen.", "No questions yet.")}</p>}
      <ol>
        {questions.map((q) => {
          const voted = view.votes.includes(q.id);
          return (
            <li key={q.id} className={q.answered ? "answered" : undefined}>
              <button type="button" className={`call-vote${voted ? " on" : ""}`} aria-pressed={voted} title={t("Diese Frage unterstützen", "Upvote this question")} aria-label={t(`Unterstützen (${q.votes}): ${q.text}`, `Upvote (${q.votes}): ${q.text}`)} onClick={() => void session.vote(q.id, !voted)}>
                <ArrowUp size={14} aria-hidden /> {q.votes}
              </button>
              <span className="call-question-text">
                <span>{q.text}</span>
                <small>{q.by}</small>
              </span>
              {view.moderator && (
                <button type="button" className="icon-button" title={q.answered ? t("Wieder offen", "Open again") : t("Beantwortet", "Answered")} aria-label={`${q.answered ? t("Wieder offen", "Open again") : t("Beantwortet", "Answered")}: ${q.text}`} onClick={() => void session.answer(q.id, !q.answered)}>
                  <Check size={14} />
                </button>
              )}
              {(view.moderator || q.byId === view.self.id) && (
                <button type="button" className="icon-button" title={t("Löschen", "Delete")} aria-label={`${t("Löschen", "Delete")}: ${q.text}`} onClick={() => void session.removeQuestion(q.id)}>
                  <Trash size={14} />
                </button>
              )}
            </li>
          );
        })}
      </ol>
      <form
        className="call-tool-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) void session.ask(text.trim()).then(() => setText(""));
        }}
      >
        <input type="text" value={text} maxLength={QUESTION_MAX} placeholder={t("Deine Frage", "Your question")} aria-label={t("Deine Frage", "Your question")} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="button compact" disabled={!text.trim()}>
          {t("Fragen", "Ask")}
        </button>
      </form>
    </section>
  );
}
