"use client";
// The meetings screen (#953): #meetings lists the next four weeks' meetings
// and the running polls, #meeting/<id> shows one – its time, agenda and who
// is invited with their answers; "Beitreten" joins its call (the call
// context "meeting", components/calls/call-store.ts); its agenda and
// minutes page (a series' occurrence gets its own when opened); action
// items into a database; the poll; and for moderators the guest link
// (switch "guestlinks") with the waiting room, editing and cancelling.
import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { CalendarCheck, Copy, FileText, PhoneCall, Plus, UserCirclePlus } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { api, reportError } from "../ui";
import { showToast } from "../toast";
import { confirmDanger } from "../confirm-dialog";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import { joinCall } from "../calls/call-store";
import { formatDay, formatTime, formatWhen, meetingHash, type MeetingDetail, type MeetingListItem, type MeetingResponse } from "./meeting-format";
import type { MeetingDialogContext } from "./meeting-dialog";
import "@/app/scheduling.css";

const MeetingDialog = dynamic(() => import("./meeting-dialog").then((m) => ({ default: m.MeetingDialog })), { ssr: false });

export type MeetingScreenProps = {
  ctx: MeetingDialogContext;
  selected: string | null;
  databases: readonly { id: string; title: string }[];
  navigate: (hash: string) => void;
  openPage: (pageId: string) => void;
};

const WEEKS = 4;

export default function MeetingScreen({ ctx, selected, databases, navigate, openPage }: MeetingScreenProps) {
  const t = useT();
  const [items, setItems] = useState<MeetingListItem[] | null>(null);
  const [creating, setCreating] = useState(false);
  const load = useCallback(async () => {
    try {
      const from = Date.now() - 86_400_000;
      const q = new URLSearchParams({ workspace: ctx.workspaceId, from: String(from), to: String(from + WEEKS * 7 * 86_400_000) });
      setItems((await api<{ meetings: MeetingListItem[] }>(`/api/scheduling/meetings?${q}`)).meetings);
    } catch (e) {
      reportError(e);
      setItems([]);
    }
  }, [ctx.workspaceId]);
  useEffect(() => {
    void load();
  }, [load]);
  const polls = (items ?? []).filter((i) => i.status === "poll");
  const upcoming = (items ?? []).filter((i) => i.status === "scheduled" && i.end > Date.now());
  let lastDay = "";
  return (
    <div className="meetings-screen">
      <nav className="meetings-list" aria-label={t("Meetings", "Meetings")}>
        <div className="meeting-head">
          <h2>{t("Meetings", "Meetings")}</h2>
          <button type="button" className="button compact primary" onClick={() => setCreating(true)}>
            <Plus size={14} /> {t("Planen", "Plan")}
          </button>
        </div>
        {items === null && <p className="muted">{t("Lädt …", "Loading …")}</p>}
        {items && !upcoming.length && !polls.length && <p className="muted">{t(`Keine Meetings in den nächsten ${WEEKS} Wochen.`, `No meetings in the next ${WEEKS} weeks.`)}</p>}
        {polls.length > 0 && <p className="meetings-day">{t("Terminabstimmungen", "Polls")}</p>}
        {polls.map((i) => (
          <button type="button" key={`poll-${i.id}`} className={`meetings-item${selected === i.id ? " selected" : ""}`} onClick={() => navigate(meetingHash(i.id))}>
            <span>{i.title}</span>
            <small>{t("Abstimmung läuft", "Poll running")}</small>
          </button>
        ))}
        {upcoming.map((i) => {
          const day = formatDay(i.start, LOCALE_TAG);
          const head = day !== lastDay;
          lastDay = day;
          return (
            <div key={`${i.id}-${i.start}`}>
              {head && <p className="meetings-day">{day}</p>}
              <button type="button" className={`meetings-item${selected === i.id ? " selected" : ""}`} onClick={() => navigate(meetingHash(i.id))}>
                <span>{i.title}</span>
                <small>
                  {formatTime(i.start, LOCALE_TAG)} – {formatTime(i.end, LOCALE_TAG)}
                  {i.series ? ` · ${t("Serie", "Series")}` : ""}
                  {i.response === "needs" ? ` · ${t("Antwort offen", "Not answered")}` : ""}
                </small>
              </button>
            </div>
          );
        })}
      </nav>
      <main className="meeting-detail">
        {selected ? (
          <MeetingDetailView key={selected} id={selected} ctx={ctx} databases={databases} onChanged={() => void load()} navigate={navigate} openPage={openPage} />
        ) : (
          <div className="loading-content">
            <CalendarCheck size={32} aria-hidden />
            <p>{t("Wähle ein Meeting oder plane ein neues.", "Choose a meeting or plan a new one.")}</p>
          </div>
        )}
      </main>
      {creating && (
        <MeetingDialog
          ctx={ctx}
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            setCreating(false);
            void load();
            navigate(meetingHash(id));
          }}
        />
      )}
    </div>
  );
}

function responseLabel(t: ReturnType<typeof useT>, r: MeetingResponse) {
  return { needs: t("Offen", "Pending"), accepted: t("Zugesagt", "Accepted"), declined: t("Abgesagt", "Declined"), tentative: t("Vielleicht", "Maybe") }[r];
}

function MeetingDetailView({
  id,
  ctx,
  databases,
  onChanged,
  navigate,
  openPage,
}: {
  id: string;
  ctx: MeetingDialogContext;
  databases: readonly { id: string; title: string }[];
  onChanged: () => void;
  navigate: (hash: string) => void;
  openPage: (pageId: string) => void;
}) {
  const t = useT();
  const hidden = useHiddenModules();
  const [m, setM] = useState<MeetingDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [database, setDatabase] = useState(databases[0]?.id ?? "");
  const [share, setShare] = useState("");
  const load = useCallback(async () => {
    try {
      setM(await api<MeetingDetail>(`/api/scheduling/meeting?id=${encodeURIComponent(id)}`));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);
  // The waiting room and the call change while one looks: asked again.
  useEffect(() => {
    if (!m) return;
    const timer = window.setInterval(() => void load(), m.me.moderator && m.guest ? 5000 : 30_000);
    return () => window.clearInterval(timer);
  }, [m, load]);
  const command = async (body: Record<string, unknown>, done?: string) => {
    try {
      const result = await api<Record<string, unknown>>("/api/command", body);
      if (done) showToast({ text: done });
      await load();
      onChanged();
      return result;
    } catch (e) {
      reportError(e);
      return null;
    }
  };
  if (error) return <p className="loading-content">{error}</p>;
  if (!m) return <p className="muted">{t("Lädt …", "Loading …")}</p>;
  const when = m.next ?? m.startsAt;
  const callsShown = m.calls && moduleShownIn(hidden, "calls");
  const guestsShown = m.guestLinks && moduleShownIn(hidden, "guestlinks");
  const series = !!m.rule;
  return (
    <>
      <header className="meeting-head">
        <div>
          <h1>{m.title}</h1>
          <p className="meeting-when">
            {m.status === "poll" ? t("Termin wird abgestimmt", "Time is being voted on") : formatWhen(when, m.duration, m.timeZone, LOCALE_TAG)} · {m.timeZone}
            {series ? ` · ${t("Serie", "Series")}` : ""}
            {m.running ? ` · ${t("läuft gerade", "running now")}` : ""}
          </p>
        </div>
        <div className="meeting-actions">
          {callsShown && m.status === "scheduled" && (
            <button type="button" className="button primary" onClick={() => void joinCall({ kind: "meeting", id: m.id }, ctx.me)}>
              <PhoneCall size={16} /> {t("Beitreten", "Join")}
            </button>
          )}
          {m.pageId && (
            <button
              type="button"
              className="button"
              onClick={async () => {
                if (!series) return openPage(m.pageId!);
                const opened = await command({ action: "scheduling.minutes", meetingId: m.id, ...(m.next ? { occurrence: m.next } : {}) });
                const pageId = (opened?.pageId as string | null) ?? m.pageId;
                if (pageId) openPage(pageId);
              }}
            >
              <FileText size={16} /> {t("Protokoll", "Minutes")}
            </button>
          )}
        </div>
      </header>
      {m.me.attendee && m.status === "scheduled" && (
        <section className="meeting-section" aria-label={t("Deine Antwort", "Your answer")}>
          <div className="meeting-row" role="group" aria-label={t("Deine Antwort", "Your answer")}>
            {(["accepted", "tentative", "declined"] as const).map((r) => (
              <button key={r} type="button" className={`button compact${m.me.response === r ? " primary" : ""}`} aria-pressed={m.me.response === r} onClick={() => void command({ action: "scheduling.respond", meetingId: m.id, response: r })}>
                {r === "accepted" ? t("Zusagen", "Accept") : r === "tentative" ? t("Vielleicht", "Maybe") : t("Absagen", "Decline")}
              </button>
            ))}
          </div>
        </section>
      )}
      {m.poll && (
        <section className="meeting-section">
          <h3>{t("Terminabstimmung", "Finding a time")}</h3>
          <table className="meeting-poll">
            <thead>
              <tr>
                <th>{t("Zeit", "Time")}</th>
                <th>{t("Ja · Vielleicht · Nein", "Yes · Maybe · No")}</th>
                {m.me.attendee && <th>{t("Deine Stimme", "Your vote")}</th>}
                {m.me.moderator && <th />}
              </tr>
            </thead>
            <tbody>
              {m.poll.map((s) => (
                <tr key={s.id}>
                  <td>{formatWhen(s.startsAt, m.duration, m.timeZone, LOCALE_TAG)}</td>
                  <td>
                    {s.yes} · {s.maybe} · {s.no}
                  </td>
                  {m.me.attendee && (
                    <td>
                      <select className="input" aria-label={t("Deine Stimme", "Your vote")} value={s.mine ?? ""} onChange={(e) => void command({ action: "scheduling.vote", meetingId: m.id, votes: { [s.id]: e.target.value } })}>
                        <option value="" disabled>
                          –
                        </option>
                        <option value="yes">{t("Ja", "Yes")}</option>
                        <option value="maybe">{t("Vielleicht", "Maybe")}</option>
                        <option value="no">{t("Nein", "No")}</option>
                      </select>
                    </td>
                  )}
                  {m.me.moderator && (
                    <td>
                      <button type="button" className="button compact" onClick={() => void command({ action: "scheduling.decide", meetingId: m.id, slotId: s.id }, t("Termin festgelegt – die Einladungen sind unterwegs.", "Time set – the invitations are on their way."))}>
                        {t("Diese Zeit nehmen", "Take this time")}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {m.agenda.trim() && (
        <section className="meeting-section">
          <h3>{t("Agenda", "Agenda")}</h3>
          <p className="meeting-agenda">{m.agenda}</p>
        </section>
      )}
      <section className="meeting-section">
        <h3>{t("Eingeladen", "Invited")}</h3>
        <ul className="meeting-people">
          {m.organizer && (
            <li>
              <span>{m.organizer.name}</span>
              <span className="meeting-badge">{t("Organisation", "Organiser")}</span>
            </li>
          )}
          {m.attendees.map((a) => (
            <li key={a.id}>
              <span>{a.name || a.email || t("Gast", "Guest")}</span>
              {a.external && <span className="meeting-badge">{t("per E-Mail", "by e-mail")}</span>}
              <span className="meeting-badge" data-response={a.response}>
                {responseLabel(t, a.response)}
              </span>
            </li>
          ))}
        </ul>
      </section>
      {m.me.moderator && guestsShown && m.status === "scheduled" && (
        <section className="meeting-section">
          <h3>
            <UserCirclePlus size={16} aria-hidden /> {t("Gastlink", "Guest link")}
          </h3>
          {m.guest ? (
            <>
              <p className="muted">{t("Wer den Link hat, kommt in den Warteraum; du lässt Gäste herein. Gäste hören, sehen und teilen nur den Anruf.", "Whoever has the link gets into the waiting room; you let guests in. Guests only hear, see and share in the call.")}</p>
              <p className="meeting-link">{m.guest.url}</p>
              <div className="meeting-row">
                <button
                  type="button"
                  className="button compact"
                  onClick={() => {
                    void navigator.clipboard?.writeText(m.guest!.url).then(() => showToast({ text: t("Link kopiert.", "Link copied.") }));
                  }}
                >
                  <Copy size={14} /> {t("Kopieren", "Copy")}
                </button>
                <button type="button" className="button compact" onClick={() => void command({ action: "scheduling.guestLink", meetingId: m.id, mode: "new" }, t("Neuer Link – der alte gilt nicht mehr.", "New link – the old one no longer works."))}>
                  {t("Neuer Link", "New link")}
                </button>
                <button type="button" className="button compact" onClick={() => void command({ action: "scheduling.guestLink", meetingId: m.id, mode: "off" })}>
                  {t("Link aufheben", "Withdraw link")}
                </button>
              </div>
              <form
                className="meeting-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  const token = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(share)?.[1] ?? null;
                  void command({ action: "scheduling.guestLink", meetingId: m.id, mode: "on", share: token }, token ? t("Gäste sehen diese geteilte Seite.", "Guests see this shared page.") : t("Gäste sehen keine Seite.", "Guests see no page."));
                }}
              >
                <input
                  className="input"
                  value={share}
                  onChange={(e) => setShare(e.target.value)}
                  placeholder={m.guest.share ? t("Eine geteilte Seite ist gewählt", "A shared page is chosen") : t("Freigabelink einer Seite (optional)", "Share link of a page (optional)")}
                  aria-label={t("Freigabelink einer Seite für Gäste", "Share link of a page for guests")}
                />
                <button type="submit" className="button compact">
                  {t("Für Gäste zeigen", "Show to guests")}
                </button>
              </form>
              <h3>{t("Warteraum", "Waiting room")}</h3>
              {!m.waiting.length && <p className="muted">{t("Niemand wartet.", "Nobody is waiting.")}</p>}
              <ul className="meeting-people">
                {m.waiting.map((g) => (
                  <li key={g.id}>
                    <span>{g.name}</span>
                    <span className="meeting-badge" data-state={g.state}>
                      {g.state === "waiting" ? t("wartet", "waiting") : g.state === "incall" ? t("im Anruf", "in the call") : t("hereingelassen", "let in")}
                    </span>
                    {g.state === "waiting" && (
                      <button type="button" className="button compact primary" onClick={() => void command({ action: "scheduling.guest", meetingId: m.id, guestId: g.id, allow: true })}>
                        {t("Hereinlassen", "Admit")}
                      </button>
                    )}
                    <button type="button" className="button compact" onClick={() => void command({ action: "scheduling.guest", meetingId: m.id, guestId: g.id, allow: false })}>
                      {g.state === "waiting" ? t("Ablehnen", "Refuse") : t("Entfernen", "Remove")}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            moduleShownIn(hidden, "guestlinks") && (
              <button type="button" className="button compact" onClick={() => void command({ action: "scheduling.guestLink", meetingId: m.id, mode: "on" })}>
                {t("Gastlink erstellen", "Create a guest link")}
              </button>
            )
          )}
        </section>
      )}
      {m.pageId && databases.length > 0 && (
        <section className="meeting-section">
          <h3>{t("Aufgaben übernehmen", "Take over action items")}</h3>
          <p className="muted">{t("Offene Aufgaben der Protokollseite werden Einträge der gewählten Datenbank – jede einmal.", "Open tasks of the minutes page become records of the chosen database – each once.")}</p>
          <div className="meeting-row">
            <select className="input" aria-label={t("Datenbank", "Database")} value={database} onChange={(e) => setDatabase(e.target.value)}>
              {databases.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="button compact"
              disabled={!database}
              onClick={async () => {
                let pageId = m.pageId!;
                if (series) {
                  const opened = await command({ action: "scheduling.minutes", meetingId: m.id, ...(m.next ? { occurrence: m.next } : {}) });
                  if (opened?.pageId) pageId = opened.pageId as string;
                }
                const result = await command({ action: "scheduling.actions", meetingId: m.id, pageId, databaseId: database });
                const n = ((result?.created as unknown[]) ?? []).length;
                showToast({ text: n ? t(`${n} Aufgaben übernommen.`, `${n} action items taken over.`) : t("Keine neuen offenen Aufgaben.", "No new open tasks.") });
              }}
            >
              {t("Übernehmen", "Take over")}
            </button>
          </div>
        </section>
      )}
      {m.me.moderator && (
        <section className="meeting-section meeting-actions">
          <button type="button" className="button" onClick={() => setEditing(true)}>
            {t("Bearbeiten", "Edit")}
          </button>
          {series && m.next && (
            <button
              type="button"
              className="button"
              onClick={async () => {
                if (await confirmDanger(t("Nur der nächste Termin der Serie fällt aus; alle Eingeladenen werden benachrichtigt.", "Only the next meeting of the series is cancelled; everyone invited is told."), t("Termin absagen", "Cancel meeting")))
                  await command({ action: "scheduling.cancel", meetingId: m.id, occurrence: m.next }, t("Termin abgesagt.", "Meeting cancelled."));
              }}
            >
              {t("Nächsten Termin absagen", "Cancel the next meeting")}
            </button>
          )}
          <button
            type="button"
            className="button danger"
            onClick={async () => {
              if (!(await confirmDanger(t("Alle Eingeladenen werden benachrichtigt. Die Protokollseiten bleiben, Adressen ohne Konto werden gelöscht.", "Everyone invited is told. The minutes pages stay; addresses without an account are deleted."), t("Meeting absagen", "Cancel meeting"))))
                return;
              if (await command({ action: "scheduling.cancel", meetingId: m.id }, t("Meeting abgesagt.", "Meeting cancelled."))) navigate("#meetings");
            }}
          >
            {series ? t("Ganze Serie absagen", "Cancel the whole series") : t("Absagen", "Cancel")}
          </button>
        </section>
      )}
      {editing && (
        <MeetingDialog
          ctx={ctx}
          meeting={m}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            void load();
            onChanged();
          }}
        />
      )}
    </>
  );
}
