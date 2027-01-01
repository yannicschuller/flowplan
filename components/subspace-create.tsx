"use client";
// "Unterbereich hinzufügen" (#818): a sub-space in `parent`, with the
// parent's access or rights of its own (then only the creator until people
// or groups are added in its settings). Loaded when opened.
import { useState } from "react";
import { useT } from "./i18n";
import { Modal } from "./ui";

export default function SubspaceCreate({
  parent,
  onCreate,
  onClose,
}: {
  parent: { id: string; name: string };
  onCreate: (input: { name: string; private: boolean }) => Promise<boolean>;
  onClose: () => void;
}) {
  const t = useT();
  const [name, setName] = useState(""),
    [own, setOwn] = useState(false),
    [busy, setBusy] = useState(false);
  return (
    <Modal sheet open onClose={() => !busy && onClose()} title={t("Unterbereich hinzufügen", "Add sub-space")}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            if (await onCreate({ name: name.trim(), private: own })) onClose();
          } finally {
            setBusy(false);
          }
        }}
      >
        <p className="muted">{t(`In ${parent.name}`, `In ${parent.name}`)}</p>
        <label>
          {t("Name", "Name")}
          <input autoFocus required maxLength={500} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <fieldset className="subspace-access-choice">
          <legend>{t("Wer hat Zugriff?", "Who has access?")}</legend>
          <label className={`subspace-access-option${!own ? " chosen" : ""}`}>
            <input type="radio" name="subspace-access" checked={!own} onChange={() => setOwn(false)} />
            <span>
              <strong>{t(`Wie „${parent.name}“`, `Like “${parent.name}”`)}</strong>
              <small>{t("Alle, die den übergeordneten Bereich sehen – Änderungen dort gelten auch hier", "Everyone who sees the parent space – changes there apply here too")}</small>
            </span>
          </label>
          <label className={`subspace-access-option${own ? " chosen" : ""}`}>
            <input type="radio" name="subspace-access" checked={own} onChange={() => setOwn(true)} />
            <span>
              <strong>{t("Eigene Rechte", "Separate access")}</strong>
              <small>{t("Nur du und wen du in den Einstellungen hinzufügst – auch wer den übergeordneten Bereich sieht, sieht ihn sonst nicht", "Only you and whoever you add in its settings – even someone who sees the parent space does not see it otherwise")}</small>
            </span>
          </label>
        </fieldset>
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose} disabled={busy}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={busy || !name.trim()}>
            {t("Unterbereich erstellen", "Create sub-space")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
