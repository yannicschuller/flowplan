"use client";
// Import from BookStack through its API (modules/import-export/importers/bookstack-api.ts,
// #329), for the introduction (modules/onboarding/ui/onboarding-import.tsx; the import
// assistant, modules/import-export/ui/import-wizard.tsx, has the same steps of its own):
// the person gives
// the address and an API token, loads the shelves and books it sees, picks
// some or all, checks the preview (counts and warnings, nothing downloaded)
// and imports – preview and import as background jobs (#163), whose
// progress the page around shows (`wait`). Address and token stay in this
// component's state until the import has started and are cleared then;
// the server keeps the token only while the job runs.
import { z } from "zod";
import { useRef, useState } from "react";
import { Books, BookOpen } from "@phosphor-icons/react";
import { actionMessage, importMessage, importResponse } from "./action-error";
import { useT } from "@/modules/i18n/ui/i18n";
import { requireConnection } from "@/modules/ui/ui/ui";
import { warningText, type ImportOutcome } from "./import-client";

type Listing = { shelves: { id: number; name: string; books: { id: number; name: string }[] }[]; books: { id: number; name: string }[] };
export type BookStackPreview = {
  shelves: number;
  books: number;
  chapters: number;
  pages: number;
  images: number;
  attachments: number;
  links: number;
  tags: number;
  warnings: string[];
  tooMany?: boolean;
};

type BookStackJob = Partial<BookStackPreview & ImportOutcome> & { folders?: number };
export type BookStackCounts = Partial<BookStackPreview> & { warnings: string[] };

export type BookStackAction = { action: "list" } | { action: "preview" | "import"; shelves: number[]; books: number[] };

export function ImportBookStack<Result extends BookStackJob>({
  workspaceId,
  spaceId,
  canWrite,
  busy,
  wait,
  onImported,
  onError,
}: {
  workspaceId: string;
  spaceId: string;
  canWrite: boolean;
  busy: boolean;
  // Waits for a started job with progress and answers with its result.
  wait: (job: string) => Promise<Result>;
  onImported: (result: Result) => Promise<void> | void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [url, setUrl] = useState("");
  const [tokenId, setTokenId] = useState("");
  const [tokenSecret, setTokenSecret] = useState("");
  const [listing, setListing] = useState<Listing | null>(null);
  const [shelves, setShelves] = useState<Set<number>>(new Set());
  const [books, setBooks] = useState<Set<number>>(new Set());
  const [preview, setPreview] = useState<BookStackCounts | null>(null);
  const [loading, setLoading] = useState(false);
  const post = async (body: BookStackAction) => {
    requireConnection();
    const response = await fetch("/api/import/bookstack", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId, spaceId, url, tokenId, tokenSecret, ...body }),
    });
    const data: { job?: string } & Partial<Listing> = await importResponse(response);
    return data;
  };
  const active = useRef(false);
  const perform = async (work: () => Promise<void>) => {
    if (active.current) return;
    active.current = true;
    setLoading(true);
    try {
      await work();
    } catch (error) {
      onError(error instanceof Error && error.message === "network" ? t("Keine Verbindung zum Server.", "No connection to the server.") : importMessage(error, null, tokenId, tokenSecret, url));
    } finally {
      active.current = false;
      setLoading(false);
    }
  };
  const changed = () => {
    setListing(null);
    setPreview(null);
  };
  const load = () => perform(async () => {
    const { shelves, books } = await post({ action: "list" });
    if (!shelves || !books) throw new Error();
    setListing({ shelves, books });
    setShelves(new Set(shelves.map((s) => s.id)));
    setBooks(new Set([...shelves.flatMap((s) => s.books.map((b) => b.id)), ...books.map((b) => b.id)]));
    setPreview(null);
  });
  const choice = () => ({ shelves: [...shelves], books: [...books] });
  const check = () => perform(async () => {
    const { job } = await post({ action: "preview", ...choice() });
    const id = z.string().min(1).parse(job);
    const result = await wait(id);
    if (!Array.isArray(result?.warnings)) throw new Error();
    setPreview({ ...result, warnings: result.warnings });
  });
  const start = () => perform(async () => {
    const { job } = await post({ action: "import", ...choice() });
    const id = z.string().min(1).parse(job);
    // The server has the token for the job; the page forgets it.
    setTokenId("");
    setTokenSecret("");
    changed();
    const result = await wait(id);
    try {
      await onImported(result);
    } catch (error) {
      onError(actionMessage(error, undefined, tokenId, tokenSecret, url));
    }
  });
  const toggleShelf = (id: number) => {
    const shelf = listing?.shelves.find((s) => s.id === id);
    const on = !shelves.has(id);
    setShelves((all) => {
      const next = new Set(all);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
    setBooks((all) => {
      const next = new Set(all);
      for (const book of shelf?.books || []) {
        if (on) next.add(book.id);
        else next.delete(book.id);
      }
      return next;
    });
    setPreview(null);
  };
  const toggleBook = (id: number) => {
    setBooks((all) => {
      const next = new Set(all);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setPreview(null);
  };
  const disabled = !canWrite || busy || loading;
  const ready = url.trim().length > 3 && tokenId.trim().length >= 8 && tokenSecret.trim().length >= 8;
  const bookBox = (book: { id: number; name: string }, key: string) => (
    <li key={key}>
      <label>
        <input type="checkbox" checked={books.has(book.id)} onChange={() => toggleBook(book.id)} disabled={disabled} />
        <BookOpen aria-hidden />
        <span className="ws-break wrap-anywhere">{book.name}</span>
      </label>
    </li>
  );
  const empty = listing && !listing.shelves.length && !listing.books.length;
  return (
    <div className="import-notion mt-fixed-10 import-bookstack">
      <p className="import-sources-hint flex items-start gap-fixed-8 m-[theme(--spacing-fixed-10)_0_0] text-muted-foreground [font-size:var(--text-md)]">
        <span>
          {t(
            "Lege in BookStack unter deinem Profil → „Access & Security“ → „API Tokens“ ein Token an und kopiere Token-ID und Token-Secret; deine Rolle braucht die Berechtigung „Access system API“. Importiert wird, was dein Konto sehen darf: Regale, Bücher, Kapitel und Seiten mit Bildern, Anhängen und Tags (ohne Entwürfe und Versionen). Das Token wird nur für diesen Import verwendet und nicht gespeichert.",
            "In BookStack, create a token under your profile → “Access & Security” → “API Tokens” and copy the token ID and token secret; your role needs the permission “Access system API”. What your account may see is imported: shelves, books, chapters and pages with images, attachments and tags (without drafts and revisions). The token is only used for this import and not stored.",
          )}
        </span>
      </p>
      <p className="import-sources-hint flex items-start gap-fixed-8 m-[theme(--spacing-fixed-10)_0_0] text-muted-foreground [font-size:var(--text-md)]">
        <span>
          {t(
            "Läuft BookStack in deinem lokalen Netz (etwa http://192.168.…), muss die Administration von K-Note das mit FLOWPLAN_IMPORT_ALLOW_PRIVATE=true erlauben.",
            "If BookStack runs in your local network (such as http://192.168.…), the administration of K-Note has to allow it with FLOWPLAN_IMPORT_ALLOW_PRIVATE=true.",
          )}
        </span>
      </p>
      <div className="ws-form display-grid gap-fixed-14 ws-form-inline [align-items:start]">
        <div className="ws-field display-grid gap-fixed-6 min-w-[0]">
          <label htmlFor="import-bookstack-url">{t("Adresse von BookStack", "BookStack address")}</label>
          <input
            id="import-bookstack-url"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={url}
            maxLength={500}
            placeholder="https://wiki.example.org"
            onChange={(e) => {
              setUrl(e.target.value);
              changed();
            }}
            disabled={disabled}
          />
        </div>
        <div className="ws-field display-grid gap-fixed-6 min-w-[0]">
          <label htmlFor="import-bookstack-id">{t("Token-ID", "Token ID")}</label>
          <input
            id="import-bookstack-id"
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={tokenId}
            maxLength={200}
            onChange={(e) => {
              setTokenId(e.target.value);
              changed();
            }}
            disabled={disabled}
          />
        </div>
        <div className="ws-field display-grid gap-fixed-6 min-w-[0]">
          <label htmlFor="import-bookstack-secret">{t("Token-Secret", "Token secret")}</label>
          <input
            id="import-bookstack-secret"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={tokenSecret}
            maxLength={200}
            onChange={(e) => {
              setTokenSecret(e.target.value);
              changed();
            }}
            disabled={disabled}
          />
        </div>
        <div className="ws-form-actions">
          <button type="button" className="button" onClick={load} disabled={disabled || !ready}>
            {loading ? t("Wird geladen …", "Loading …") : t("Regale und Bücher laden", "Load shelves and books")}
          </button>
        </div>
      </div>
      {listing && !preview && !busy && (
        <div className="import-sources-preview mt-fixed-12 p-[theme(--spacing-fixed-12)_theme(--spacing-fixed-14)] [background:var(--surface)]" role="region" aria-label={t("Regale und Bücher aus BookStack", "Shelves and books from BookStack")}>
          <strong>{t("Was importiert werden soll", "What to import")}</strong>
          {empty ? (
            <p className="import-sources-warnings text-muted-foreground [font-size:var(--text-md)]">
              {t("Das Token sieht keine Regale und Bücher. Prüfe die Rechte des Kontos in BookStack.", "The token sees no shelves and books. Check the account's permissions in BookStack.")}
            </p>
          ) : (
            <ul className="import-notion-list import-bookstack-list">
              {listing.shelves.map((shelf) => (
                <li key={`shelf-${shelf.id}`}>
                  <label>
                    <input type="checkbox" checked={shelves.has(shelf.id)} onChange={() => toggleShelf(shelf.id)} disabled={disabled} />
                    <Books aria-hidden />
                    <span className="ws-break wrap-anywhere">{shelf.name}</span>
                    <small>{t("Regal", "Shelf")}</small>
                  </label>
                  {shelf.books.length > 0 && <ul>{shelf.books.map((book) => bookBox(book, `shelf-${shelf.id}-${book.id}`))}</ul>}
                </li>
              ))}
              {listing.books.length > 0 && (
                <li>
                  <span className="import-bookstack-group block p-[theme(--spacing-fixed-6)_0_theme(--spacing-fixed-2)] text-muted-foreground [font-size:var(--text-md)]">{t("Bücher ohne Regal", "Books without a shelf")}</span>
                  <ul>{listing.books.map((book) => bookBox(book, `book-${book.id}`))}</ul>
                </li>
              )}
            </ul>
          )}
          <p className="import-sources-warnings text-muted-foreground [font-size:var(--text-md)]">
            {t(
              "Jedes Regal wird eine Seite mit seinen Büchern darunter, jedes Buch eine Seite mit Kapiteln und Seiten als Unterseiten. Ein Buch in mehreren Regalen kommt einmal unter das erste.",
              "Each shelf becomes a page with its books below it, each book a page with chapters and pages as sub-pages. A book on several shelves comes once, below the first.",
            )}
          </p>
          <div className="import-sources-actions flex gap-fixed-8 flex-wrap">
            <button type="button" className="button" disabled={loading} onClick={() => setListing(null)}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button type="button" className="button primary" onClick={check} disabled={disabled || !books.size}>
              {t("Prüfen", "Check")}
            </button>
          </div>
        </div>
      )}
      {preview && !busy && (
        <div className="import-sources-preview mt-fixed-12 p-[theme(--spacing-fixed-12)_theme(--spacing-fixed-14)] [background:var(--surface)]" role="region" aria-label={t("Vorschau des Imports", "Preview of the import")}>
          <strong>{t("Vorschau · BookStack", "Preview · BookStack")}</strong>
          <ul>
            <li>{t(`${preview.shelves} Regale`, `${preview.shelves} shelves`)}</li>
            <li>{t(`${preview.books} Bücher`, `${preview.books} books`)}</li>
            <li>{t(`${preview.chapters} Kapitel`, `${preview.chapters} chapters`)}</li>
            <li>{t(`${preview.pages} Seiten`, `${preview.pages} pages`)}</li>
            <li>{t(`${preview.images} Bilder`, `${preview.images} images`)}</li>
            <li>
              {t(`${preview.attachments} Anhänge`, `${preview.attachments} attachments`)}
              {(preview.links ?? 0) > 0 && t(` und ${preview.links} Links`, ` and ${preview.links} links`)}
            </li>
            {(preview.tags ?? 0) > 0 && <li>{t(`${preview.tags} Tags`, `${preview.tags} tags`)}</li>}
          </ul>
          {preview.warnings.length > 0 && (
            <ul className="import-sources-warnings text-muted-foreground [font-size:var(--text-md)]">
              {preview.warnings.map((warning) => (
                <li key={warning}>{warningText(warning)}</li>
              ))}
            </ul>
          )}
          <div className="import-sources-actions flex gap-fixed-8 flex-wrap">
            <button type="button" className="button" disabled={loading} onClick={() => setPreview(null)}>
              {t("Zurück", "Back")}
            </button>
            <button type="button" className="button primary" onClick={start} disabled={disabled || preview.tooMany || !preview.books}>
              {t("Importieren", "Import")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
