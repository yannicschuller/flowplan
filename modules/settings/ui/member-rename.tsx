"use client";
// "Namen ändern …" for someone else's account (#975, modules/auth/member-name.ts):
// the sheet of a workspace owner (Settings → Arbeitsbereich → Mitglieder)
// and the texts that say why the name is locked, shared with the
// administration's user panel.
import { errorMessage } from "@/modules/platform/error-message";
import { useState } from "react";
import { PencilSimple } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";

export type NameLock = "self" | "scim" | "ldap" | "sso" | "other_workspace";
export const NAME_MAX = 80;

export function useNameLockText() {
  const t = useT();
  return (lock: NameLock) => {
    switch (lock) {
      case "self":
        return t("Deinen eigenen Namen änderst du unter Konto & Sicherheit.", "You change your own name under Account & security.");
      case "scim":
        return t("Der Name kommt aus der Benutzerverwaltung (SCIM) und lässt sich nur dort ändern.", "The name comes from the user directory (SCIM) and can only be changed there.");
      case "ldap":
        return t("Der Name kommt aus dem LDAP-Verzeichnis und lässt sich nur dort ändern.", "The name comes from the LDAP directory and can only be changed there.");
      case "sso":
        return t("Der Name kommt vom Anmeldeanbieter (SSO) und wird bei jeder Anmeldung übernommen – ändern lässt er sich nur dort.", "The name comes from the sign-in provider (SSO) and is taken over at every sign-in – it can only be changed there.");
      case "other_workspace":
        return t(
          "Die Person gehört auch zu Arbeitsbereichen, die dir nicht gehören. Ihr Name gilt überall – ändern können ihn nur sie selbst oder die Administration.",
          "The person also belongs to workspaces you do not own. Their name applies everywhere – only they or the administrators can change it.",
        );
    }
  };
}

// The sheet: the new name, saved through `save` (which throws with the
// server's message when refused).
export function RenameSheet<Result>({ name, onClose, save }: { name: string; onClose: () => void; save: (name: string) => Promise<Result> }) {
  const t = useT();
  const [value, setValue] = useState(name),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const next = value.trim();
  return (
    <Modal open sheet className="ws-sheet" title={t(`Namen von ${name} ändern`, `Change ${name}'s name`)} onClose={() => !busy && onClose()}>
      <form
        className="ws-form display-grid gap-fixed-14"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!next || next === name) return;
          setBusy(true);
          setError("");
          try {
            await save(next);
            onClose();
          } catch (err) {
            setError(errorMessage(err) ?? "");
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="ws-field display-grid gap-fixed-6 min-w-[0]">
          <label htmlFor="member-rename">{t("Anzeigename", "Display name")}</label>
          <input id="member-rename" required maxLength={NAME_MAX} autoComplete="off" autoFocus value={value} onChange={(e) => setValue(e.target.value)} disabled={busy} />
        </div>
        <p className="ws-note m-[0] text-secondary-text [font-size:var(--text-md)] [line-height:1.5]">
          {t(
            "Der Name gilt im ganzen Konto, also in allen Arbeitsbereichen der Person. Sie bekommt eine Benachrichtigung und kann ihn jederzeit selbst wieder ändern.",
            "The name applies to the whole account, so in all of the person's workspaces. They get a notification and can change it back themselves at any time.",
          )}
        </p>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="modal-actions ws-form-actions">
          <button type="button" className="button" onClick={onClose} disabled={busy}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={busy || !next || next === name}>
            <PencilSimple aria-hidden />
            {t("Namen ändern", "Change name")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
