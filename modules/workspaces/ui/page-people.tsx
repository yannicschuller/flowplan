"use client";
// The share dialog's people: who has access to exactly this page, and adding
// someone by e-mail – an existing account right away (as a guest of the
// workspace if they are not a member), anyone else with an invitation.
import { useCallback, useState } from "react";
import { errorText } from "@/modules/platform/error-message";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { isOneOf } from "@/modules/shared/is-one-of";
import { LinkSimple } from "@phosphor-icons/react";
import type { Role } from "@/modules/shared/types";
import { copyToClipboard } from "@/modules/ui/ui/clipboard-fallback";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { Hint } from "./share-hint";
import { ShareRequestForm, ShareRequests, type MyShareRequest, type ShareRequestCommand, type ShareRequestEntry } from "./share-request";
import { showToast } from "@/modules/ui/ui/toast";
import { Avatar, api, reportError } from "@/modules/ui/ui/ui";

export type Shares = {
  manage: boolean;
  people: { id: string; name: string; email: string; role: "editor" | "viewer"; guest: boolean }[];
  // With the invitation's own link where the instance sends no e-mail and
  // the person looking owns the workspace.
  pending: { email: string; role: "editor" | "viewer"; inviteToken?: string }[];
  // Requests for someone (#528): all open ones for those who manage, the
  // own ones for someone who may ask.
  requests?: ShareRequestEntry[];
  mayRequest?: boolean;
  mine?: MyShareRequest[];
};

type ShareRole = "viewer" | "editor";
type ShareCommand =
  | ShareRequestCommand
  | { action: "page.share"; email: string; role: ShareRole }
  | ({ action: "page.shareUpdate"; role: ShareRole | "remove" } & ({ userId: string } | { email: string }));

export function PagePeople({
  pageId,
  workspaceId,
  me,
  myRole,
  members,
  onChanged,
  onShares,
  onError,
  autoFocusInvite = false,
}: {
  pageId: string;
  workspaceId: string;
  // The person looking: listed first, their access as text.
  me: { id: string; name: string; email: string };
  myRole: Role;
  members: { id: string; name: string; email: string }[];
  onChanged: () => void;
  // The loaded list (for the counts in the dialog's summary and tab).
  onShares?: (shares: Shares) => void;
  onError: (message: string) => void;
  // The e-mail field takes the focus when it appears (the share panel under its button).
  autoFocusInvite?: boolean;
}) {
  const t = useT();
  const [shares, setSharesState] = useState<Shares | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<ShareRole>("viewer");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const setShares = (next: Shares) => {
    setSharesState(next);
    onShares?.(next);
  };
  const currentPage = useLiveRef(pageId);
  const load = useCallback((signal: AbortSignal) => api<Shares>(`/api/pages/${pageId}/shares`, undefined, {}, signal), [pageId]);
  useAbortableTask(load, { onSuccess: setShares, onError: (error) => onError(error.message) });
  const command = async (body: ShareCommand) => {
    setBusy(true);
    const work = async () => {
      try {
        const result = await api<Shares & { status?: "added" | "invited"; name?: string; mailed?: boolean }>("/api/command", { workspaceId, pageId, ...body });
        if (currentPage.current === pageId) setShares(result);
        onChanged();
        return currentPage.current === pageId ? result : null;
      } catch (e) {
        if (currentPage.current === pageId) onError(errorText(e));
        return null;
      }
    };
    return await work().finally(() => {
      setBusy(false);
    });
  };
  const copyInvite = async (token: string) => {
    const link = `${location.origin}/?invite=${token}`;
    if (!(await copyToClipboard(link))) return onError(link);
    const copied = t("Einladungslink kopiert.", "Invitation link copied.");
    // Whoever has the link has the invitation.
    const warning = t("Wer den Link angemeldet öffnet, nimmt die Einladung an – gib ihn nur der eingeladenen Person.", "Whoever opens the link signed in takes the invitation – give it only to the invited person.");
    showToast({ text: `${copied} ${warning}` });
  };
  const roleLabel = (value: Role) =>
    value === "owner" ? t("Eigentümer", "Owner") : value === "editor" ? t("Bearbeiten", "Edit") : t("Ansehen", "View||role");
  const roleSelect = (value: ShareRole, label: string, onChange: (value: ShareRole | "remove") => Promise<Shares | null>) => (
    <Select className="sh-role" aria-label={label} value={value} disabled={busy} onChange={async (e) => {
      if (isOneOf(["viewer", "editor", "remove"], e.target.value)) await onChange(e.target.value);
    }}>
      <option value="editor">{t("Bearbeiten", "Edit")}</option>
      <option value="viewer">{t("Ansehen", "View||role")}</option>
      <option value="remove">{t("Entfernen", "Remove")}</option>
    </Select>
  );
  const listed = shares?.people.some((p) => p.id === me.id);
  const you = <span className="muted sh-you">{t("(du)", "(you)")}</span>;
  return (
    <div className="page-people">
      {shares?.manage && (
        <form
          className="page-people-add display-grid gap-fixed-8"
          onSubmit={async (e) => {
            e.preventDefault();
            const value = email.trim();
            if (!value) return;
            setNote("");
            const result = await command({ action: "page.share", email: value, role });
            if (!result) return;
            setEmail("");
            setNote(
              result.status === "invited" && !result.mailed
                ? result.pending.some((p) => p.inviteToken && p.email === value.toLowerCase())
                  ? t(`${value} ist eingeladen. Diese Instanz verschickt keine E-Mails: Kopiere unten den Einladungslink und gib ihn der Person.`, `${value} is invited. This instance sends no e-mail: copy the invitation link below and give it to them.`)
                  : t(`${value} ist eingeladen, bekommt aber keine E-Mail. Den Einladungslink findet ein Eigentümer des Arbeitsbereichs unter Einstellungen → Mitglieder.`, `${value} is invited but gets no e-mail. An owner of the workspace finds the invitation link under Settings → Members.`)
                : result.status === "invited"
                ? t(`${value} hat noch kein Konto und bekommt eine Einladung. Die Seite ist da, sobald sich die Person mit dieser Adresse anmeldet.`, `${value} has no account yet and gets an invitation. The page is there as soon as they sign in with this address.`)
                : t(`${result.name} hat jetzt Zugriff.`, `${result.name} has access now.`),
            );
          }}
        >
          <input
            type="email"
            required
            list="page-people-suggestions"
            autoFocus={autoFocusInvite}
            placeholder={t("E-Mail-Adresse", "E-mail address")}
            aria-label={t("E-Mail-Adresse der Person", "The person's e-mail address")}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <datalist id="page-people-suggestions">
            {members.map((m) => (
              <option key={m.id} value={m.email}>
                {m.name}
              </option>
            ))}
          </datalist>
          <Select aria-label={t("Rolle", "Role")} value={role} onChange={(e) => {
            if (isOneOf(["viewer", "editor"], e.target.value)) setRole(e.target.value);
          }}>
            <option value="viewer">{t("Ansehen", "View||role")}</option>
            <option value="editor">{t("Bearbeiten", "Edit")}</option>
          </Select>
          <button className="button primary" disabled={busy || !email.trim()}>
            {t("Einladen", "Invite")}
          </button>
        </form>
      )}
      {note && (
        <p role="status" className="sh-note">
          {note}
        </p>
      )}
      {shares?.manage && <ShareRequests requests={shares.requests || []} busy={busy} command={command} />}
      <div className="sh-label-row relative flex items-center gap-fixed-4 mb-fixed-8 [font-size:var(--text-md)] [font-weight:600] text-secondary-text">
        <span id="page-people-title">{t("Personen mit Zugriff", "People with access")}</span>
        <Hint
          text={t(
            "Zusätzlich zu den Rechten des Bereichs. Wer nicht im Arbeitsbereich ist, kommt als Gast dazu und sieht nur, was mit ihm geteilt ist – diese Seite mit ihren Unterseiten.",
            "In addition to the space's permissions. Anyone not in the workspace joins as a guest and sees only what is shared with them – this page with its sub-pages.",
          )}
        />
      </div>
      <ul className="sh-list [list-style:none] p-[0] sh-people" aria-labelledby="page-people-title">
        {shares && !listed && (
          <li className="sh-row flex items-center gap-fixed-11 p-[theme(--spacing-fixed-7)_theme(--spacing-fixed-6)] m-[0_calc(-1*theme(--spacing-fixed-6))] rounded-control">
            <Avatar name={me.name} userId={me.id} />
            <span className="sh-who flex min-w-[0]">
              <strong>
                {me.name} {you}
              </strong>
              {me.email && <small>{me.email}</small>}
            </span>
            <span className="sh-role-fixed flex-none p-[theme(--spacing-fixed-5)_theme(--spacing-fixed-8)] [font-size:var(--text-md)] text-muted-foreground">{roleLabel(myRole)}</span>
          </li>
        )}
        {shares?.people.map((p) => (
          <li className="sh-row flex items-center gap-fixed-11 p-[theme(--spacing-fixed-7)_theme(--spacing-fixed-6)] m-[0_calc(-1*theme(--spacing-fixed-6))] rounded-control" key={p.id}>
            <Avatar name={p.name} userId={p.id} />
            <span className="sh-who flex min-w-[0]">
              <strong>
                {p.name}
                {p.id === me.id && <> {you}</>}
                {p.guest && <span className="tag">{t("Gast", "Guest")}</span>}
              </strong>
              {p.email && <small>{p.email}</small>}
            </span>
            {shares.manage ? (
              roleSelect(p.role, t(`Seitenrechte für ${p.name}`, `Page permissions for ${p.name}`), (value) => command({ action: "page.shareUpdate", userId: p.id, role: value }))
            ) : (
              <span className="sh-role-fixed flex-none p-[theme(--spacing-fixed-5)_theme(--spacing-fixed-8)] [font-size:var(--text-md)] text-muted-foreground">{roleLabel(p.role)}</span>
            )}
          </li>
        ))}
        {shares?.pending.map(({ inviteToken, ...p }) => (
          <li className="sh-row flex items-center gap-fixed-11 p-[theme(--spacing-fixed-7)_theme(--spacing-fixed-6)] m-[0_calc(-1*theme(--spacing-fixed-6))] rounded-control" key={p.email}>
            <Avatar name={p.email} userId={null} />
            <span className="sh-who flex min-w-[0]">
              <strong>{p.email}</strong>
              <small>{t("Eingeladen, noch kein Konto", "Invited, no account yet")}</small>
            </span>
            {inviteToken && (
              <button
                type="button"
                className="icon-button"
                title={t("Einladungslink kopieren", "Copy invitation link")}
                aria-label={t(`Einladungslink für ${p.email} kopieren`, `Copy the invitation link for ${p.email}`)}
                onClick={() => {
                  copyInvite(inviteToken).catch(reportError);
                }}
              >
                <LinkSimple size={16} aria-hidden />
              </button>
            )}
            {roleSelect(p.role, t(`Seitenrechte für ${p.email}`, `Page permissions for ${p.email}`), (value) => command({ action: "page.shareUpdate", email: p.email, role: value }))}
          </li>
        ))}
      </ul>
      {shares && !shares.people.length && !shares.pending.length && (
        <p className="sh-empty p-fixed-14 text-center">{t("Noch niemand eigens hinzugefügt.", "Nobody added specifically yet.")}</p>
      )}
      {shares?.mayRequest && <ShareRequestForm mine={shares.mine || []} members={members} busy={busy} command={command} />}
      {shares && !shares.manage && !shares.mayRequest && (
        <p className="sh-note">
          {t("Personen hinzufügen können Eigentümer des Arbeitsbereichs und des Bereichs.", "Owners of the workspace and of the space can add people.")}
        </p>
      )}
    </div>
  );
}
