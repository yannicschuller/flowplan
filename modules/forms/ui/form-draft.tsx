"use client";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import type { Row } from "@/modules/shared/types";
// Save and continue later, shared by forms and surveys: the person's draft
// and the button that stores it.
import { useCallback, useState } from "react";
import { serverMessage } from "@/modules/i18n/server-message";
import { useT } from "@/modules/i18n/ui/i18n";
import { formApiPath } from "@/modules/forms/form-paths";

export type Draft = { cells: Row["cells"]; page: number } | null;

// An answer of a file question holds the chosen files until it is sent.
export const holdsFiles = (value: Row["cells"][string]) => Array.isArray(value) && value.some((x) => globalThis.File !== undefined && x instanceof File);

// Save and continue later: loads the person's draft once and saves it on
// request. `enabled` is false for anonymous forms and previews. `controls`
// is undefined then, and also when the stored draft could not be read: a
// save would replace a draft the person has not seen.
export function useFormDraft(token: string, enabled: boolean) {
  const t = useT();
  const [state, setState] = useState<{ loaded: boolean; draft: Draft; unreadable: boolean }>({ loaded: !enabled, draft: null, unreadable: false });
  const [status, setStatus] = useState<"" | "saving" | "saved" | "failed">("");
  const load = useCallback(async (signal: AbortSignal) => {
    if (!enabled) return;
    const response = await fetch(formApiPath(token), { cache: "no-store", signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data: { draft: Draft } = await response.json();
    return data.draft || null;
  }, [token, enabled]);
  useAbortableTask(load, {
    onSuccess: (draft) => {
      if (draft !== undefined) setState({ loaded: true, draft, unreadable: false });
    },
    onError: (error) => {
      console.error("The form's draft could not be loaded", error);
      setState({ loaded: true, draft: null, unreadable: true });
    },
  });
  const save = useCallback(async (values: Row["cells"], page: number) => {
    setStatus("saving");
    // Files stay in the browser; they are chosen again on sending.
    const cells = Object.fromEntries(Object.entries(values).filter(([, v]) => !holdsFiles(v)));
    const body = JSON.stringify({ cells, page });
    let response: Response | null;
    try {
      response = await fetch(formApiPath(token), { method: "PUT", headers: { "content-type": "application/json" }, body });
    } catch {
      response = null;
    }
    setStatus(response?.ok ? "saved" : "failed");
    if (!response?.ok) {
      const data = await response?.json().catch(() => ({}));
      throw new Error(serverMessage(data?.error) || t("Entwurf konnte nicht gespeichert werden. Versuche es noch einmal.", "The draft could not be saved. Try again."));
    }
  }, [token, t]);
  return { loaded: state.loaded, draft: state.draft, controls: enabled && !state.unreadable ? { status, save } : undefined };
}

// The note and button for drafts below a form.
export function DraftControls({ status, disabled, onSave }: { status: string; disabled: boolean; onSave: () => void }) {
  const t = useT();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" className="button" disabled={disabled || status === "saving"} onClick={onSave}>
        {t("Speichern und später weitermachen", "Save and continue later")}
      </button>
      {status === "saved" && <span className="muted small" role="status">{t("Entwurf gespeichert – du kannst später hier weitermachen.", "Draft saved – you can continue here later.")}</span>}
      {status === "failed" && <span className="error small" role="alert">{t("Entwurf konnte nicht gespeichert werden. Versuche es noch einmal.", "The draft could not be saved. Try again.")}</span>}
    </span>
  );
}
