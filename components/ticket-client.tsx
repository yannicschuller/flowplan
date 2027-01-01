"use client";
import { clockOptions } from "@/lib/clock";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useRef, useState } from "react";
import { jsonPost, serverJson } from "@/lib/server-fetch";
import { useT } from "./i18n";
import { PublicBrand, type BrandHead } from "./public-brand";
import { NoScriptNote } from "./no-script-note";
import type { customerTicket } from "@/lib/service-desk";

type Ticket = Awaited<ReturnType<typeof customerTicket>>;

// The customer's view of their request: status, their answers and the
// conversation with the team, with a reply box.
export default function TicketClient({ token, initial, brand }: { token: string; initial: Ticket; brand: BrandHead }) {
  const t = useT();
  const [ticket, setTicket] = useState(initial),
    [body, setBody] = useState(""),
    [busy, setBusy] = useState(false),
    [sent, setSent] = useState(false),
    [error, setError] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const date = (at: number) =>
    new Date(at).toLocaleString(LOCALE_TAG, clockOptions({ dateStyle: "medium", timeStyle: "short" }));
  return (
    <main className="public-page ticket-page">
      <PublicBrand brand={brand} />
      <p className="ticket-kicker">{ticket.title}</p>
      <h1>{ticket.subject || t("Deine Anfrage", "Your request")}</h1>
      <p className="muted">
        {t("Eingegangen am", "Received on")} {date(ticket.created_at)}
      </p>
      {ticket.status.length > 0 && (
        <dl className="ticket-status" aria-label={t("Stand", "Status")}>
          {ticket.status.map((s) => (
            <div key={s.id}>
              <dt>{s.name}</dt>
              <dd>{s.value || "–"}</dd>
            </div>
          ))}
        </dl>
      )}
      <section className="ticket-section">
        <h2>{t("Unterhaltung", "Conversation")}</h2>
        {ticket.messages.length === 0 && (
          <p className="muted">{t("Noch keine Nachrichten. Das Team meldet sich hier.", "No messages yet. The team will answer here.")}</p>
        )}
        <ol className="ticket-messages">
          {ticket.messages.map((m) => (
            <li key={m.id} className={m.team ? "team" : "customer"}>
              <div className="ticket-meta">
                <strong>{m.team ? m.name || t("Team", "Team") : t("Du", "You")}</strong>
                <time dateTime={new Date(m.created_at).toISOString()}>{date(m.created_at)}</time>
              </div>
              <p>{m.body}</p>
            </li>
          ))}
        </ol>
        <NoScriptNote />
        <form
          className="ticket-reply"
          method="post"
          action="/api/auth/no-script"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!body.trim()) return;
            setBusy(true);
            setError("");
            setSent(false);
            try {
              setTicket(await serverJson<Ticket>(t, `/api/tickets/${token}`, jsonPost({ body })));
              setBody("");
              setSent(true);
              // The button is off again without text: go on writing here.
              field.current?.focus({ preventScroll: true });
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            {t("Antwort an das Team", "Reply to the team")}
            <textarea
              ref={field}
              value={body}
              maxLength={5000}
              rows={4}
              onChange={(e) => {
                setBody(e.target.value);
                setSent(false);
              }}
              readOnly={busy}
            />
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="button primary" disabled={busy || !body.trim()}>
            {busy ? t("Wird gesendet …", "Sending …") : t("Antwort senden", "Send reply")}
          </button>
          <span className="muted" role="status">
            {sent && t("Deine Antwort ist beim Team.", "The team has your reply.")}
          </span>
        </form>
      </section>
      {ticket.answers.length > 0 && (
        <section className="ticket-section">
          <h2>{t("Deine Angaben", "What you sent")}</h2>
          <dl className="ticket-answers">
            {ticket.answers.map((a) => (
              <div key={a.id}>
                <dt>{a.name}</dt>
                <dd>{a.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <p className="muted ticket-note">
        {t(
          "Behalte diesen Link für dich – wer ihn hat, kann die Anfrage sehen und beantworten.",
          "Keep this link to yourself – anyone who has it can see and answer the request.",
        )}
      </p>
    </main>
  );
}
