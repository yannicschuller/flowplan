"use client";
// "Zugang für jemanden anfragen" (#528, modules/workspaces/share-requests.ts) in the Share
// dialog's people: someone who reads the page asks for "View" for another
// person and sees and withdraws their own open requests; those who may add
// people see every open request with "Genehmigen" and "Ablehnen".
import { useId, useState } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { Hint } from "./share-hint";
import { Avatar } from "@/modules/ui/ui/ui";

export type ShareRequestEntry = { email: string; requestedBy: string[]; messages: string[]; createdAt: number; expiresAt: number };
export type MyShareRequest = { id: string; email: string; createdAt: number; expiresAt: number };
export type ShareRequestCommand =
  | { action: "share.request"; email: string; role: "viewer"; message?: string }
  | { action: "share.request.decide"; email: string; decision: "approve" | "decline" }
  | { action: "share.request.withdraw"; requestId: string };
type Command = (body: ShareRequestCommand) => Promise<{ manage: boolean } | null>;

// Those who decide: the open requests of the page.
export function ShareRequests({ requests, busy, command }: { requests: ShareRequestEntry[]; busy: boolean; command: Command }) {
  const t = useT();
  const id = useId();
  if (!requests.length) return null;
  return (
    <div className="sh-requests m-[theme(--spacing-fixed-14)_0]">
      <div className="sh-label-row relative flex items-center gap-fixed-4 mb-fixed-8 [font-size:var(--text-md)] [font-weight:600] text-secondary-text">
        <span id={`${id}-title`}>{t("Zugangsanfragen", "Access requests")}</span>
        <Hint
          text={t(
            "Personen mit Lesezugriff bitten darum, dass jemand diese Seite ansehen darf. Genehmigen fügt die Adresse unter „Ansehen“ hinzu – wie oben.",
            "People with read access ask for someone to be able to view this page. Approving adds the address with “View” – as above.",
          )}
        />
      </div>
      <ul className="sh-list [list-style:none] p-[0]" aria-labelledby={`${id}-title`}>
        {requests.map((r) => (
          <li className="sh-row flex items-center gap-fixed-11 p-[theme(--spacing-fixed-7)_theme(--spacing-fixed-6)] m-[0_calc(-1*theme(--spacing-fixed-6))] rounded-control sh-request" key={r.email} data-share-request={r.email}>
            <Avatar name={r.email} userId={null} />
            <span className="sh-who flex min-w-[0]">
              <strong>{r.email}</strong>
              <small>{t(`Angefragt von ${r.requestedBy.join(", ")} · Ansehen`, `Requested by ${r.requestedBy.join(", ")} · View`)}</small>
              {r.messages.map((m, i) => (
                <small key={i} className="sh-request-message">
                  {m}
                </small>
              ))}
            </span>
            <span className="sh-request-actions flex justify-end gap-fixed-6">
              <button
                type="button"
                className="button compact primary"
                disabled={busy}
                aria-label={t(`Zugang für ${r.email} genehmigen`, `Approve access for ${r.email}`)}
                onClick={() => command({ action: "share.request.decide", email: r.email, decision: "approve" })}
              >
                {t("Genehmigen", "Approve")}
              </button>
              <button
                type="button"
                className="button compact"
                disabled={busy}
                aria-label={t(`Anfrage für ${r.email} ablehnen`, `Decline the request for ${r.email}`)}
                onClick={() => command({ action: "share.request.decide", email: r.email, decision: "decline" })}
              >
                {t("Ablehnen", "Decline")}
              </button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Someone who reads the page: the request form and their open requests.
export function ShareRequestForm({
  mine,
  members,
  busy,
  command,
}: {
  mine: MyShareRequest[];
  members: { id: string; name: string; email: string }[];
  busy: boolean;
  command: Command;
}) {
  const t = useT();
  const id = useId();
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [note, setNote] = useState("");
  return (
    <div className="sh-request-ask mt-fixed-18">
      <div className="sh-label-row relative flex items-center gap-fixed-4 mb-fixed-8 [font-size:var(--text-md)] [font-weight:600] text-secondary-text">
        <span id={`${id}-title`}>{t("Zugang für jemanden anfragen", "Request access for someone")}</span>
        <Hint
          text={t(
            "Wer die Seite teilen darf, entscheidet über deine Anfrage. Anfragen kannst du nur „Ansehen“ – nie mehr, als du selbst hast. Du bekommst Bescheid, sobald entschieden ist; nach 30 Tagen läuft die Anfrage ab.",
            "Those who may share the page decide on your request. You can only ask for “View” – never more than you have. You hear back once it's decided; after 30 days the request expires.",
          )}
        />
      </div>
      <form
        className="page-people-add display-grid gap-fixed-8 sh-request-form"
        aria-labelledby={`${id}-title`}
        onSubmit={async (e) => {
          e.preventDefault();
          const value = email.trim();
          if (!value) return;
          setNote("");
          const result = await command({ action: "share.request", email: value, role: "viewer", ...(!!message.trim() && { message: message.trim() }) });
          if (!result) return;
          setEmail("");
          setMessage("");
          setNote(t(`Angefragt für ${value}. Du bekommst Bescheid, sobald jemand entschieden hat.`, `Requested for ${value}. You'll hear back once someone has decided.`));
        }}
      >
        <input
          type="email"
          required
          list={`${id}-suggestions`}
          placeholder={t("E-Mail-Adresse", "E-mail address")}
          aria-label={t("E-Mail-Adresse der Person, für die du anfragst", "E-mail address of the person you're asking for")}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <datalist id={`${id}-suggestions`}>
          {members.map((m) => (
            <option key={m.id} value={m.email}>
              {m.name}
            </option>
          ))}
        </datalist>
        <Select aria-label={t("Rolle", "Role")} value="viewer" disabled onChange={() => undefined}>
          <option value="viewer">{t("Ansehen", "View||role")}</option>
        </Select>
        <button className="button primary" disabled={busy || !email.trim()}>
          {t("Anfrage senden", "Send request")}
        </button>
        <input
          className="sh-request-text"
          type="text"
          maxLength={500}
          placeholder={t("Nachricht (optional)", "Message (optional)")}
          aria-label={t("Nachricht an die, die entscheiden (optional)", "Message to those who decide (optional)")}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
      </form>
      {note && (
        <p role="status" className="sh-note">
          {note}
        </p>
      )}
      {mine.length > 0 && (
        <>
          <p className="sh-note" id={`${id}-mine`}>
            {t("Deine offenen Anfragen", "Your open requests")}
          </p>
          <ul className="sh-list [list-style:none] p-[0] sh-request-mine" aria-labelledby={`${id}-mine`}>
            {mine.map((r) => (
              <li className="sh-row flex items-center gap-fixed-11 p-[theme(--spacing-fixed-7)_theme(--spacing-fixed-6)] m-[0_calc(-1*theme(--spacing-fixed-6))] rounded-control" key={r.id}>
                <Avatar name={r.email} userId={null} />
                <span className="sh-who flex min-w-[0]">
                  <strong>{r.email}</strong>
                  <small>{t("Ansehen · wartet auf Entscheidung", "View · waiting for a decision")}</small>
                </span>
                <button
                  type="button"
                  className="button compact"
                  disabled={busy}
                  aria-label={t(`Anfrage für ${r.email} zurückziehen`, `Withdraw the request for ${r.email}`)}
                  onClick={() => command({ action: "share.request.withdraw", requestId: r.id })}
                >
                  {t("Zurückziehen", "Withdraw")}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
