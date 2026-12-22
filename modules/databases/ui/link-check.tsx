"use client";
// "Links prüfen …" in a database's "…" menu (#1176): asks the server, a few
// records at a time, whether the links of the current view still work
// (modules/api/link-check.ts) and shows the result per record, by state. New
// addresses of moved links are taken over one by one or all at once; the
// state and the day of the check can go into properties
// (modules/api/link-check-write.ts). Nothing runs once the dialog is closed.
import { useCallback, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { ArrowRight, CheckCircle, LinkBreak, MagnifyingGlass, Question, Shuffle, Stop, type Icon } from "@phosphor-icons/react";
import { LINK_CHECK_BATCH, LINK_CHECK_MAX, LINK_STATES, LINK_STATE_NAMES, LINK_WRITE_BATCH, type LinkCheckAnswer, type LinkResult, type LinkState } from "@/modules/databases/link-check-states";
import { cellText } from "@/modules/shared/cell-text";
import { isCellText } from "@/modules/database-model/empty-value";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { Field, Row } from "@/modules/shared/types";
import { useT } from "@/modules/i18n/ui/i18n";
import { LinkValue } from "./link-cell";
import { windowUrl } from "./row-window";
import { Select } from "@/modules/ui/ui/select";
import { DialogFooter } from "@/modules/settings-kit/ui/settings-dialog";
import { api, Modal } from "@/modules/ui/ui/ui";
import { Button, Chip } from "@/modules/ui/ui/ui-kit";
import "@/modules/databases/ui/link-check.css";

type T = (de: string, en: string) => string;
type Link = { id: string; title: string; value: string };
const ICONS = { ok: CheckCircle, redirected: Shuffle, broken: LinkBreak, unclear: Question } satisfies Record<LinkState, Icon>;
const NEW_FIELD = "\u0000new";
const SHOWN_STEP = 100;

// What was found, in a few words.
function detail(r: LinkResult, t: T) {
  switch (r.reason) {
    case "gone":
      return t(`Seite nicht gefunden (${r.status})`, `Page not found (${r.status})`);
    case "name":
      return t("Diese Adresse gibt es nicht mehr", "This site no longer exists");
    case "login":
      return t("Anmeldung nötig", "Sign-in needed");
    case "blocked":
      return t(`Die Website lässt keine Prüfung zu (${r.status})`, `The site does not allow the check (${r.status})`);
    case "server":
      return t(`Fehler der Website (${r.status})`, `Error of the site (${r.status})`);
    case "timeout":
      return t("Keine Antwort in der Zeit", "No answer in time");
    case "connection":
      return t("Keine Verbindung", "No connection");
    case "certificate":
      return t("Zertifikat der Website ungültig", "The site's certificate is invalid");
    case "redirects":
      return t("Zu viele Weiterleitungen", "Too many redirects");
    case "internal":
      return t("Adresse in einem privaten Netz, nicht geprüft", "Address in a private network, not checked");
    case "unsupported":
      return t("Keine prüfbare Webadresse", "Not a web address that can be checked");
    default:
      return r.state === "redirected" && r.home ? t("Führt nur noch zur Startseite", "Leads only to the start page now") : "";
  }
}
// "2026-12-22" where the person is.
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
// A property an earlier check made, else none.
const byName = (fields: Field[], names: string[]) => fields.find((f) => names.some((n) => f.name.trim().toLowerCase() === n.toLowerCase()))?.id || "";

// What "rows.linkCheck" answers (modules/api/link-check-write.ts).
const written = z.object({ changed: z.number(), skipped: z.number(), stateField: z.string().optional(), dateField: z.string().optional() });
// `written`: how many of the records were sent before a batch failed (all, when none did).
type Written = z.infer<typeof written> & { written: number };
type Target = { stateField?: string | true; dateField?: string | true; date?: string };
type WrittenRow = { id: string; value: string; state?: LinkState; address?: string };
export type LinkCheckCommand = Target & { action: "rows.linkCheck"; fieldId: string; rows: WrittenRow[] };

export default function LinkCheckDialog({
  pageId,
  view,
  query,
  searchIn,
  fields,
  readOnly,
  canAddFields,
  rows,
  act,
  onClose,
}: {
  pageId: string;
  view: { id: string; name: string };
  query: string;
  searchIn: string;
  fields: Field[];
  // Properties this person may read but not change.
  readOnly: readonly string[];
  canAddFields: boolean;
  // The view's records; null: not all of them are loaded, the server lists them.
  rows: Row[] | null;
  act: (b: LinkCheckCommand) => Promise<CommandAnswer>;
  onClose: () => void;
}) {
  const t = useT();
  const linkFields = fields.filter((f) => f.type === "url");
  const [fieldId, setFieldId] = useState(linkFields[0]?.id || "");
  const field = linkFields.find((f) => f.id === fieldId);
  const [phase, setPhase] = useState<"start" | "running" | "done">("start");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [results, setResults] = useState<(LinkResult & { title: string })[]>([]);
  const [stopped, setStopped] = useState("");
  const [capped, setCapped] = useState(false);
  const [filter, setFilter] = useState<LinkState | null>(null);
  const [limit, setLimit] = useState(SHOWN_STEP);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const writable = (type: Field["type"]) => fields.filter((f) => f.type === type && !readOnly.includes(f.id));
  const [stateField, setStateField] = useState(() => byName(writable("select"), ["Link-Status", "Link status", t("Link-Status", "Link status")]));
  const [dateField, setDateField] = useState(() => byName(writable("date"), ["Link geprüft am", "Link checked on", t("Link geprüft am", "Link checked on")]));
  const abort = useRef<AbortController | null>(null);
  // Nothing runs once the dialog is closed.
  const stopOnClose = useCallback(() => () => abort.current?.abort(), []);

  // The links of the view, in its order.
  async function linksOf(url: Field, signal: AbortSignal) {
    const links: Link[] = [];
    const take = (list: readonly Pick<Row, "id" | "cells">[]) => {
      for (const row of list) {
        const value = row.cells[url.id];
        if (isCellText(value) && value.trim()) links.push({ id: row.id, title: cellText(row.cells[fields[0].id]).trim(), value: value.trim() });
      }
    };
    if (rows) take(rows);
    else
      for (let offset = 0, total = 1; offset < total && links.length <= LINK_CHECK_MAX; ) {
        const page = await api<{ total: number; rows: Pick<Row, "id" | "cells">[] }>(windowUrl(pageId, { view: view.id, query, searchIn, offset, limit: 1000 }), undefined, {}, signal);
        if (!page.rows.length) break;
        take(page.rows);
        offset += page.rows.length;
        total = page.total;
      }
    return links;
  }
  async function check() {
    if (!field) return;
    const control = new AbortController();
    abort.current = control;
    setResults([]);
    setStopped("");
    setMessage("");
    setFilter(null);
    setLimit(SHOWN_STEP);
    setCapped(false);
    setProgress(null);
    setPhase("running");
    try {
      const all = await linksOf(field, control.signal);
      const links = all.slice(0, LINK_CHECK_MAX);
      setCapped(all.length > links.length);
      const titles = new Map(links.map((l) => [l.id, l.title]));
      const queue = links.map((l) => l.id);
      setProgress({ done: 0, total: links.length });
      while (queue.length && !control.signal.aborted) {
        const answer = await api<LinkCheckAnswer>(`/api/pages/${pageId}/link-check`, { fieldId: field.id, rowIds: queue.splice(0, LINK_CHECK_BATCH) }, {}, control.signal);
        // Slow sites: once more, after the others.
        queue.push(...answer.later);
        setResults((list) => [...list, ...answer.results.map((r) => ({ ...r, title: titles.get(r.rowId) || "" }))]);
        setProgress({ done: links.length - queue.length, total: links.length });
      }
    } catch (error) {
      if (!control.signal.aborted) setStopped(error instanceof Error ? error.message : String(error));
    }
    if (control.signal.aborted) setStopped(t("Angehalten. Die übrigen Links sind nicht geprüft.", "Stopped. The remaining links are not checked."));
    setPhase("done");
  }

  const counts = useMemo(() => {
    const n = { ok: 0, redirected: 0, broken: 0, unclear: 0 } satisfies Record<LinkState, number>;
    for (const r of results) n[r.state]++;
    return n;
  }, [results]);
  const shown = useMemo(() => {
    const order = new Map(LINK_STATES.map((s, i) => [s, i]));
    return (filter ? results.filter((r) => r.state === filter) : [...results]).sort((a, b) => order.get(a.state)! - order.get(b.state)!);
  }, [results, filter]);
  // Every name unknown: more likely the server has no way out than every
  // link broken.
  const cutOff = phase === "done" && results.length > 2 && results.every((r) => r.reason === "name" || r.reason === "timeout" || r.reason === "connection" || r.reason === "internal");
  const mayTake = !!field && !readOnly.includes(field.id);
  const takeable = results.filter((r) => r.state === "redirected" && r.address && !r.home);

  async function write(extra: Target, list: WrittenRow[]): Promise<Written | null> {
    if (!field) return null;
    const sum: Written = { changed: 0, skipped: 0, written: 0 };
    let choice = extra;
    for (let i = 0; i < list.length; i += LINK_WRITE_BATCH) {
      const part = written.safeParse(await act({ action: "rows.linkCheck", fieldId: field.id, ...choice, rows: list.slice(i, i + LINK_WRITE_BATCH) })).data;
      if (!part) return i ? sum : null;
      sum.written = Math.min(list.length, i + LINK_WRITE_BATCH);
      sum.changed += part.changed;
      sum.skipped += part.skipped;
      sum.stateField = part.stateField;
      sum.dateField = part.dateField;
      // Properties made with the first records take the others as well.
      choice = { ...extra, stateField: part.stateField ?? extra.stateField, dateField: part.dateField ?? extra.dateField };
    }
    return sum;
  }
  const skippedText = (n: number) => (n ? ` ${n === 1 ? t("1 Eintrag wurde inzwischen geändert und bleibt, wie er ist.", "1 record was changed in the meantime and stays as it is.") : t(`${n} Einträge wurden inzwischen geändert und bleiben, wie sie sind.`, `${n} records were changed in the meantime and stay as they are.`)}` : "");
  async function takeOver(list: LinkResult[]) {
    setBusy(true);
    setMessage("");
    const done = await write({}, list.map((r) => ({ id: r.rowId, value: r.value, address: r.address })));
    setBusy(false);
    if (!done) return;
    const taken = new Set(list.slice(0, done.written).map((r) => r.rowId));
    // The new address answered: the link is fine now.
    if (!done.skipped) setResults((all) => all.map((r) => (taken.has(r.rowId) && r.address ? { rowId: r.rowId, title: r.title, value: r.address, state: "ok", status: r.status } : r)));
    setMessage((done.changed === 1 ? t("1 Adresse übernommen.", "1 address taken over.") : t(`${done.changed} Adressen übernommen.`, `${done.changed} addresses taken over.`)) + skippedText(done.skipped));
  }
  async function store() {
    setBusy(true);
    setMessage("");
    const choice = (value: string) => (value === NEW_FIELD ? true : value);
    const done = await write(
      { stateField: stateField ? choice(stateField) : undefined, dateField: dateField ? choice(dateField) : undefined, date: dateField ? today() : undefined },
      results.map((r) => ({ id: r.rowId, value: r.value, state: r.state })),
    );
    setBusy(false);
    if (!done) return;
    if (done.stateField) setStateField(done.stateField);
    if (done.dateField) setDateField(done.dateField);
    setMessage((done.changed === 1 ? t("In 1 Eintrag geschrieben.", "Written to 1 record.") : t(`In ${done.changed} Einträge geschrieben.`, `Written to ${done.changed} records.`)) + skippedText(done.skipped));
  }

  const fieldOptions = (type: "select" | "date", value: string, created: string) => (
    <>
      <option value="">{t("Nicht schreiben", "Do not write")}</option>
      {writable(type).map((f) => (
        <option key={f.id} value={f.id}>
          {f.name}
        </option>
      ))}
      {canAddFields && <option value={NEW_FIELD}>{created}</option>}
      {/* Made a moment ago; the view's properties follow. */}
      {value && value !== NEW_FIELD && !fields.some((f) => f.id === value) && <option value={value}>{created}</option>}
    </>
  );
  return (
    <Modal open onClose={onClose} wide title={t("Links prüfen", "Check links")} subtitle={view.name} className="link-check-dialog">
      <div className="link-check" ref={stopOnClose}>
        {phase === "start" && (
          <>
            <p className="link-check-text">
              {t(
                "Der Server ruft die Adressen dieser Ansicht einmal auf und zeigt, welche noch funktionieren. Was sich nicht sicher sagen lässt, etwa bei einer Anmeldung, heißt „Unklar“.",
                "The server asks for the addresses of this view once and shows which ones still work. What cannot be told for sure, such as behind a sign-in, is called “Unclear”.",
              )}
            </p>
            {linkFields.length > 1 && (
              <label>
                {t("Eigenschaft", "Property")}
                <Select value={fieldId} onChange={(e) => setFieldId(e.target.value)}>
                  {linkFields.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
          </>
        )}
        {phase === "running" && (
          <div className="link-check-progress" aria-live="polite">
            <p data-testid="link-check-progress">{progress ? t(`${progress.done} von ${progress.total} geprüft`, `${progress.done} of ${progress.total} checked`) : t("Links werden gesammelt …", "Collecting the links …")}</p>
            <progress max={progress?.total || 1} value={progress?.done ?? undefined} aria-label={t("Fortschritt", "Progress")} />
          </div>
        )}
        {phase === "done" && !stopped && !results.length && <p className="link-check-text">{t("In dieser Ansicht hat kein Eintrag einen Link.", "No record in this view has a link.")}</p>}
        {stopped && (
          <p className="form-error text-danger text-md wrap-anywhere" role="status">
            {stopped}
          </p>
        )}
        {capped && phase === "done" && (
          <p className="link-check-text muted">
            {t(`Geprüft werden höchstens ${LINK_CHECK_MAX} Links auf einmal. Filtere die Ansicht für die übrigen.`, `At most ${LINK_CHECK_MAX} links are checked at once. Filter the view for the others.`)}
          </p>
        )}
        {cutOff && (
          <p className="form-error text-danger text-md wrap-anywhere" role="status">
            {t("Keine einzige Adresse war erreichbar. Vielleicht kommt der Server selbst nicht ins Internet.", "Not a single address could be reached. Perhaps the server itself has no way to the internet.")}
          </p>
        )}
        {results.length > 0 && (
          <>
            <div className="link-check-filters" role="group" aria-label={t("Nach Ergebnis filtern", "Filter by result")}>
              <Chip pressed={filter === null} onClick={() => setFilter(null)}>
                {t("Alle", "All")} {results.length}
              </Chip>
              {LINK_STATES.map((s) => {
                const StateIcon = ICONS[s];
                return (
                  <Chip key={s} icon={<StateIcon size={14} aria-hidden="true" />} pressed={filter === s} disabled={!counts[s]} onClick={() => setFilter(s)}>
                    {t(...LINK_STATE_NAMES[s])} {counts[s]}
                  </Chip>
                );
              })}
            </div>
            {phase === "done" && mayTake && takeable.length > 1 && filter !== "ok" && filter !== "broken" && filter !== "unclear" && (
              <div className="link-check-all">
                <span className="muted">{t("Dauerhaft umgeleitete Links können ihre neue Adresse übernehmen.", "Links that moved for good can take over their new address.")}</span>
                <Button size="sm" disabled={busy} onClick={async () => { await takeOver(takeable); }}>
                  {t(`Alle ${takeable.length} übernehmen`, `Take over all ${takeable.length}`)}
                </Button>
              </div>
            )}
            <ul className="link-check-list">
              {shown.slice(0, limit).map((r) => {
                const StateIcon = ICONS[r.state];
                const text = detail(r, t);
                return (
                  <li key={r.rowId} data-state={r.state}>
                    <StateIcon className="link-check-icon" size={18} role="img" aria-label={t(...LINK_STATE_NAMES[r.state])} />
                    <div className="link-check-body">
                      <strong>{r.title || t("Ohne Titel", "Untitled")}</strong>
                      <span className="link-check-address">
                        <LinkValue type="url" value={r.value} />
                        {r.address && (
                          <span className="link-check-new">
                            <ArrowRight size={12} role="img" aria-label={t("jetzt", "now")} />
                            <LinkValue type="url" value={r.address} />
                          </span>
                        )}
                      </span>
                      {text && <small className="muted">{text}</small>}
                    </div>
                    {r.address && mayTake && phase === "done" && (
                      <Button size="sm" disabled={busy} onClick={async () => { await takeOver([r]); }} aria-label={t(`Neue Adresse für „${r.title}“ übernehmen`, `Take over the new address for “${r.title}”`)}>
                        {t("Übernehmen", "Take over")}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
            {shown.length > limit && (
              <Button variant="ghost" onClick={() => setLimit(limit + SHOWN_STEP)}>
                {t(`Weitere anzeigen (${shown.length - limit})`, `Show more (${shown.length - limit})`)}
              </Button>
            )}
          </>
        )}
        {phase === "done" && results.length > 0 && (canAddFields || writable("select").length > 0 || writable("date").length > 0) && (
          <fieldset className="link-check-store">
            <legend>{t("Ergebnis in Eigenschaften schreiben", "Write the result into properties")}</legend>
            <label>
              {t("Ergebnis", "Result")}
              <Select value={stateField} onChange={(e) => setStateField(e.target.value)}>
                {fieldOptions("select", stateField, t("Neue Eigenschaft „Link-Status“", "New property “Link status”"))}
              </Select>
            </label>
            <label>
              {t("Datum der Prüfung", "Date of the check")}
              <Select value={dateField} onChange={(e) => setDateField(e.target.value)}>
                {fieldOptions("date", dateField, t("Neue Eigenschaft „Link geprüft am“", "New property “Link checked on”"))}
              </Select>
            </label>
            <Button disabled={busy || (!stateField && !dateField)} onClick={async () => { await store(); }}>
              {t("Schreiben", "Write")}
            </Button>
          </fieldset>
        )}
        <p className="link-check-message" role="status">
          {message}
        </p>
      </div>
      <DialogFooter>
        {phase === "running" ? (
          <Button variant="danger" icon={<Stop size={16} />} onClick={() => abort.current?.abort()}>
            {t("Anhalten", "Stop")}
          </Button>
        ) : (
          <>
            <Button onClick={onClose}>{phase === "done" ? t("Schließen", "Close") : t("Abbrechen", "Cancel")}</Button>
            <Button variant={phase === "start" ? "primary" : "secondary"} icon={<MagnifyingGlass size={16} />} disabled={!field || busy} onClick={async () => { await check(); }}>
              {phase === "start" ? t("Links prüfen", "Check links") : t("Erneut prüfen", "Check again")}
            </Button>
          </>
        )}
      </DialogFooter>
    </Modal>
  );
}
