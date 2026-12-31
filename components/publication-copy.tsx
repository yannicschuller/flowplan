"use client";
import { useT } from "./i18n";
import { LoadState } from "./load-state";
import { Select } from "./select";
import { useEffect, useRef, useState } from "react";
import { api } from "./ui";
import type { Bootstrap } from "@/lib/types";

// Lets signed-in visitors copy a publication into one of their workspaces.
// On the address for public pages (#819) there is no session: `appHref`
// leads to the publication on the app's address, where `autoOpen` (?copy=1)
// unfolds the copy at once.
export function PublicationCopy({ token, appHref, autoOpen = false }: { token: string; appHref?: string; autoOpen?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false),
    [boot, setBoot] = useState<Bootstrap | null>(null),
    [signedOut, setSignedOut] = useState(false),
    [workspace, setWorkspace] = useState(""),
    [space, setSpace] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [failed, setFailed] = useState<unknown>(null),
    // Copied, with pages a copy cannot hold left out (#1414): said before
    // the copy opens.
    [done, setDone] = useState<{ id: string; skipped: { title: string; kind: string }[] } | null>(null);
  useEffect(() => {
    if (!autoOpen || appHref) return;
    setOpen(true);
    void load();
    // Once, when the page opens.
  }, []);
  const asked = useRef(0);
  async function load(workspaceId?: string) {
    const request = ++asked.current;
    setError("");
    setFailed(null);
    let next: Bootstrap;
    try {
      next = await api<Bootstrap>(`/api/bootstrap${workspaceId ? `?workspace=${workspaceId}` : ""}`);
    } catch (e) {
      if (request !== asked.current) return;
      if ((e as { status?: number }).status === 401) setSignedOut(true);
      else if (boot) setError((e as Error).message);
      else setFailed(e);
      return;
    }
    if (request !== asked.current) return;
    setBoot(next);
    setWorkspace(next.workspace.id);
    setSpace(
      next.spaces.find((s) => s.visibility === "private")?.id ||
        next.spaces[0]?.id ||
        "",
    );
  }
  return (
    <div className="publication-copy">
      {appHref ? (
        <a className="button" href={appHref} rel="nofollow" data-link-checked="">
          {t("In meinen Arbeitsbereich kopieren", "Copy to my workspace")}
        </a>
      ) : !open ? (
        <button
          className="button"
          onClick={() => {
            setOpen(true);
            void load();
          }}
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
            setBusy(true);
            setError("");
            try {
              const result = await api<{ id: string; skipped?: { title: string; kind: string }[] }>("/api/command", {
                action: "publication.copy",
                token,
                workspaceId: workspace,
                spaceId: space,
              });
              if (result.skipped?.length) {
                setDone({ id: result.id, skipped: result.skipped });
                setBusy(false);
                return;
              }
              location.href = `/#page=${result.id}`;
            } catch (err) {
              setError((err as Error).message);
              setBusy(false);
            }
          }}
        >
          <label>
            {t("Arbeitsbereich", "Workspace")}
            <Select
              value={workspace}
              disabled={busy}
              onChange={(e) => void load(e.target.value)}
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
              value={space}
              disabled={busy}
              onChange={(e) => setSpace(e.target.value)}
            >
              {boot.spaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </label>
          <button className="button primary" disabled={busy || !space}>
            {busy ? t("Wird kopiert …", "Copying …") : t("Kopie erstellen", "Create copy")}
          </button>
          <p className="muted">
            {t("Kopiert werden die veröffentlichten Seiten, sichtbare Eigenschaften und veröffentlichte Dateien. Kommentare, Versionen und Freigaben bleiben beim Original.", "The published pages, visible properties and published files are copied. Comments, versions and shares stay with the original.")}
          </p>
        </form>
      ) : (
        <LoadState size="sm" error={failed} onRetry={() => void load()}>
          <p className="muted">{t("Arbeitsbereiche werden geladen …", "Loading workspaces …")}</p>
        </LoadState>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}
