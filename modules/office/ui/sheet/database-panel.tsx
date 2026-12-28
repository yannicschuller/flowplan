"use client";
// Choosing a Flowplan database and the view whose columns and records are
// written into the sheet.
import { useCallback, useContext, useMemo, useState } from "react";
import type { View, Field as Property } from "@/modules/shared/types";
import { confirmAsk } from "@/modules/ui/ui/confirm-dialog";
import type { PageRef } from "@/modules/database-model/database-labels";
import { DatabaseLabelsContext, DatabaseOptions, useDatabaseGroups } from "@/modules/database-model/ui/database-picker";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { fetchExport } from "@/modules/document-model/ui/export-fetch";
import { useT } from "@/modules/i18n/ui/i18n";
import { windowUrl } from "@/modules/databases/ui/row-window";
import { Select } from "@/modules/ui/ui/select";
import { api, showNotice } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { Button } from "@/modules/ui/ui/ui-kit";
import { columnsOf, insert, MOST_ROWS, occupied, placeFor, table } from "./database";
import { areaName } from "./refs";
import { Field, Panel } from "./panel";
import type { SheetView } from "./view";

type Schema = { id: string; fields: Property[]; views: View[] };
// Views that are not a list of records.
const OTHER: View["type"][] = ["form", "flowlet"];

type Answer = { database?: { fields: Property[]; views: View[] }; encrypted?: unknown };
// The workspace's pages come here as they are, although only their names are promised.
const isDatabase = (page: PageRef) => "kind" in page && page.kind === "database";

export function DatabasePanel({ view, close }: { view: SheetView; close: () => void }) {
  const t = useT();
  const { pages } = useContext(DatabaseLabelsContext);
  const databases = useMemo(() => pages.filter(isDatabase), [pages]),
    groups = useDatabaseGroups(databases);
  const [id, setId] = useState(""),
    [schema, setSchema] = useState<Schema | null>(null),
    [viewId, setViewId] = useState(""),
    [problem, setProblem] = useState(""),
    [busy, setBusy] = useState(false);
  const load = useCallback(async (signal: AbortSignal) => (id ? api<Answer>(`/api/pages/${id}?rows=window`, undefined, {}, signal) : null), [id]);
  useAbortableTask(load, {
    onSuccess(answer) {
      if (!answer?.database) return;
      const { database, encrypted } = answer;
      // The server can't read those, and a file would hold them in the open.
      if (encrypted) return setProblem(t("Datenbanken aus Ende-zu-Ende-verschlüsselten Bereichen lassen sich nicht einfügen.", "Databases of end-to-end encrypted spaces can't be inserted."));
      const views = database.views.filter((one) => !OTHER.includes(one.type));
      setSchema({ id, fields: database.fields, views });
      setViewId((views.find((one) => one.default) ?? views[0])?.id ?? "");
    },
    onError: (error) => setProblem(error.message),
  });
  const chosen = schema?.id === id ? schema : null;
  const from = chosen?.views.find((one) => one.id === viewId);
  const put = async () => {
    if (!chosen || !from || busy) return;
    // Where it goes is where the person is now, whatever they do meanwhile.
    const { s, r, c } = view.selection();
    const count = (n: number) => n.toLocaleString(LOCALE_TAG);
    setBusy(true);
    setProblem("");
    try {
      const fields = columnsOf(from, chosen.fields);
      const answer = await fetchExport(windowUrl(chosen.id, { view: from.id, csv: fields.map((f) => f.id) }));
      const { columns, rows, total } = table(await answer.text(), fields, view.language);
      const a = placeFor(r, c, columns.length, rows);
      if (!a) return setProblem(t("Dafür ist unter oder neben dieser Zelle zu wenig Platz.", "There is not enough room below or beside this cell."));
      if (view.readOnly || view.book.index(s) < 0) return;
      if (
        occupied(view, s, a) &&
        !(await confirmAsk(t(`In ${areaName(a)} steht schon etwas. Mit der Datenbank überschreiben?`, `There is something in ${areaName(a)} already. Overwrite it with the database?`), t("Überschreiben", "Overwrite")))
      )
        return;
      if (view.readOnly || view.book.index(s) < 0) return;
      insert(view, s, a, columns);
      view.go(s, a);
      if (rows < total) showNotice(t(`Eingefügt sind die ersten ${count(rows)} von ${count(total)} Datensätzen.`, `The first ${count(rows)} of ${count(total)} records were inserted.`));
      close();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel
      title={t("K-Note-Datenbank einfügen", "Insert K-Note database")}
      close={close}
      foot={
        <Button variant="primary" disabled={!from || busy} onClick={() => put().catch(console.error)}>
          {busy ? t("Wird eingefügt …", "Inserting …") : t("Einfügen", "Insert")}
        </Button>
      }
    >
      <form className="sheet-form" onSubmit={(event) => {
          event.preventDefault();
          put().catch(console.error);
        }}>
        {databases.length ? (
          <Field label={t("Datenbank", "Database")} wrong={problem}>
            <Select
              value={id}
              onChange={(event) => {
                setProblem("");
                setId(event.target.value);
              }}
            >
              {!id && <option value="">{t("Datenbank wählen", "Choose a database")}</option>}
              <DatabaseOptions groups={groups} selected={id} />
            </Select>
          </Field>
        ) : (
          <p className="sheet-panel-text">{t("Du hast noch keine Datenbank in diesem Arbeitsbereich.", "You have no database in this workspace yet.")}</p>
        )}
        {chosen && (
          <Field label={t("Ansicht", "View")} hint={t("Ihre Spalten, Filter und Sortierung gelten.", "Its columns, filters and sorting apply.")}>
            <Select value={viewId} onChange={(event) => setViewId(event.target.value)}>
              {chosen.views.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <p className="sheet-panel-text">
          {t(
            `Die Datensätze stehen dann ab der gewählten Zelle in der Tabelle, höchstens ${MOST_ROWS.toLocaleString(LOCALE_TAG)}. Spätere Änderungen in der Datenbank kommen nicht nach. Alle, die diese Datei öffnen dürfen, sehen die Werte.`,
            `The records are then in the sheet from the chosen cell on, ${MOST_ROWS.toLocaleString(LOCALE_TAG)} at most. Later changes in the database do not follow. Everyone who may open this file sees the values.`,
          )}
        </p>
      </form>
    </Panel>
  );
}
