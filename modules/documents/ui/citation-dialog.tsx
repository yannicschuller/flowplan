"use client";
// "/zitat": choose a work from the workspace's bibliography, resolve a DOI
// or import BibTeX / CSL-JSON (e.g. a Zotero export) – then cite it.
import { documentError, documentFailed, useDocumentScope } from "./document-action";
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { useState } from "react";
import { Books, MagnifyingGlass, UploadSimple } from "@phosphor-icons/react";
import { Modal, api } from "@/modules/ui/ui/ui";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { textLocale } from "@/modules/i18n/i18n";
import { bibtexPlaceholder, inlineCitation, normalizeDoi, referenceText, type CslItem } from "@/modules/document-model/citations";

const NO_ITEMS: CslItem[] = [];

export function CitationDialog(props: Parameters<typeof CitationForm>[0]) {
  return <CitationForm key={props.workspaceId} {...props} />;
}

function CitationForm({
  open,
  workspaceId,
  onClose,
  onCloseAutoFocus,
  onInsert,
  onError,
}: {
  open: boolean;
  workspaceId: string;
  onClose: () => void;
  // Where the focus goes after closing (the editor's caret).
  onCloseAutoFocus?: (event: Event) => void;
  onInsert: (item: CslItem, locator: string) => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [revision, setRevision] = useState(0),
    [query, setQuery] = useState(""),
    [locator, setLocator] = useState(""),
    [busy, setBusy] = useState(false),
    [importing, setImporting] = useState(false),
    [bibtex, setBibtex] = useState(""),
    [status, setStatus] = useState("");
  const active = useDocumentScope(open ? workspaceId : "");
  const bibliography = usePanelQuery(["citations", workspaceId, revision, open], async (signal) => {
    try {
      return await api<{ items: CslItem[] }>(`/api/citations?workspace=${workspaceId}`, undefined, {}, signal);
    } catch (error) {
      if (!signal.aborted) onError(documentError(error));
      throw error;
    }
  }, open);
  const items = bibliography.data?.items ?? NO_ITEMS;
  const loaded = bibliography.isSuccess;
  const resetKey = JSON.stringify([open, workspaceId]);
  const [resetSeen, setResetSeen] = useState(resetKey);
  if (resetSeen !== resetKey) {
    setResetSeen(resetKey);
    if (open) {
      setBusy(false);
      setQuery("");
      setLocator("");
      setStatus("");
    }
  }
  const doi = normalizeDoi(query);
  const shown = (() => {
    const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return items
      .filter((item) => {
        const haystack = [item.id, item.title, item.DOI, ...(item.author || item.editor || []).map((n) => n.family || n.literal), item.issued?.["date-parts"]?.[0]?.[0]]
          .join(" ")
          .toLocaleLowerCase();
        return words.every((w) => haystack.includes(w));
      })
      .slice(0, 100);
  })();
  function choose(item: CslItem) {
    onInsert(item, locator.trim());
    onClose();
  }
  async function resolve() {
    if (!doi || busy) return;
    setBusy(true);
    try {
      const data = await api<{ item: CslItem }>("/api/citations/doi", { workspaceId, doi });
      if (active()) choose(data.item);
    } catch (e) {
      if (active()) onError(documentError(e, doi));
    }
    if (active()) setBusy(false);
  }
  async function importText(source: string | File) {
    if (busy) return;
    let text = "";
    setBusy(true);
    setStatus("");
    const work = async () => {
      try {
        text = source instanceof File ? await source.text() : source;
        if (!active()) return;
        const result = await api<{ added: number; updated: number }>("/api/command", {
          action: "citation.import",
          workspaceId,
          text,
        });
        if (!active()) return;
        setStatus(t(`${result.added} neu, ${result.updated} aktualisiert.`, `${result.added} new, ${result.updated} updated.`));
        if (source === bibtex || !bibtex) {
          setBibtex("");
          setImporting(false);
        }
        setRevision((n) => n + 1);
      } catch (e) {
        if (active()) onError(documentError(e, text));
      }
    };
    await work().finally(() => {
      if (active()) setBusy(false);
    });
  }
  // An empty bibliography: said once, with the way forward.
  const empty = loaded && !items.length && !doi;
  return (
    <Modal open={open} onClose={onClose} onCloseAutoFocus={onCloseAutoFocus} title={t("Literatur zitieren", "Cite a source")} wide sheet>
      <div className="citation-dialog">
        <label className="citation-search relative block m-[0]">
          <MagnifyingGlass size={16} aria-hidden />
          <input
            autoFocus
            readOnly={busy}
            value={query}
            placeholder={t("Suchen oder DOI einfügen (z. B. 10.1000/xyz123) …", "Search or paste a DOI (e.g. 10.1000/xyz123) …")}
            aria-label={t("Literatur suchen oder DOI", "Search sources or DOI")}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.nativeEvent.isComposing || busy) return;
              e.preventDefault();
              if (doi) resolve().catch(documentFailed);
              else if (shown[0]) choose(shown[0]);
            }}
          />
        </label>
        <label className="citation-locator display-grid gap-fixed-4 m-[0]">
          {t("Seite / Stelle (optional)", "Page / location (optional)")}
          <input readOnly={busy} value={locator} maxLength={100} placeholder="12–14" onChange={(e) => setLocator(e.target.value)} />
        </label>
        {doi && (
          <button className="button primary" disabled={busy} onClick={resolve}>
            {busy ? t("DOI wird aufgelöst …", "Resolving DOI …") : t(`DOI ${doi} auflösen und zitieren`, `Resolve and cite DOI ${doi}`)}
          </button>
        )}
        {empty ? (
          <div className="sd-empty display-grid justify-items-center gap-fixed-6 text-center citation-empty">
            <Books size={28} aria-hidden />
            <strong>{t("Noch keine Literatur", "No sources yet")}</strong>
            <p className="muted">
              {t("Die Literaturliste dieses Arbeitsbereichs ist noch leer. DOI einfügen oder BibTeX/CSL-JSON importieren.", "This workspace's bibliography is still empty. Paste a DOI or import BibTeX/CSL-JSON.")}
            </p>
            {!importing && (
              <button className="button primary" onClick={() => setImporting(true)}>
                {t("BibTeX oder CSL-JSON importieren (Zotero) …", "Import BibTeX or CSL-JSON (Zotero) …")}
              </button>
            )}
          </div>
        ) : (
        <ul className="citation-results [list-style:none] m-[0] p-[0] max-h-fixed-320 overflow-auto" aria-label={t("Literaturliste", "Bibliography")}>
          {shown.map((item) => (
            <li key={item.id}>
              <button onClick={() => choose(item)} title={item.id}>
                <strong>{inlineCitation(item, "", t)}</strong>
                <span>{referenceText(item, t)}</span>
              </button>
            </li>
          ))}
          {loaded && !shown.length && !doi && <li className="muted">{t("Nichts gefunden.", "Nothing found.")}</li>}
        </ul>
        )}
        {importing ? (
          <div className="citation-import">
            <textarea
              readOnly={busy}
              rows={6}
              value={bibtex}
              placeholder={bibtexPlaceholder(textLocale(locale))}
              aria-label={t("BibTeX oder CSL-JSON", "BibTeX or CSL-JSON")}
              onChange={(e) => setBibtex(e.target.value)}
            />
            <div className="modal-actions">
              <label className="button file-label">
                <UploadSimple /> {t("Datei wählen (.bib, .json)", "Choose file (.bib, .json)")}
                <input
                  disabled={busy}
                  type="file"
                  hidden
                  accept=".bib,.bibtex,.json,application/json,application/x-bibtex,text/plain"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) return;
                    if (file.size > 5 * 1024 * 1024) return onError(t("Die Datei ist zu groß (höchstens 5 MB).", "The file is too large (at most 5 MB)."));
                    await importText(file);
                  }}
                />
              </label>
              <button className="button primary" disabled={busy || !bibtex.trim()} onClick={() => importText(bibtex)}>
                {t("Importieren", "Import")}
              </button>
            </div>
          </div>
        ) : empty ? null : (
          <button className="button citation-import-open" onClick={() => setImporting(true)}>
            {t("BibTeX oder CSL-JSON importieren (Zotero) …", "Import BibTeX or CSL-JSON (Zotero) …")}
          </button>
        )}
        {status && <p role="status">{status}</p>}
      </div>
    </Modal>
  );
}
