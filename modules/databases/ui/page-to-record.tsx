"use client";
// "Move into database…": the page becomes a record of a chosen database.
// The dialog says first what changes: sharing that ends, sub-pages that
// move up, and what comes along (content, files, comments, versions).
// Pages of every kind (#905): a file page's file goes into a Files
// property (FileFieldPicker: chosen, the only one, or a new one), and a
// picture, PDF or other file the page showed stays in the record's
// document too (#930); a
// whiteboard, notebook, journal, dashboard or workflow stays a page below a
// new record. Opened from "Seitenaktionen" and by dragging a page from the
// sidebar onto a database (then with that database chosen). Several
// selected pages at once (#926): PagesToRecords below. Both show which
// property values the chosen database takes (#1098, PropertyValues).
import { databaseError, validationError } from "./database-action";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useEffectEvent, useRef, useState } from "react";
import { flushOpenDocuments } from "@/modules/document-model/document-flush";
import { hasPendingUploads } from "@/modules/ui/offline-pending";
import { serverMessage } from "@/modules/i18n/server-message";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { api, Modal, offlineNotice } from "@/modules/ui/ui/ui";

export type FileFieldOptions = { fileFields: { id: string; name: string }[]; canAddFileField: boolean };
// What the request sends: a property, a new one, or null when the file
// cannot go anywhere in this database.
export type FileFieldValue = { fileField?: string; createFileField?: boolean } | null;

type Plan = {
  title: string;
  workspaceId?: string;
  mode: "document" | "file" | "subpage";
  // `shown`: the record's document shows the file too (#930).
  file: { name: string; mime: string; shown?: boolean } | null;
  subpages: number;
  grants: number;
  shareLinks: number;
  published: boolean;
  comments: number;
  versions: number;
  databases: ({ id: string; title: string; space: string } & Partial<FileFieldOptions>)[];
};

function fileOptions(database: Plan["databases"][number]): FileFieldOptions {
  return { fileFields: database.fileFields ?? [], canAddFileField: !!database.canAddFileField };
}

// Which property values the chosen database takes (#1098): the page's
// properties and the list "In Seite umwandeln" left at the top of its
// text, matched by name. What does not fit stays as a list "Weitere
// Eigenschaften" at the top of the record's text (or on a page that stays
// a page).
type ValuesPreview = { matched: { name: string; field: string }[]; unmatched: { name: string }[] };
function PropertyValues({ workspaceId, pageIds, databaseId, staysPage }: { workspaceId: string; pageIds: string[]; databaseId: string; staysPage: boolean }) {
  const t = useT();
  const [preview, setPreview] = useState<{ key: string; values: ValuesPreview } | null>(null);
  const key = `${databaseId}:${pageIds.join(",")}`;
  // Asked again only when the database or the pages change (`key`), not
  // for a new array of the same pages.
  const load = useEffectEvent((forKey: string, live: () => boolean) => {
    const show = (values: ValuesPreview) => {
      if (live()) setPreview({ key: forKey, values });
    };
    api<{ properties?: ValuesPreview }>("/api/command", { action: "pages.toRecordsPlan", workspaceId, pageIds, databaseId })
      .then((p) => show(p.properties ?? { matched: [], unmatched: [] }))
      .catch(() => show({ matched: [], unmatched: [] }));
  });
  useSubscription(() => {
    let live = !!databaseId;
    if (live) load(key, () => live);
    return () => {
      live = false;
    };
  }, [key, databaseId]);
  const values = preview?.key === key ? preview.values : null;
  if (!values || (!values.matched.length && !values.unmatched.length)) return null;
  const names = (list: string[]) => list.join(", ");
  return (
    <div className="page-to-record-values" role="note">
      <p>
        <strong>
          {t(
            `${values.matched.length} Eigenschaft(en) werden übernommen, ${values.unmatched.length} passen nicht.`,
            `${values.matched.length} property value(s) come along, ${values.unmatched.length} don't fit.`,
          )}
        </strong>
      </p>
      <ul className="page-to-record-summary">
        {values.matched.length > 0 && (
          <li>
            {t("Übernommen:", "Coming along:")} {names(values.matched.map((m) => (m.name.trim().toLocaleLowerCase() === m.field.trim().toLocaleLowerCase() ? m.name : `${m.name} → ${m.field}`)))}
          </li>
        )}
        {values.unmatched.length > 0 && (
          <li>
            {t("Passen nicht:", "Don't fit:")} {names(values.unmatched.map((u) => u.name))}.{" "}
            {staysPage
              ? t("Sie bleiben Eigenschaften der Seite.", "They stay properties of the page.")
              : t(
                  "Sie bleiben als Liste „Weitere Eigenschaften“ oben im Text des Eintrags erhalten.",
                  "They stay as a list “Other properties” at the top of the record's text.",
                )}
          </li>
        )}
      </ul>
    </div>
  );
}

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
      <p className="file-field-missing m-[theme(--spacing-fixed-4)_0_theme(--spacing-fixed-12)] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [font-size:var(--text-md)]" role="note">
        {t(
          "Diese Datenbank hat keine Dateien-Eigenschaft, und du darfst ihre Eigenschaften nicht ändern. Bitte jemanden, der das darf, eine zu erstellen, oder wähle eine andere Datenbank.",
          "This database has no Files property, and you may not change its properties. Ask someone who may to add one, or choose another database.",
        )}
      </p>
    );
  return (
    <div className="file-field-missing m-[theme(--spacing-fixed-4)_0_theme(--spacing-fixed-12)] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [font-size:var(--text-md)]" role="note">
      <p>{t("Diese Datenbank hat noch keine Dateien-Eigenschaft.", "This database has no Files property yet.")}</p>
      <label className="checkbox-label">
        <input type="checkbox" checked={!!value?.createFileField} onChange={(e) => onChange(e.target.checked ? { createFileField: true } : null)} />
        {t("Dateien-Eigenschaft erstellen", "Add a Files property")}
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
    <Modal open onClose={onClose} title={t("Dateien als Einträge erstellen", "Create records from files")} sheet>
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
            {t("Einträge erstellen", "Create records")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// Conversion copies the server document and trashes its original page.
async function flushBeforeMove(pageIds: string[], t: ReturnType<typeof useT>) {
  if (!navigator.onLine) throw new Error(offlineNotice());
  if (pageIds.some(hasPendingUploads))
    throw new Error(t("Bitte warte, bis die Anhänge hochgeladen sind.", "Please wait until the attachments are uploaded."));
  await flushOpenDocuments(pageIds);
}

export function PageToRecord(props: Parameters<typeof PageToRecordBody>[0]) {
  return <PageToRecordBody key={JSON.stringify([props.pageId, props.databaseId])} {...props} />;
}

function PageToRecordBody({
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
  const submitting = useRef<AbortController | null>(null);
  const choose = (p: Plan, id: string) => {
    setTarget(id);
    const d = p.databases.find((x) => x.id === id);
    setFileField(d && d.fileFields ? initialFileField(fileOptions(d)) : null);
  };
  const loadPlan = useEffectEvent((controller: AbortController) => {
    api<Plan>(`/api/pages/${pageId}/to-record`, undefined, {}, controller.signal)
      .then((p) => {
        if (controller.signal.aborted) return;
        setPlan(p);
        choose(p, databaseId && p.databases.some((d) => d.id === databaseId) ? databaseId : p.databases[0]?.id || "");
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        onError(databaseError(e));
        onClose();
      });
  });
  useSubscription(() => {
    const controller = new AbortController();
    loadPlan(controller);
    return () => {
      controller.abort();
      submitting.current?.abort();
      submitting.current = null;
    };
  }, []);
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
    <Modal open onClose={() => !submitting.current && onClose()} title={t("In Datenbank verschieben", "Move into database")} sheet>
      {!plan ? (
        <p className="muted">{t("Wird geladen …", "Loading …")}</p>
      ) : !plan.databases.length ? (
        <p className="muted">{t("Es gibt keine Datenbank, in die du schreiben darfst.", "There is no database you may write to.")}</p>
      ) : (
        <form
          className="page-to-record"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!chosen || fileBlocked || submitting.current) return;
            const request = new AbortController();
            submitting.current = request;
            setBusy(true);
            let validating = true;
            try {
              await flushBeforeMove([pageId], t);
              if (request.signal.aborted) return;
              validating = false;
              const r = await api<{ id: string; rowId: string }>("/api/command", {
                action: "page.toRecord",
                pageId,
                databaseId: target,
                ...(plan.mode === "file" && fileField),
              });
              if (!request.signal.aborted) onMoved(r.id, r.rowId);
            } catch (error) {
              if (request.signal.aborted) return;
              submitting.current = null;
              setBusy(false);
              onError(validating ? validationError(error) : databaseError(error));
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
                ? plan.file?.shown
                  ? t(
                      `„${plan.title}“ wird ein Eintrag der gewählten Datenbank. Die Datei „${plan.file.name}“ kommt in eine Dateien-Eigenschaft und bleibt oben im Dokument des Eintrags zu sehen, mit Kommentaren und ${plan.versions} Version(en). Links auf die Seite zeigen danach auf den Eintrag, die Standardvorlage der Datenbank wird übernommen.`,
                      `“${plan.title}” becomes a record of the chosen database. The file “${plan.file.name}” goes into a Files property and still shows at the top of the record's document, with its comments and ${plan.versions} version(s). Links to the page then point to the record, and the database's default record template applies.`,
                    )
                  : t(
                      `„${plan.title}“ wird ein Eintrag der gewählten Datenbank. Die Datei „${plan.file?.name ?? ""}“ kommt in eine Dateien-Eigenschaft, mit Kommentaren und ${plan.versions} Version(en). Links auf die Seite zeigen danach auf den Eintrag, die Standardvorlage der Datenbank wird übernommen.`,
                      `“${plan.title}” becomes a record of the chosen database. The file “${plan.file?.name ?? ""}” goes into a Files property, with its comments and ${plan.versions} version(s). Links to the page then point to the record, and the database's default record template applies.`,
                    )
                : t(
                    `„${plan.title}“ wird ein Eintrag der gewählten Datenbank – mit Inhalt, Dateien, Kommentaren und ${plan.versions} Version(en). Links auf die Seite zeigen danach auf den Eintrag, die Standardvorlage der Datenbank wird übernommen.`,
                    `“${plan.title}” becomes a record of the chosen database – with its content, files, comments and ${plan.versions} version(s). Links to the page then point to the record, and the database's default record template applies.`,
                  )}
          </p>
          {refused && (
            <p className="file-field-missing m-[theme(--spacing-fixed-4)_0_theme(--spacing-fixed-12)] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [font-size:var(--text-md)]" role="note">
              {t("In die Datenbank, auf die du die Seite gezogen hast, darfst du nicht schreiben. Wähle eine andere.", "You may not write to the database you dropped the page on. Choose another one.")}
            </p>
          )}
          <label>
            {t("Datenbank", "Database")}
            <Select disabled={busy} value={target} onChange={(e) => choose(plan, e.target.value)}>
              {plan.databases.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title || t("Ohne Titel", "Untitled")}
                  {d.space ? ` · ${d.space}` : ""}
                </option>
              ))}
            </Select>
          </label>
          {plan.mode === "file" && chosen?.fileFields && <FileFieldPicker options={fileOptions(chosen)} value={fileField} onChange={setFileField} />}
          {plan.workspaceId && target && <PropertyValues workspaceId={plan.workspaceId} pageIds={[pageId]} databaseId={target} staysPage={plan.mode === "subpage"} />}
          {plan.mode !== "subpage" && plan.subpages > 0 && (
            <p className="muted small">
              {t(
                `${plan.subpages} Unterseite(n) bleiben Seiten und werden Unterseiten des Eintrags – bei einer Datenbank in einem anderen Bereich rücken sie eine Ebene nach oben.`,
                `${plan.subpages} sub-page(s) stay pages and become sub-pages of the record – with a database in another space they move up one level.`,
              )}
            </p>
          )}
          {ends.length > 0 && (
            <div className="page-to-record-ends m-[theme(--spacing-fixed-4)_0_theme(--spacing-fixed-12)] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [font-size:var(--text-md)]" role="note">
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
            <button type="button" className="button" disabled={busy} onClick={onClose}>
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

// Several pages (#926): what pages.toRecordsPlan answers.
type PagesPlan = {
  pages: (Omit<Plan, "databases"> & { id: string; kind: string })[];
  refused: { id: string; title: string | null; status: number; reason: string }[];
  databases: Plan["databases"];
};
export type PagesMoved = { id: string; records: { pageId: string; rowId: string }[]; skipped: { pageId: string; reason: string }[] };

// "Move into database" for several selected pages (#926): one confirmation
// that sums up what changes for all of them (sharing that ends, published
// pages, sub-pages, file pages and their Files property, pages of other
// kinds that stay a page below a new record) and names the pages that
// cannot go; those are skipped, the others are moved.
export function PagesToRecords(props: Parameters<typeof PagesToRecordsBody>[0]) {
  return <PagesToRecordsBody key={JSON.stringify([props.workspaceId, props.pageIds, props.databaseId])} {...props} />;
}

function PagesToRecordsBody({
  workspaceId,
  pageIds,
  databaseId,
  titleOf,
  onClose,
  onMoved,
  onError,
}: {
  workspaceId: string;
  pageIds: string[];
  // Chosen already (pages dropped onto a database, or the move dialog).
  databaseId?: string;
  // The title of a page the server does not name.
  titleOf: (pageId: string) => string;
  onClose: () => void;
  onMoved: (moved: PagesMoved) => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [plan, setPlan] = useState<PagesPlan | null>(null);
  const [target, setTarget] = useState("");
  const [fileField, setFileField] = useState<FileFieldValue>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef<AbortController | null>(null);
  const choose = (p: PagesPlan, id: string) => {
    setTarget(id);
    const d = p.databases.find((x) => x.id === id);
    setFileField(d && d.fileFields ? initialFileField(fileOptions(d)) : null);
  };
  const loadPlan = useEffectEvent((controller: AbortController) => {
    api<PagesPlan>("/api/command", { action: "pages.toRecordsPlan", workspaceId, pageIds }, {}, controller.signal)
      .then((p) => {
        if (controller.signal.aborted) return;
        setPlan(p);
        choose(p, databaseId && p.databases.some((d) => d.id === databaseId) ? databaseId : p.databases[0]?.id || "");
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        onError(databaseError(e));
        onClose();
      });
  });
  useSubscription(() => {
    const controller = new AbortController();
    loadPlan(controller);
    return () => {
      controller.abort();
      submitting.current?.abort();
      submitting.current = null;
    };
  }, []);
  const sum = (key: "subpages" | "grants" | "shareLinks") => plan?.pages.reduce((n, p) => n + p[key], 0) ?? 0;
  const of = (mode: Plan["mode"]) => plan?.pages.filter((p) => p.mode === mode).length ?? 0;
  const documents = of("document"),
    files = of("file"),
    shown = plan?.pages.filter((p) => p.mode === "file" && p.file?.shown).length ?? 0,
    others = of("subpage"),
    subpages = sum("subpages"),
    grants = sum("grants"),
    shareLinks = sum("shareLinks"),
    published = plan?.pages.filter((p) => p.published).length ?? 0;
  const ends = [
    grants ? t(`${grants} Seitenfreigabe(n) für Personen`, `${grants} page permission(s) for people`) : "",
    shareLinks ? t(`${shareLinks} Freigabelink(s)`, `${shareLinks} share link(s)`) : "",
    published ? t(`die Veröffentlichung im Web von ${published} Seite(n)`, `the publication on the web of ${published} page(s)`) : "",
  ].filter(Boolean);
  const chosen = plan?.databases.find((d) => d.id === target);
  const refusedTarget = !!plan && !!databaseId && !plan.databases.some((d) => d.id === databaseId);
  const count = plan?.pages.length ?? 0;
  return (
    <Modal open onClose={() => !submitting.current && onClose()} title={t("In Datenbank verschieben", "Move into database")} sheet>
      {!plan ? (
        <p className="muted">{t("Wird geladen …", "Loading …")}</p>
      ) : !plan.databases.length ? (
        <p className="muted">{t("Es gibt keine Datenbank, in die du schreiben darfst.", "There is no database you may write to.")}</p>
      ) : (
        <form
          className="page-to-record"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!chosen || !count || submitting.current) return;
            const request = new AbortController();
            submitting.current = request;
            setBusy(true);
            let validating = true;
            try {
              const selected = plan.pages.map((p) => p.id);
              await flushBeforeMove(selected, t);
              if (request.signal.aborted) return;
              validating = false;
              const moved = await api<PagesMoved>("/api/command", {
                action: "pages.toRecords",
                workspaceId,
                pageIds: selected,
                databaseId: target,
                ...(!!files && fileField),
              });
              if (!request.signal.aborted) onMoved(moved);
            } catch (error) {
              if (request.signal.aborted) return;
              submitting.current = null;
              setBusy(false);
              onError(validating ? validationError(error) : databaseError(error));
            }
          }}
        >
          <p>
            {t(
              `${count} Seite(n) kommen in die gewählte Datenbank. Links auf sie zeigen danach auf die Einträge, die Standardvorlage der Datenbank wird übernommen.`,
              `${count} page(s) go into the chosen database. Links to them then point to the records, and the database's default record template applies.`,
            )}
          </p>
          <ul className="page-to-record-summary display-grid gap-fixed-4">
            {documents > 0 && (
              <li>
                {t(
                  `${documents} Dokument(e) werden Einträge – mit Inhalt, Dateien, Kommentaren und Versionen.`,
                  `${documents} document(s) become records – with their content, files, comments and versions.`,
                )}
              </li>
            )}
            {files > 0 && (
              <li>
                {t(
                  `${files} Datei-Seite(n) werden Einträge, ihre Datei kommt in eine Dateien-Eigenschaft.`,
                  `${files} file page(s) become records, their file goes into a Files property.`,
                )}{" "}
                {shown > 0 &&
                  t(
                    `Bilder, PDFs und andere angezeigte Dateien (${shown}) bleiben zusätzlich oben im Dokument des Eintrags zu sehen.`,
                    `Pictures, PDFs and other shown files (${shown}) also stay visible at the top of the record's document.`,
                  )}
              </li>
            )}
            {others > 0 && (
              <li>
                {t(
                  `${others} Seite(n) anderer Art (Whiteboard, Notizbuch, Journal, Dashboard, Workflow) bleiben Seiten, jede unter einem neuen Eintrag mit ihrem Titel und Symbol.`,
                  `${others} page(s) of another kind (whiteboard, notebook, journal, dashboard, workflow) stay pages, each below a new record with its title and icon.`,
                )}
              </li>
            )}
            {subpages > 0 && (
              <li>
                {t(
                  `${subpages} Unterseite(n) bleiben Seiten und werden Unterseiten der Einträge – bei einer Datenbank in einem anderen Bereich rücken die Unterseiten von Dokumenten und Datei-Seiten eine Ebene nach oben.`,
                  `${subpages} sub-page(s) stay pages and become sub-pages of the records – with a database in another space the sub-pages of documents and file pages move up one level.`,
                )}
              </li>
            )}
          </ul>
          {refusedTarget && (
            <p className="file-field-missing m-[theme(--spacing-fixed-4)_0_theme(--spacing-fixed-12)] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [font-size:var(--text-md)]" role="note">
              {t("In die Datenbank, auf die du die Seiten gezogen hast, darfst du nicht schreiben. Wähle eine andere.", "You may not write to the database you dropped the pages on. Choose another one.")}
            </p>
          )}
          <label>
            {t("Datenbank", "Database")}
            <Select disabled={busy} value={target} onChange={(e) => choose(plan, e.target.value)}>
              {plan.databases.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title || t("Ohne Titel", "Untitled")}
                  {d.space ? ` · ${d.space}` : ""}
                </option>
              ))}
            </Select>
          </label>
          {files > 0 && chosen?.fileFields && <FileFieldPicker options={fileOptions(chosen)} value={fileField} onChange={setFileField} />}
          {target && count > 0 && <PropertyValues workspaceId={workspaceId} pageIds={plan.pages.map((p) => p.id)} databaseId={target} staysPage={others === count} />}
          {files > 0 && chosen?.fileFields && !fileField && (
            <p className="muted small">{t("Ohne Dateien-Eigenschaft werden die Datei-Seiten übersprungen.", "Without a Files property the file pages are skipped.")}</p>
          )}
          {ends.length > 0 && (
            <div className="page-to-record-ends m-[theme(--spacing-fixed-4)_0_theme(--spacing-fixed-12)] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [font-size:var(--text-md)]" role="note">
              <strong>{t("Das endet:", "This ends:")}</strong> {ends.join(", ")}.{" "}
              {t("Die Einträge folgen den Rechten der Datenbank.", "The records follow the database's permissions.")}
            </div>
          )}
          {plan.refused.length > 0 && (
            <div className="page-to-record-ends m-[theme(--spacing-fixed-4)_0_theme(--spacing-fixed-12)] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [font-size:var(--text-md)]" role="note">
              <strong>{t(`${plan.refused.length} Seite(n) werden übersprungen:`, `${plan.refused.length} page(s) are skipped:`)}</strong>
              <ul className="page-to-record-summary display-grid gap-fixed-4">
                {plan.refused.map((r) => (
                  <li key={r.id}>
                    {r.title || titleOf(r.id) || t("Ohne Titel", "Untitled")}: {serverMessage(r.reason)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {documents + files > 0 && <p className="muted small">{t("Dokumente und Datei-Seiten kommen danach in den Papierkorb.", "Documents and file pages then go to the trash.")}</p>}
          <div className="modal-actions">
            <button type="button" className="button" disabled={busy} onClick={onClose}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button className="button primary" disabled={busy || !target || !count}>
              {busy ? t("Wird verschoben …", "Moving …") : t(`${count} Seite(n) verschieben`, `Move ${count} page(s)`)}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
