"use client";
import { useHydrated } from "@tanstack/react-router";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { useCallback, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { publishingError, usePublishingAction } from "./publishing-action";
import { api } from "@/modules/ui/ui/ui";
import type { Bootstrap } from "@/modules/shared/types";

// Lets signed-in visitors copy a publication into one of their workspaces.
// On the address for public pages (#819) there is no session: `appHref`
// leads to the publication on the app's address, where `autoOpen` (?copy=1)
// unfolds the copy at once.
export function PublicationCopy({ token, appHref, autoOpen = false }: { token: string; appHref?: string; autoOpen?: boolean }) {
  return <CopyForm key={token} token={token} appHref={appHref} autoOpen={autoOpen} />;
}

function CopyForm({ token, appHref, autoOpen }: { token: string; appHref?: string; autoOpen: boolean }) {
  const t = useT();
  const hydrated = useHydrated();
  const { busy, begin, finish } = usePublishingAction(token);
  const [open, setOpen] = useState(autoOpen && !appHref),
    [boot, setBoot] = useState<Bootstrap | null>(null),
    [signedOut, setSignedOut] = useState(false),
    [workspace, setWorkspace] = useState(""),
    [space, setSpace] = useState(""),
    [request, setRequest] = useState({ workspaceId: "" }),
    [attempt, setAttempt] = useState(0),
    [error, setError] = useState(""),
    // Copied, with pages a copy cannot hold left out (#1414): said before
    // the copy opens.
    [done, setDone] = useState<{ id: string; skipped: { title: string; kind: string }[] } | null>(null);
  const load = useCallback(async (signal: AbortSignal) => {
    if (!open || appHref) return;
    const requested = request.workspaceId;
    const query = requested ? "?" + new URLSearchParams({ workspace: requested }) : "";
    const response = await fetch("/api/bootstrap" + query, { signal, cache: "no-store" });
    if (signal.aborted) return;
    if (response.status === 401) {
      setSignedOut(true);
      return;
    }
    if (!response.ok) throw new Error();
    const next: Bootstrap = await response.json();
    if (signal.aborted) return;
    const id = next.workspace.id;
    if (requested && requested !== id) throw new Error();
    const writable = next.workspaces.filter((w) => w.role !== "viewer");
    if (!requested && writable.length && !writable.some((w) => w.id === id)) {
      setRequest({ workspaceId: writable[0].id });
      return;
    }
    const destination = next.spaces.find((s) => s.visibility === "private") ?? next.spaces[0];
    setBoot(next);
    setWorkspace(id);
    setSpace(destination?.id ?? "");
  }, [open, appHref, request]);
  useAbortableTask(load, {
    reload: attempt,
    onStart: () => {
      if (open && !appHref) setError("");
    },
    onError: () => setError(t("Arbeitsbereiche konnten nicht geladen werden. Lade die Seite neu.", "Workspaces could not be loaded. Reload the page.")),
  });
  const requested = request.workspaceId;
  const loading = !!requested && requested !== workspace;
  const canCopy = !loading && !!space && boot?.workspaces.some((w) => w.id === workspace && w.role !== "viewer");
  return (
    <div className="publication-copy">
      {appHref ? (
        <a className="button" href={appHref} rel="nofollow" data-link-checked="">
          {t("In meinen Arbeitsbereich kopieren", "Copy to my workspace")}
        </a>
      ) : !open ? (
        <button
          className="button"
          disabled={!hydrated}
          onClick={() => setOpen(true)}
        >
          {t("In meinen Arbeitsbereich kopieren", "Copy to my workspace")}
        </button>
      ) : done ? (
        <div className="publication-copy-done" role="status">
          <p>
            {t(
              `Kopiert. Nicht dabei, weil sich diese Seitenart nicht kopieren lässt: ${done.skipped.map((p) => `„${p.title || "Ohne Titel"}“`).join(", ")}.`,
              `Copied. Left out because this kind of page can't be copied: ${done.skipped.map((p) => `“${p.title || "Untitled"}”`).join(", ")}.`,
            )}
          </p>
          <a className="button primary" href={`/#page=${done.id}`}>
            {t("Kopie öffnen", "Open the copy")}
          </a>
        </div>
      ) : signedOut ? (
        <a
          className="button primary"
          href={`/api/auth/login?returnTo=${encodeURIComponent(`/share/${token}?copy=1`)}`}
        >
          {t("Anmelden, um zu kopieren", "Sign in to copy")}
        </a>
      ) : boot ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!canCopy) return;
            const signal = begin();
            if (!signal) return;
            setError("");
            try {
              const result = await api<{ id: string; skipped?: { title: string; kind: string }[] }>("/api/command", {
                action: "publication.copy",
                token,
                workspaceId: workspace,
                spaceId: space,
              });
              if (signal.aborted) return;
              if (!result?.id) {
                setError(publishingError(new Error(), token));
                finish(signal);
                return;
              }
              if (result.skipped?.length) {
                setDone({ id: result.id, skipped: result.skipped });
                finish(signal);
                return;
              }
              location.href = `/#page=${result.id}`;
            } catch (err) {
              if (!signal.aborted) setError(publishingError(err, token));
              finish(signal);
            }
          }}
        >
          <label>
            {t("Arbeitsbereich", "Workspace")}
            <Select
              value={requested || workspace}
              disabled={busy}
              onChange={(e) => setRequest({ workspaceId: e.target.value })}
            >
              {boot.workspaces
                .filter((w) => w.role !== "viewer")
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
            </Select>
          </label>
          <label>
            {t("Bereich", "Space")}
            <Select
              value={loading ? "" : space}
              disabled={busy || loading}
              onChange={(e) => setSpace(e.target.value)}
            >
              {boot.spaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </label>
          <button className="button primary" disabled={busy || !canCopy}>
            {busy ? t("Wird kopiert …", "Copying …") : t("Kopie erstellen", "Create copy")}
          </button>
          <p className="muted">
            {t("Kopiert werden die veröffentlichten Seiten, sichtbare Eigenschaften und veröffentlichte Dateien. Kommentare, Versionen und Freigaben bleiben beim Original.", "The published pages, visible properties and published files are copied. Comments, versions and shares stay with the original.")}
          </p>
        </form>
      ) : (
        !error && <p className="muted">{t("Arbeitsbereiche werden geladen …", "Loading workspaces …")}</p>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
          {(!boot || loading) && (
            <button className="button" onClick={() => setAttempt(attempt + 1)}>{t("Erneut versuchen", "Try again")}</button>
          )}
        </p>
      )}
    </div>
  );
}
