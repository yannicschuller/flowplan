"use client";
// "Teilen …" of a mail account (docs/specs/mail.md "Shared mailboxes"): the
// owner chooses people and/or a whole workspace. The account is encrypted
// in the browser with a mailbox key that is sealed for each person's mail
// vault (modules/mail/ui/runtime.ts); the server never sees the password.
// Removing someone gives the mailbox a new key – and the dialog says that
// the removed person may know the password and how to change it.
import { useCallback, useMemo, useState } from "react";
import { Info, ShieldWarning, Trash, UsersThree } from "@phosphor-icons/react";
import { accountLabel, type MailAccount } from "@/modules/mail/mail-app/accounts";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import { Button, IconButton } from "@/modules/ui/ui/ui-kit";
import { Select } from "@/modules/ui/ui/select";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { mailErrorText, useMail, useMailContext } from "./use-mail";
import type { ShareCandidates } from "./runtime";

export function ShareDialog({ account, onClose }: { account: MailAccount; onClose: () => void }) {
  const t = useT();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const share = snapshot.shares[account.id] ?? null;
  const [candidates, setCandidates] = useState<ShareCandidates | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const sharedWorkspace = share?.workspace?.id ?? "";
  // The workspace picked here, until the share's own workspace changes.
  const [picked, setPicked] = useState<{ base: string; value: string } | null>(null);
  const workspace = picked && picked.base === sharedWorkspace ? picked.value : sharedWorkspace;
  const setWorkspace = (value: string) => setPicked({ base: sharedWorkspace, value });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [removed, setRemoved] = useState<string | null>(null);

  const loadCandidates = useCallback(() => runtime.shareCandidates(), [runtime]);
  useAbortableTask(loadCandidates, {
    onSuccess: setCandidates,
    onError: (e) => setError(mailErrorText(e, t)),
  });

  const already = useMemo(() => new Set(share?.people.map((p) => p.userId) ?? []), [share]);
  // People appear once something is typed; the ones ticked stay listed.
  const query = filter.trim().toLowerCase();
  const offered = (candidates?.people ?? []).filter(
    (p) => !already.has(p.userId) && (chosen.has(p.userId) || (!!query && `${p.name} ${p.email}`.toLowerCase().includes(query))),
  );
  const workspaceChanged = workspace !== sharedWorkspace;
  const owner = !share || share.role === "owner";

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const shareId = share?.shareId ?? (await runtime.shareAccount(account.id));
      const people = (candidates?.people ?? []).filter((p) => chosen.has(p.userId)).map((p) => ({ userId: p.userId, publicKey: p.publicKey }));
      if (people.length) await runtime.addSharePeople(shareId, people);
      if (workspaceChanged) await runtime.setShareWorkspace(shareId, workspace || null);
      setChosen(new Set());
      if (!share) onClose();
    } catch (e) {
      setError(mailErrorText(e, t));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (userId: string, name: string) => {
    if (!share) return;
    if (
      !(await confirmDanger(
        t(`${name} den Zugriff auf dieses Postfach nehmen? Das Postfach bekommt danach einen neuen Schlüssel.`, `Remove ${name}'s access to this mailbox? The mailbox then gets a new key.`),
        t("Entfernen", "Remove"),
      ))
    )
      return;
    setBusy(true);
    setError("");
    try {
      await runtime.removeSharePerson(share.shareId, userId);
      setRemoved(name);
    } catch (e) {
      setError(mailErrorText(e, t));
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    if (!share) return;
    if (
      !(await confirmDanger(
        t(
          "Teilen beenden? Das Konto kommt zurück in deinen eigenen Mail-Tresor; alle anderen verlieren den Zugriff.",
          "Stop sharing? The account goes back into your own mail vault; everyone else loses access.",
        ),
        t("Teilen beenden", "Stop sharing||access"),
      ))
    )
      return;
    setBusy(true);
    try {
      await runtime.stopSharing(share.shareId);
      setRemoved(t("allen anderen", "everyone else"));
    } catch (e) {
      setError(mailErrorText(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={t(`„${accountLabel(account)}“ teilen`, `Share “${accountLabel(account)}”`)}>
      <div className="mail-form mail-share">
        <p className="mail-note">
          <Info size={16} aria-hidden="true" />
          {t(
            "Alle mit Zugriff lesen die Mails dieses Postfachs, senden als diese Adresse, verschieben und markieren Mails. Die Zugangsdaten werden in deinem Browser verschlüsselt, für jede Person einzeln; der Server sieht sie nie.",
            "Everyone with access reads this mailbox's mail, sends as this address, moves and flags mail. The sign-in data is encrypted in your browser, for each person separately; the server never sees it.",
          )}
        </p>
        {removed && (
          <p className="mail-warning" role="alert">
            <ShieldWarning size={18} aria-hidden="true" />
            <span>
              {account.auth.kind === "oauth"
                ? t(
                    `Zugriff für ${removed} entfernt. Wer das Postfach hatte, kann die Anmeldung noch kennen: Melde dich bei Microsoft neu an (Konto bearbeiten) und beende dort die alten Sitzungen.`,
                    `Access removed for ${removed}. Who had the mailbox may still know the sign-in: sign in with Microsoft again (Edit account) and end the old sessions there.`,
                  )
                : t(
                    `Zugriff für ${removed} entfernt. Wer das Postfach hatte, kann das Passwort noch kennen: Ändere es beim Anbieter und trage das neue unter „Konto bearbeiten“ ein.`,
                    `Access removed for ${removed}. Who had the mailbox may still know the password: change it at the provider and enter the new one under “Edit account”.`,
                  )}
            </span>
          </p>
        )}
        {share && (
          <section aria-label={t("Zugriff", "Access")}>
            <h3 className="mail-share-heading">{t("Zugriff", "Access")}</h3>
            <ul className="mail-share-list">
              <li>
                <span>{share.owner.userId === ctx.userId ? t(`${share.owner.name} (du)`, `${share.owner.name} (you)`) : share.owner.name}</span>
                <span className="muted">{t("Eigentümer", "Owner")}</span>
              </li>
              {share.workspace && (
                <li>
                  <span>
                    <UsersThree size={16} aria-hidden="true" /> {t(`Alle in „${share.workspace.name}“`, `Everyone in “${share.workspace.name}”`)}
                  </span>
                  <span className="muted">{t("Arbeitsbereich", "Workspace")}</span>
                </li>
              )}
              {share.people.map((p) => (
                <li key={p.userId}>
                  <span>
                    {p.name}
                    {share.waiting.some((w) => w.userId === p.userId) && <span className="muted"> · {t("noch ohne Mail-Tresor", "no mail vault yet")}</span>}
                  </span>
                  {owner && <IconButton size="sm" label={t(`${p.name} entfernen`, `Remove ${p.name}`)} icon={<Trash size={16} />} disabled={busy} onClick={() => {
                        remove(p.userId, p.name).catch((cause) => {
                          console.warn("Mail: share removal failed", cause);
                        });
                      }} />}
                </li>
              ))}
            </ul>
          </section>
        )}
        {owner && (
          <>
            <label>
              {t("Mit Personen teilen", "Share with people")}
              <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t("Name oder E-Mail", "Name or e-mail")} />
            </label>
            {!candidates && !error && <p className="muted">{t("Wird geladen …", "Loading …")}</p>}
            {candidates && !query && !offered.length && <p className="muted">{t("Tippe einen Namen, um Personen zu finden.", "Type a name to find people.")}</p>}
            {candidates && query && !offered.length && <p className="muted">{t("Niemand gefunden.", "Nobody found.")}</p>}
            {candidates && offered.length > 0 && (
              <ul className="mail-share-candidates" aria-label={t("Personen", "People")}>
                {offered.slice(0, 50).map((p) => (
                  <li key={p.userId}>
                    <label className="checkbox-label mail-check">
                      <input
                        type="checkbox"
                        checked={chosen.has(p.userId)}
                        onChange={(e) => {
                          const next = new Set(chosen);
                          if (e.target.checked) next.add(p.userId);
                          else next.delete(p.userId);
                          setChosen(next);
                        }}
                      />
                      <span>
                        {p.name} <span className="muted">{p.email}</span>
                        {!p.publicKey && <span className="muted"> · {t("bekommt Zugang, sobald Mail eingerichtet ist", "gets access once mail is set up")}</span>}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            {!!candidates?.workspaces.length && (
              <label>
                {t("Mit einem ganzen Arbeitsbereich teilen", "Share with a whole workspace")}
                <Select value={workspace} onChange={(e) => setWorkspace(e.target.value)}>
                  <option value="">{t("Keinem", "None")}</option>
                  {candidates.workspaces.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            {workspace && (
              <p className="muted">
                {t(
                  "Neue Mitglieder bekommen den Schlüssel, sobald sie Mail eingerichtet haben und jemand mit Zugriff Mail öffnet. Gäste nie.",
                  "New members get the key once they have set up mail and someone with access opens mail. Guests never.",
                )}
              </p>
            )}
          </>
        )}
        {error && (
          <p className="form-error text-danger text-md wrap-anywhere" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          {share && share.role === "owner" && (
            <Button variant="ghost" disabled={busy} onClick={() => {
                stop().catch((cause) => {
                  console.warn("Mail: stop sharing failed", cause);
                });
              }}>
              {t("Teilen beenden", "Stop sharing||access")}
            </Button>
          )}
          <Button onClick={onClose}>{t("Schließen", "Close")}</Button>
          {owner && (
            <Button variant="primary" loading={busy} disabled={!chosen.size && !workspaceChanged} onClick={() => {
                save().catch((cause) => {
                  console.warn("Mail: share save failed", cause);
                });
              }}>
              {share ? t("Speichern", "Save") : t("Teilen", "Share")}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
