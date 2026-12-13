"use client";
import { useHydrated } from "@tanstack/react-router";
import { cn } from "@/modules/ui/cn";
import { useT } from "@/modules/i18n/ui/i18n";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useCallback, useRef, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { BrandMark } from "@/modules/ui/ui/brand-mark";
import { Select } from "@/modules/ui/ui/select";
import { api, friendlyError, reportError } from "@/modules/ui/ui/ui";
import { CaptureTargetPicker, rememberCaptureTarget, useCaptureTargets } from "./capture-target";

type Boot = {
  workspace: { id: string; name: string };
  workspaces: { id: string; name: string; role: string; guest?: number }[];
  spaces: { id: string; name: string; deleted_at?: string | null }[];
};

// Preview of shared text or link with a choice where it goes.
export function ShareTarget({ title, text, url }: { title: string; text: string; url: string }) {
  const t = useT();
  const hydrated = useHydrated();
  const [boot, setBoot] = useState<Boot | null>(null),
    [requested, setRequested] = useState(""),
    [space, setSpace] = useState(""),
    [name, setName] = useState(title),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [mode, choose] = useState<"page" | "bookmark" | "record" | null>(null),
    [choice, setDatabase] = useState(""),
    [makeDefault, setMakeDefault] = useState(false),
    [withArticle, setWithArticle] = useState(false),
    [article, setArticle] = useState<{ html: string; words: number; title: string } | null>(null),
    [clipping, setClipping] = useState(false);
  const link = url || text.match(/https?:\/\/\S+/)?.[0] || "";
  async function loadArticle(on: boolean) {
    setWithArticle(on);
    if (!on || article || !link) return;
    setClipping(true);
    setError("");
    try {
      const clip = await api<{ html: string; words: number; title: string }>("/api/clip", { url: link });
      setArticle(clip);
      if (clip.title) setName((current) => current.trim() ? current : clip.title);
    } catch (e) {
      setError(e instanceof Error ? e.message : friendlyError(e));
      setWithArticle(false);
    } finally {
      setClipping(false);
    }
  }
  const load = useCallback((signal: AbortSignal) => {
    const query = requested ? `?workspace=${requested}` : "";
    return api<Boot>(`/api/bootstrap${query}`, undefined, {}, signal);
  }, [requested]);
  useAbortableTask(load, {
    onSuccess: (next) => {
      setBoot(next);
      setSpace(next.spaces.find((s) => !s.deleted_at)?.id || "");
    },
    onError: (err) => setError(err.message),
  });
  const workspace = requested || boot?.workspace.id || "";
  const [targets] = useCaptureTargets(workspace);
  const database = choice || targets?.default || targets?.databases[0]?.id || "";
  // A late default must not override the person's explicit mode.
  const as = mode ?? (targets?.default ? "record" : "page");
  const writable = boot?.workspaces.filter((w) => !w.guest && w.role !== "viewer") || [];
  const hasAccess = writable.some((w) => w.id === workspace);
  const ready = boot?.workspace.id === workspace && hasAccess;
  const saving = useRef(false);
  const canSave = hydrated && ready && !!space && !busy && !clipping && (as !== "record" || !!database);
  const nothing = !title && !text && !url;
  const loading = !nothing && !boot && !error;
  return (
    <main className="mx-auto max-w-130 px-4 pt-7 pb-10">
      <header className="mb-4.5 flex items-center gap-2.5">
        {/* Flows while the workspaces load (#851); the line below says so. */}
        <BrandMark size={28} animation={loading ? "flow" : undefined} />
        <h1 className="m-0 text-[1.3125rem]">{t("In K-Note speichern", "Save to K-Note")}</h1>
      </header>
      <p className="sr-only" role="status" aria-live="polite">
        {loading ? t("Wird geladen …", "Loading …") : ""}
      </p>
      {nothing ? (
        <p className="muted">{t("Es wurde nichts geteilt. Teile einen Text oder Link aus einer anderen App an K-Note.", "Nothing was shared. Share a text or link from another app to K-Note.")}</p>
      ) : (
        <form
          className="display-grid gap-3.5 [&>label:not(.checkbox-label):not(.share-target-article)]:display-grid [&>label:not(.checkbox-label):not(.share-target-article)]:gap-1.5 [&>label:not(.checkbox-label):not(.share-target-article)]:text-md [&>label:not(.checkbox-label):not(.share-target-article)]:font-semibold [&_.checkbox-label]:gap-2 [&_.checkbox-label_input]:m-0"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!canSave || saving.current) return;
            saving.current = true;
            setBusy(true);
            setError("");
            try {
              const target = await api<{ id: string; rowId?: string }>("/api/command", {
                action: "page.fromShare",
                workspaceId: workspace,
                spaceId: space,
                title: name,
                text,
                url: link,
                as,
                ...(as === "record" && { databaseId: database }),
                ...(withArticle && !!article && { article: article.html }),
              });
              if (as === "record" && makeDefault) await rememberCaptureTarget(workspace, database, targets).catch(reportError);
              // Opened from the bookmarklet: close the small window again.
              if (window.opener && window.name === "flowplan") {
                window.close();
                return;
              }
              location.replace(`/#page=${target.id}${target.rowId ? `&row=${target.rowId}` : ""}`);
            } catch (err) {
              saving.current = false;
              setError(err instanceof Error ? err.message : friendlyError(err));
              setBusy(false);
            }
          }}
        >
          <label>
            {t("Titel", "Title")}
            <input disabled={!hydrated || busy} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Wird aus dem Inhalt gebildet", "Taken from the content")} maxLength={200} />
          </label>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("Speichern als", "Save as")}>
            <button type="button" role="radio" disabled={!hydrated || busy} aria-checked={as === "page"} className={cn("chip rounded-control border px-3.25 py-1.5 text-md", as === "page" ? "[background:var(--blue-light)] border-primary text-primary" : "[background:transparent] border-border text-foreground")} onClick={() => choose("page")}>
              {t("Als Seite", "As a page")}
            </button>
            {link && (
              <button type="button" role="radio" disabled={!hydrated || busy} aria-checked={as === "bookmark"} className={cn("chip rounded-control border px-3.25 py-1.5 text-md", as === "bookmark" ? "[background:var(--blue-light)] border-primary text-primary" : "[background:transparent] border-border text-foreground")} onClick={() => choose("bookmark")}>
                {t("Als Lesezeichen", "As a bookmark")}
              </button>
            )}
            {/* Append late targets so the bookmark stays under the pointer during a click. */}
            {(targets?.databases.length || 0) > 0 && (
              <button type="button" role="radio" disabled={busy} aria-checked={as === "record"} className={cn("chip rounded-control border px-3.25 py-1.5 text-md", as === "record" ? "[background:var(--blue-light)] border-primary text-primary" : "[background:transparent] border-border text-foreground")} onClick={() => choose("record")}>
                {t("Als Eintrag", "As a record")}
              </button>
            )}
          </div>
          {link && (
            <label className="share-target-article flex flex-row items-center gap-2 text-md font-normal">
              <input type="checkbox" className="m-0" checked={withArticle} disabled={!hydrated || busy || clipping} onChange={(e) => loadArticle(e.target.checked).catch(reportError)} />
              {t("Artikeltext übernehmen", "Include article text")}
              {clipping && <small className="text-muted-foreground"> {t("wird geladen …", "loading …")}</small>}
              {withArticle && article && <small className="text-muted-foreground"> {article.words.toLocaleString(LOCALE_TAG)} {t("Wörter", "words")}</small>}
            </label>
          )}
          <div className="max-h-[40dvh] overflow-auto rounded-md border border-border bg-surface px-3.5 py-3 text-base whitespace-pre-wrap wrap-anywhere" role="group" aria-label={t("Geteilter Inhalt", "Shared content")}>
            {text && <p className="mb-2">{text}</p>}
            {url && <p className="mb-2 text-primary">{url}</p>}
          </div>
          {(writable.length > 1 || (writable.length > 0 && !hasAccess)) && (
            <label>
              {t("Arbeitsbereich", "Workspace")}
              <Select value={workspace} disabled={busy} onChange={(e) => {
                setRequested(e.target.value);
                setDatabase("");
                setMakeDefault(false);
                setSpace("");
                setError("");
              }}>
                {!hasAccess && <option value={workspace} disabled>{boot?.workspace.name}</option>}
                {writable.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </Select>
            </label>
          )}
          {as === "record" ? (
            <CaptureTargetPicker disabled={busy || !ready} targets={targets} value={database} onChange={setDatabase} makeDefault={makeDefault} onMakeDefault={setMakeDefault} />
          ) : (
          <label>
            {t("Bereich", "Space")}
            <Select value={space} onChange={(e) => setSpace(e.target.value)} disabled={busy || !ready}>
              {(ready ? boot.spaces : [])
                .filter((s) => !s.deleted_at)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </Select>
          </label>
          )}
          <div className="no-select flex gap-2">
            <button className="button primary" disabled={!canSave}>
              {busy
                ? t("Wird gespeichert …", "Saving …")
                : as === "bookmark"
                  ? t("Als Lesezeichen speichern", "Save as bookmark")
                  : as === "record"
                    ? t("Als Eintrag speichern", "Save as record")
                    : t("Als Seite speichern", "Save as page")}
            </button>
            <a className="button" href="/">
              {t("Abbrechen", "Cancel")}
            </a>
          </div>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </main>
  );
}
