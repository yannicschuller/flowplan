"use client";
// "Move into database…": the page becomes a record of a chosen database.
// The dialog says first what changes: sharing that ends, sub-pages that
// move up, and what comes along (content, files, comments, versions).
// Pages of every kind (#905): a file page's file goes into a Files
// property (FileFieldPicker: chosen, the only one, or a new one); a
// whiteboard, notebook, journal, dashboard or workflow stays a page below a
// new record. Opened from "Seitenaktionen" and by dragging a page from the
// sidebar onto a database (then with that database chosen).
import { useEffect, useState } from "react";
import { useT } from "./i18n";
import { Select } from "./select";
import { api, Modal } from "./ui";

export type FileFieldOptions = { fileFields: { id: string; name: string }[]; canAddFileField: boolean };
// What the request sends: a property, a new one, or null when the file
// cannot go anywhere in this database.
export type FileFieldValue = { fileField?: string; createFileField?: boolean } | null;

type Plan = {
  title: string;
  mode: "document" | "file" | "subpage";
  file: { name: string; mime: string } | null;
  subpages: number;
  grants: number;
  shareLinks: number;
  published: boolean;
  comments: number;
  versions: number;
  databases: ({ id: string; title: string; space: string } & Partial<FileFieldOptions>)[];
};

// The value a database's options start with.
export function initialFileField(options: FileFieldOptions | undefined): FileFieldValue {
  if (!options) return null;
  if (options.fileFields.length) return { fileField: options.fileFields[0].id };
  return options.canAddFileField ? { createFileField: true } : null;
}

// Where the file goes: a choice between several Files properties, the one
// there is, or the offer to add one (and why not, without the right).
export function FileFieldPicker({ options, value, onChange }: { options: FileFieldOptions; value: FileFieldValue; onChange: (value: FileFieldValue) => void }) {
  const t = useT();
  if (options.fileFields.length > 1)
    return (
      <label>
        {t("Dateien-Eigenschaft", "Files property")}
        <Select value={value?.fileField || ""} onChange={(e) => onChange({ fileField: e.target.value })}>
          {options.fileFields.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </Select>
      </label>
    );
  if (options.fileFields.length === 1)
    return <p className="muted small">{t(`Die Datei kommt in die Eigenschaft „${options.fileFields[0].name}“.`, `The file goes into the property “${options.fileFields[0].name}”.`)}</p>;
  if (!options.canAddFileField)
    return (
      <p className="file-field-missing" role="note">
        {t(
          "Diese Datenbank hat keine Dateien-Eigenschaft, und du darfst ihre Eigenschaften nicht ändern. Bitte jemanden, der das darf, eine anzulegen, oder wähle eine andere Datenbank.",
          "This database has no Files property, and you may not change its properties. Ask someone who may to add one, or choose another database.",
        )}
      </p>
    );
  return (
    <div className="file-field-missing" role="note">
      <p>{t("Diese Datenbank hat noch keine Dateien-Eigenschaft.", "This database has no Files property yet.")}</p>
      <label className="checkbox-label">
        <input type="checkbox" checked={!!value?.createFileField} onChange={(e) => onChange(e.target.checked ? { createFileField: true } : null)} />
        {t("Dateien-Eigenschaft anlegen", "Add a Files property")}
      </label>
    </div>
  );
}

// Files dropped on a database whose Files property is not clear (#905):
// several to choose from, or none (then add one, or why not).
export function DroppedFilesToRecords({
  count,
  database,
  options,
  onClose,
  onConfirm,
}: {
  count: number;
  database: string;
  options: FileFieldOptions;
  onClose: () => void;
  onConfirm: (choice: NonNullable<FileFieldValue>) => void;
}) {
  const t = useT();
  const [value, setValue] = useState<FileFieldValue>(() => initialFileField(options));
  const name = database || t("Ohne Titel", "Untitled");
  return (
    <Modal open onClose={onClose} title={t("Dateien als Einträge anlegen", "Create records from files")} sheet>
      <form
        className="page-to-record"
        onSubmit={(e) => {
          e.preventDefault();
          if (value) onConfirm(value);
        }}
      >
        <p>
          {count === 1
            ? t(`Die Datei wird ein Eintrag von „${name}“, mit dem Dateinamen als Titel und der Standardvorlage der Datenbank.`, `The file becomes a record of “${name}”, titled with the file name and with the database's default record template.`)
            : t(
                `Jede der ${count} Dateien wird ein Eintrag von „${name}“, mit dem Dateinamen als Titel und der Standardvorlage der Datenbank.`,
                `Each of the ${count} files becomes a record of “${name}”, titled with the file name and with the database's default record template.`,
              )}
        </p>
        <FileFieldPicker options={options} value={value} onChange={setValue} />
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={!value}>
            {t("Einträge anlegen", "Create records")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function PageToRecord({
  pageId,
  databaseId,
  onClose,
  onMoved,
  onError,
}: {
  pageId: string;
  // Chosen already (a page dropped onto a database).
  databaseId?: string;
  onClose: () => void;
  onMoved: (pageId: string, rowId: string) => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [target, setTarget] = useState("");
  const [fileField, setFileField] = useState<FileFieldValue>(null);
  const [busy, setBusy] = useState(false);
  const choose = (p: Plan, id: string) => {
    setTarget(id);
    const d = p.databases.find((x) => x.id === id);
    setFileField(d && d.fileFields ? initialFileField(d as FileFieldOptions) : null);
  };
  useEffect(() => {
    api<Plan>(`/api/pages/${pageId}/to-record`)
      .then((p) => {
        setPlan(p);
        choose(p, databaseId && p.databases.some((d) => d.id === databaseId) ? databaseId : p.databases[0]?.id || "");
      })
      .catch((e) => {
        onError((e as Error).message);
        onClose();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId]);
  const ends = plan
    ? [
        plan.grants ? t(`${plan.grants} Seitenfreigabe(n) für Personen`, `${plan.grants} page permission(s) for people`) : "",
        plan.shareLinks ? t(`${plan.shareLinks} Freigabelink(s)`, `${plan.shareLinks} share link(s)`) : "",
        plan.published ? t("die Veröffentlichung im Web", "the publication on the web") : "",
      ].filter(Boolean)
    : [];
  const chosen = plan?.databases.find((d) => d.id === target);
  // Dropped onto a database the person may not write to.
  const refused = !!plan && !!databaseId && !plan.databases.some((d) => d.id === databaseId);
  const fileBlocked = plan?.mode === "file" && !fileField;
  return (
    <Modal open onClose={onClose} title={t("In Datenbank verschieben", "Move into database")} sheet>
      {!plan ? (
        <p className="muted">{t("Wird geladen …", "Loading …")}</p>
      ) : !plan.databases.length ? (
        <p className="muted">{t("Es gibt keine Datenbank, in die du schreiben darfst.", "There is no database you may write to.")}</p>
      ) : (
        <form
          className="page-to-record"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              const r = await api<{ id: string; rowId: string }>("/api/command", {
                action: "page.toRecord",
                pageId,
                databaseId: target,
                ...(plan.mode === "file" && fileField ? fileField : {}),
              });
              onMoved(r.id, r.rowId);
            } catch (error) {
              onError((error as Error).message);
              setBusy(false);
            }
          }}
        >
          <p>
            {plan.mode === "subpage"
              ? t(
                  `„${plan.title}“ bleibt eine Seite und wird Unterseite eines neuen Eintrags der gewählten Datenbank, mit demselben Titel und Symbol. Die Standardvorlage der Datenbank wird übernommen.`,
                  `“${plan.title}” stays a page and becomes a sub-page of a new record of the chosen database, with the same title and icon. The database's default record template applies.`,
                )
              : plan.mode === "file"
                ? t(
                    `„${plan.title}“ wird ein Eintrag der gewählten Datenbank. Die Datei „${plan.file?.name ?? ""}“ kommt in eine Dateien-Eigenschaft, mit Kommentaren und ${plan.versions} Version(en). Links auf die Seite zeigen danach auf den Eintrag, die Standardvorlage der Datenbank wird übernommen.`,
                    `“${plan.title}” becomes a record of the chosen database. The file “${plan.file?.name ?? ""}” goes into a Files property, with its comments and ${plan.versions} version(s). Links to the page then point to the record, and the database's default record template applies.`,
                  )
                : t(
                    `„${plan.title}“ wird ein Eintrag der gewählten Datenbank – mit Inhalt, Dateien, Kommentaren und ${plan.versions} Version(en). Links auf die Seite zeigen danach auf den Eintrag, die Standardvorlage der Datenbank wird übernommen.`,
                    `“${plan.title}” becomes a record of the chosen database – with its content, files, comments and ${plan.versions} version(s). Links to the page then point to the record, and the database's default record template applies.`,
                  )}
          </p>
          {refused && (
            <p className="file-field-missing" role="note">
              {t("In die Datenbank, auf die du die Seite gezogen hast, darfst du nicht schreiben. Wähle eine andere.", "You may not write to the database you dropped the page on. Choose another one.")}
            </p>
          )}
          <label>
            {t("Datenbank", "Database")}
            <Select value={target} onChange={(e) => choose(plan, e.target.value)}>
              {plan.databases.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title || t("Ohne Titel", "Untitled")}
                  {d.space ? ` · ${d.space}` : ""}
                </option>
              ))}
            </Select>
          </label>
          {plan.mode === "file" && chosen?.fileFields && <FileFieldPicker options={chosen as FileFieldOptions} value={fileField} onChange={setFileField} />}
          {plan.mode !== "subpage" && plan.subpages > 0 && (
            <p className="muted small">
              {t(
                `${plan.subpages} Unterseite(n) bleiben Seiten und werden Unterseiten des Eintrags – bei einer Datenbank in einem anderen Bereich rücken sie eine Ebene nach oben.`,
                `${plan.subpages} sub-page(s) stay pages and become sub-pages of the record – with a database in another space they move up one level.`,
              )}
            </p>
          )}
          {ends.length > 0 && (
            <div className="page-to-record-ends" role="note">
              <strong>{t("Das endet:", "This ends:")}</strong> {ends.join(", ")}.{" "}
              {plan.mode === "subpage"
                ? t("Die Seite folgt danach den Rechten des Eintrags.", "The page then follows the record's permissions.")
                : t("Der Eintrag folgt den Rechten der Datenbank.", "The record follows the database's permissions.")}
            </div>
          )}
          <p className="muted small">
            {plan.mode === "subpage"
              ? t("Die Seite zieht mit ihren Unterseiten unter den Eintrag, in den Bereich der Datenbank.", "The page moves with its sub-pages below the record, into the database's space.")
              : t("Die Seite selbst kommt in den Papierkorb.", "The page itself goes to the trash.")}
          </p>
          <div className="modal-actions">
            <button type="button" className="button" onClick={onClose}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button className="button primary" disabled={busy || !target || fileBlocked}>
              {busy ? t("Wird verschoben …", "Moving …") : t("Verschieben", "Move")}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
