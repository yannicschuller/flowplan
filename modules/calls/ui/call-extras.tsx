"use client";
// The larger features of a call on the call screen (#954, modules/calls/ui/
// call-panel.tsx): recording with everyone's consent and its notice,
// messages to all breakout rooms, the tools of moderators (mute all, lower
// hands, remove, breakout rooms, webinar), and a webinar's Q&A. Without a
// media server, what needs one is shown greyed out with a hint for the
// administrators – or, where the instance has one but this call runs peer
// to peer because who started it has no plan with it (modules/calls/route.ts),
// with the plan hint (MediaPlanHint). No inline styles (modules/calls/ui/calls.css).
import { useState } from "react";
import { useInterval } from "@/modules/ui/ui/browser-effects";
import { ArrowUp, Check, Megaphone, Presentation, Question, Record, SquaresFour, Stop, Trash, X } from "@phosphor-icons/react";
import { BREAKOUT_MAX_ROOMS, QUESTION_MAX } from "@/modules/calls/media-rules";
import { mediaNoticeText } from "@/modules/calls/media-errors";
import { classifyError } from "@/modules/shared/error-kinds";
import { errorView, showError } from "@/modules/ui/ui/ui";
import { useT } from "@/modules/i18n/ui/i18n";
import { cn } from "@/modules/ui/cn";
import { ACTIONS, BOX, CHECK, DEVICE, DEVICE_SELECT, FIELD, hint, ROW, TOOL, TOOLS } from "./call-parts";
import type { CallSession, SessionView } from "./call-session";
import { closeCall } from "./call-store";

type T = ReturnType<typeof useT>;

// This call runs peer to peer although the instance has a media server:
// what needs it comes with a plan (modules/calls/route.ts), linked to the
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
    <section className={BOX} aria-label={t("Aufzeichnung", "Recording")}>
      <p>
        <Record size={16} weight="fill" className="flex-none text-danger" aria-hidden /> {t("Dieser Anruf wird aufgezeichnet. Beitreten kannst du, wenn du der Aufzeichnung zustimmst.", "This call is being recorded. You can join if you agree to the recording.")}
      </p>
      <div className={ACTIONS}>
        <button type="button" className="button compact primary" onClick={() => session.joinAgreeing()}>
          {t("Zustimmen und beitreten", "Agree and join")}
        </button>
        <button type="button" className="button compact" onClick={() => closeCall().catch(() => showError("unknown"))}>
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
  // The camera's effects and the stronger noise suppression (modules/calls/ui/call-session.ts).
  if (text === "effect:unavailable") return t("In diesem Browser lässt sich der Hintergrund nicht weichzeichnen oder ersetzen – die anderen sehen ihn so, wie er ist.", "The background can't be blurred or replaced in this browser – the others see it as it is.");
  if (text === "effect:simple") return t("Die Personenerkennung ließ sich nicht laden – der Hintergrund wird einfacher weichgezeichnet.", "Person detection could not be loaded – the background is blurred more simply.");
  if (text === "effect:picture") return t("Dieses Bild ließ sich nicht verwenden.", "This picture could not be used.");
  if (text === "noise:failed") return t("Die verstärkte Rauschunterdrückung ließ sich nicht starten – es bleibt die des Browsers.", "The enhanced noise suppression could not be started – the browser's own stays on.");
  return mediaNoticeText(t, text) ?? errorView(classifyError(text).kind).title;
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
      <section className={BOX} role="status" aria-label={t("Aufzeichnung", "Recording")}>
        <p>
          <Record size={16} aria-hidden />{" "}
          {r.transcript
            ? t(`${r.by ?? "Jemand"} möchte den Anruf aufzeichnen (${what}, mit Transkript). Aufgezeichnet wird erst, wenn alle zustimmen.`, `${r.by ?? "Someone"} would like to record the call (${what}, with a transcript). Recording starts only when everyone agrees.`)
            : t(`${r.by ?? "Jemand"} möchte den Anruf aufzeichnen (${what}). Aufgezeichnet wird erst, wenn alle zustimmen.`, `${r.by ?? "Someone"} would like to record the call (${what}). Recording starts only when everyone agrees.`)}
        </p>
        {agreed ? (
          <p className={hint("subtle")}>{t(`${r.agreed.length} von ${people} haben zugestimmt.`, `${r.agreed.length} of ${people} have agreed.`)}</p>
        ) : (
          <div className={ACTIONS}>
            <button type="button" className="button compact primary" onClick={() => session.consent(true).catch(() => showError("unknown"))}>
              <Check size={14} aria-hidden /> {t("Zustimmen", "Agree")}
            </button>
            <button type="button" className="button compact" onClick={() => session.consent(false).catch(() => showError("unknown"))}>
              <X size={14} aria-hidden /> {t("Ablehnen", "Decline")}
            </button>
          </div>
        )}
      </section>
    );
  }
  return (
    <section className={cn(BOX, "flex-row items-center justify-between border-danger-border bg-danger-soft")} role="status" aria-label={t("Aufzeichnung", "Recording")}>
      <p>
        <Record size={16} weight="fill" className="flex-none text-danger" aria-hidden /> {r.status === "stopping" ? t("Aufzeichnung wird beendet …", "Stopping the recording …") : t(`Wird aufgezeichnet (${what})`, `Recording (${what})`)}
      </p>
      {r.status === "recording" && (
        <button type="button" className="button compact" onClick={() => session.stopRecording().catch(() => showError("unknown"))}>
          <Stop size={14} aria-hidden /> {t("Aufzeichnung beenden", "Stop recording")}
        </button>
      )}
    </section>
  );
}

// Messages a moderator sent to all rooms.
export function Broadcasts({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  if (!view.broadcasts.length) return null;
  return (
    <ul className="m-0 flex list-none flex-col gap-1.5 p-0" aria-label={t("Nachrichten an alle", "Messages to everyone")}>
      {view.broadcasts.map((b) => (
        <li key={b.id} className="flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-sm">
          <Megaphone size={14} aria-hidden /> <strong>{b.name}:</strong> <span className="min-w-0 flex-1 wrap-anywhere">{b.text}</span>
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
  useInterval(() => setNow(Date.now()), b?.endsAt ? 1000 : null);
  if (!b) return null;
  const left = b.endsAt ? Math.max(0, Math.round((b.endsAt - now) / 1000)) : null;
  const clock = left === null ? "" : ` · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  // The rooms work on a whiteboard: a way there when it is not the call's own page.
  const board = b.board && view.call?.context !== `page:${b.board.pageId}` ? b.board : null;
  return (
    <p className={cn(hint(), "items-center")} role="status">
      <SquaresFour size={16} aria-hidden /> {view.room > 0 ? t(`Du bist in Raum ${view.room}${clock}`, `You are in room ${view.room}${clock}`) : t(`Breakout-Räume sind offen${clock}`, `Breakout rooms are open${clock}`)}
      {board && (
        <a className="ml-auto whitespace-nowrap" href={`/#page=${board.pageId}`}>
          {view.room > 0 ? t("Zum Rahmen deines Raums", "To your room's frame") : t("Zum Whiteboard der Räume", "To the rooms' whiteboard")}
        </a>
      )}
    </p>
  );
}

// Who is in which room: moderators move people (the "Personen" tab,
// modules/calls/ui/call-people.tsx).
export function RoomOf({ view, session, userId }: { view: SessionView; session: CallSession; userId: string }) {
  const t = useT();
  const b = view.call?.breakout;
  const person = view.call?.people.find((p) => p.id === userId);
  if (!b || !person) return null;
  return (
    <select aria-label={t(`Raum von ${person.name}`, `${person.name}'s room`)} value={person.room} onChange={(e) => session.moveTo(userId, Number(e.target.value)).catch(() => showError("unknown"))}>
      <option value={0}>{t("Hauptraum", "Main room")}</option>
      {Array.from({ length: b.rooms }, (_, i) => (
        <option key={i + 1} value={i + 1}>
          {t(`Raum ${i + 1}`, `Room ${i + 1}`)}
        </option>
      ))}
    </select>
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
    <section className={TOOLS} aria-label={t("Weitere Werkzeuge", "More tools")}>
      <fieldset className={TOOL} disabled={!features.recording || !view.moderator || !!call.recording} title={features.recording && !view.moderator ? onlyModerators : undefined}>
        <legend>
          <Record size={14} aria-hidden /> {t("Aufzeichnen", "Record||action")}
        </legend>
        {!features.recording ? (
          <p className={hint("subtle")}>{admin && !plan ? t("Aufzeichnungen brauchen einen Medienserver mit LiveKit Egress – siehe die Seite „Medienserver“ der Dokumentation.", "Recordings need a media server with LiveKit Egress – see the “Media server” page of the documentation.") : serverHint}</p>
        ) : !view.moderator ? (
          <p className={hint("subtle")}>{onlyModerators}</p>
        ) : (
          <>
            <label className={DEVICE}>
              <span>{t("Was", "What")}</span>
              <select className={DEVICE_SELECT} value={kind} onChange={(e) => setKind(e.target.value === "audio" ? "audio" : "av")}>
                <option value="av">{t("Bild und Ton (MP4)", "Video and audio (MP4)")}</option>
                <option value="audio">{t("Nur Ton", "Audio only")}</option>
              </select>
            </label>
            <label className={CHECK}>
              <input type="checkbox" checked={transcript} onChange={(e) => setTranscript(e.target.checked)} /> {t("Mit Transkript und Zusammenfassung", "With transcript and summary")}
            </label>
            <button type="button" className="button compact" onClick={() => session.record(kind, transcript).catch(() => showError("unknown"))}>
              {t("Alle um Zustimmung bitten", "Ask everyone to agree")}
            </button>
            <p className={hint("subtle")}>{t("Aufgezeichnet wird erst, wenn alle im Anruf zustimmen – auch Gäste. Die Aufnahme wird eine Datei der Seite oder Unterhaltung des Anrufs.", "Recording starts only when everyone in the call agrees – guests too. The recording becomes a file of the call's page or conversation.")}</p>
          </>
        )}
      </fieldset>
      {view.moderator && (
        <>
          <fieldset className={TOOL}>
            <legend>
              <SquaresFour size={14} aria-hidden /> {t("Breakout-Räume", "Breakout rooms")}
            </legend>
            {call.breakout ? (
              <>
                <form
                  className={ROW}
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (say.trim()) session.broadcast(say.trim()).then(() => setSay((draft) => draft === say ? "" : draft)).catch(() => showError("unknown"));
                  }}
                >
                  <input type="text" className={FIELD} value={say} maxLength={500} placeholder={t("Nachricht an alle Räume", "Message to all rooms")} aria-label={t("Nachricht an alle Räume", "Message to all rooms")} onChange={(e) => setSay(e.target.value)} />
                  <button type="submit" className="button compact" disabled={!say.trim()}>
                    <Megaphone size={14} aria-hidden /> {t("Senden", "Send")}
                  </button>
                </form>
                <button type="button" className="button compact" onClick={() => session.closeBreakouts().catch(() => showError("unknown"))}>
                  {t("Alle zurückholen", "Bring everyone back")}
                </button>
              </>
            ) : (
              <>
                <div className={ROW}>
                  <label className={DEVICE}>
                    <span>{t("Räume", "Rooms")}</span>
                    <input type="number" className={FIELD} min={1} max={BREAKOUT_MAX_ROOMS} value={rooms} onChange={(e) => setRooms(Math.max(1, Math.min(BREAKOUT_MAX_ROOMS, Number(e.target.value) || 1)))} />
                  </label>
                  <label className={DEVICE}>
                    <span>{t("Minuten (0: ohne Uhr)", "Minutes (0: no timer)")}</span>
                    <input type="number" className={FIELD} min={0} max={240} value={minutes} onChange={(e) => setMinutes(Math.max(0, Math.min(240, Number(e.target.value) || 0)))} />
                  </label>
                </div>
                <input type="text" className={FIELD} value={message} maxLength={500} placeholder={t("Aufgabe für die Räume (optional)", "Task for the rooms (optional)")} aria-label={t("Aufgabe für die Räume (optional)", "Task for the rooms (optional)")} onChange={(e) => setMessage(e.target.value)} />
                {boards.context ? (
                  <label className={CHECK}>
                    <input type="checkbox" checked={onBoard} onChange={(e) => setOnBoard(e.target.checked)} /> {t("Jeder Raum bekommt einen Rahmen auf diesem Whiteboard", "Each room gets a frame on this whiteboard")}
                  </label>
                ) : (
                  boards.create && (
                    <label className={CHECK}>
                      <input type="checkbox" checked={newBoard} onChange={(e) => setNewBoard(e.target.checked)} /> {t("Whiteboard für die Räume erstellen", "Create a whiteboard for the rooms")}
                    </label>
                  )
                )}
                {boardChoice && <p className={hint("subtle")}>{t("Alle springen zum Rahmen ihres Raums; zeichnen kann, wer das Whiteboard bearbeiten darf. Die Rahmen bleiben, wenn alle zurückkommen.", "Everyone jumps to their room's frame; whoever may edit the whiteboard can draw. The frames stay when everyone comes back.")}</p>}
                <button type="button" className="button compact" disabled={others.length < 1} onClick={() => session.openBreakouts({ rooms, mode: "auto", minutes: minutes || null, message: message.trim() || undefined, ...(!!boardChoice && { board: boardChoice }) }).catch(() => showError("unknown"))}>
                  {t("Gleichmäßig aufteilen", "Split evenly")}
                </button>
                <p className={hint("subtle")}>{t("Wer moderiert, bleibt im Hauptraum und kann danach jede Person in einen anderen Raum schieben.", "Moderators stay in the main room and can then move anyone into another room.")}</p>
              </>
            )}
          </fieldset>
          <fieldset className={TOOL} disabled={!features.webinar && !call.webinar}>
            <legend>
              <Presentation size={14} aria-hidden /> {t("Webinar", "Webinar")}
            </legend>
            <label className={CHECK}>
              <input type="checkbox" checked={call.webinar} onChange={(e) => session.setWebinar(e.target.checked).catch(() => showError("unknown"))} /> {t("Nur wer auf der Bühne ist, sendet Bild und Ton", "Only people on stage send video and audio")}
            </label>
            {!features.webinar && <p className={hint("subtle")}>{serverHint}</p>}
          </fieldset>
        </>
      )}
      {!features.mediaServer && (
        <p className={hint("subtle")}>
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
    <section className="flex flex-col gap-1.5" aria-label={t("Fragen", "Questions")}>
      <h3 className="m-0 flex items-center gap-1.5 text-sm">
        <Question size={16} aria-hidden /> {t("Fragen", "Questions")}
      </h3>
      {questions.length === 0 && <p className={hint("subtle")}>{t("Noch keine Fragen.", "No questions yet.")}</p>}
      <ol className="m-0 flex list-none flex-col gap-1 p-0">
        {questions.map((q) => {
          const voted = view.votes.includes(q.id);
          return (
            <li key={q.id} className={cn("flex items-start gap-1.5 text-sm", q.answered && "text-muted-foreground")}>
              <button type="button" className={cn("inline-flex flex-none cursor-pointer items-center gap-0.5 rounded-control border border-border [background:var(--surface)] px-1.5 py-0.5 font-call-xs text-foreground hover:[background:var(--hover)]", voted && "border-ok text-ok")} aria-pressed={voted} title={t("Diese Frage unterstützen", "Upvote this question")} aria-label={t(`Unterstützen (${q.votes})`, `Upvote (${q.votes})`)} onClick={() => session.vote(q.id, !voted).catch(() => showError("unknown"))}>
                <ArrowUp size={14} aria-hidden /> {q.votes}
              </button>
              <span className="flex min-w-0 flex-1 flex-col wrap-anywhere">
                <span>{q.text}</span>
                <small className="text-xs text-muted-foreground">{q.by}</small>
              </span>
              {view.moderator && (
                <button type="button" className="icon-button" title={q.answered ? t("Wieder offen", "Open again") : t("Beantwortet", "Answered")} aria-label={q.answered ? t("Wieder offen", "Open again") : t("Beantwortet", "Answered")} aria-pressed={q.answered} onClick={() => session.answer(q.id, !q.answered).catch(() => showError("unknown"))}>
                  <Check size={14} />
                </button>
              )}
              {(view.moderator || q.byId === view.self.id) && (
                <button type="button" className="icon-button" title={t("Löschen", "Delete")} aria-label={t("Löschen", "Delete")} onClick={() => session.removeQuestion(q.id).catch(() => showError("unknown"))}>
                  <Trash size={14} />
                </button>
              )}
            </li>
          );
        })}
      </ol>
      <form
        className={ROW}
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) session.ask(text.trim()).then(() => setText((draft) => draft === text ? "" : draft)).catch(() => showError("unknown"));
        }}
      >
        <input type="text" className={FIELD} value={text} maxLength={QUESTION_MAX} placeholder={t("Deine Frage", "Your question")} aria-label={t("Deine Frage", "Your question")} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="button compact" disabled={!text.trim()}>
          {t("Fragen", "Ask")}
        </button>
      </form>
    </section>
  );
}
