"use client";
// Which folders of a mail account stay visible in the sidebar while it is
// collapsed (#1911): from the account's menu, for one's own accounts and
// shared mailboxes alike. Saved once, encrypted in the person's own vault
// (lib/mail-app/sidebar-folders.ts) – a shared mailbox itself is not changed.
import { useState } from "react";
import { accountLabel, type MailAccount } from "@/lib/mail-app/accounts";
import { chosenFolders, folderKey, withChosenFolders } from "@/lib/mail-app/sidebar-folders";
import { useT } from "../i18n";
import { Modal } from "../ui";
import { Button } from "../ui-kit";
import { folderName } from "./folder-icon";
import { mailErrorText, useMail, useMailContext } from "./use-mail";

export function CollapsedFoldersDialog({ account, onClose }: { account: MailAccount; onClose: () => void }) {
  const t = useT();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const folders = snapshot.folders[account.id] ?? [];
  const [keys, setKeys] = useState(() => new Set(chosenFolders(folders, snapshot.settings.collapsedFolders, account.id).map(folderKey)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const chosen = folders.filter((f) => keys.has(folderKey(f)));
      await runtime.update((c) => ({ ...c, settings: { ...c.settings, collapsedFolders: withChosenFolders(c.settings.collapsedFolders, account.id, chosen) } }));
      onClose();
    } catch (e) {
      setError(mailErrorText(e, t, ctx.boot));
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={t("Ordner beim Einklappen", "Folders when collapsed")}>
      <form
        method="post"
        action="/api/auth/no-script"
        className="mail-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <p>
          {t(
            `Diese Ordner von „${accountLabel(account)}“ bleiben sichtbar, wenn du das Konto einklappst. Der geöffnete Ordner ist immer zu sehen.`,
            `These folders of “${accountLabel(account)}” stay visible when you collapse the account. The open folder always shows.`,
          )}
        </p>
        {snapshot.shares[account.id] && <p className="muted">{t("Die Auswahl gilt nur für dich.", "The choice is only for you.")}</p>}
        <div className="mail-folder-choice" role="group" aria-label={t("Ordner beim Einklappen", "Folders when collapsed")}>
          {folders.map((f) => {
            const key = folderKey(f);
            return (
              <label key={f.path} className="checkbox-label mail-check">
                {Array.from({ length: f.use ? 0 : f.depth }, (_, i) => (
                  <span key={i} className="mail-folder-indent" aria-hidden="true" />
                ))}
                <input
                  type="checkbox"
                  checked={keys.has(key)}
                  disabled={!f.selectable}
                  onChange={(e) => {
                    const next = new Set(keys);
                    if (e.target.checked) next.add(key);
                    else next.delete(key);
                    setKeys(next);
                  }}
                />
                {folderName(f, t)}
              </label>
            );
          })}
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="mail-actions-row">
          <Button onClick={onClose}>{t("Abbrechen", "Cancel")}</Button>
          <Button type="submit" variant="primary" loading={busy}>
            {t("Speichern", "Save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
