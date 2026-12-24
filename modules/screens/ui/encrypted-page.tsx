"use client";
// An end-to-end encrypted page (docs/e2ee-design.md): the gate in front of the
// encrypted editor – set up the keys, unlock, or the space key missing – and
// the title field of a page whose title is encrypted. A screen of its own, not
// in modules/auth/ui/e2ee.tsx: the editor shows the page with the AI, the
// editor's plugins and the document schema, which sit above auth; only the
// shell (workspace-app.tsx) shows it.
import { errorMessage } from "@/modules/platform/error-message";
import dynamic from "@/modules/ui/ui/lazy-view";
import { useCallback, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { LockKey } from "@phosphor-icons/react";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { useT } from "@/modules/i18n/ui/i18n";
import type { EncryptedFolderProps } from "@/modules/encrypted-folders/ui/encrypted-folder";
import type { SaveStatus } from "@/modules/document-model/save-status";
import type { Page } from "@/modules/shared/types";
import { E2eeSetupDialog, E2eeUnlockDialog, type TitledPage } from "@/modules/auth/ui/e2ee";
import { decryptedTitle, encryptTitle, loadIdentity, openSpace, useE2ee } from "@/modules/auth/ui/e2ee-store";
import { PageTitleField } from "@/modules/documents/ui/page-title-field";
import type { CommandAnswer } from "@/modules/shared/command-answer";

const EncryptedFolder = dynamic(() => loadView(() => import("@/modules/encrypted-folders/ui/encrypted-folder")), { ssr: false });
const EncryptedEditor = dynamic(() => loadView(() => import("./encrypted-editor")), { ssr: false });

// ---- The page: setup, unlock or key missing, else the editor ----

export function EncryptedPage({
  userId,
  page,
  spaceId,
  title,
  editable,
  folder,
  onStatus,
  onError,
}: {
  userId: string;
  page: Page;
  spaceId: string;
  title: string;
  editable: boolean;
  // A folder (#1662) instead of a document.
  folder?: Omit<EncryptedFolderProps, "page" | "editable">;
  onStatus: (status: SaveStatus) => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const state = useE2ee();
  const [dialog, setDialog] = useState<"setup" | "unlock" | null>(null);
  const [space, setSpace] = useState<"loading" | "missing" | "open">("loading");
  const loadOwnIdentity = useCallback(() => loadIdentity(userId), [userId]);
  useAbortableTask(loadOwnIdentity, { onError: (e) => onError(e.message) });
  const unlocked = state.unlocked;
  if (!unlocked && space !== "loading") setSpace("loading");
  const openOwnSpace = useCallback(async () => (unlocked ? { open: await openSpace(spaceId) } : null), [unlocked, spaceId]);
  useAbortableTask(openOwnSpace, {
    onSuccess: (opened) => {
      if (opened) setSpace(opened.open ? "open" : "missing");
    },
    onError: (e) => {
      setSpace("missing");
      onError(e.message);
    },
  });
  const gate = (text: string, action?: { label: string; run: () => void }) => (
    <div className="e2ee-gate flex flex-col items-center gap-fixed-12 m-[theme(--spacing-fixed-48)_auto] max-w-fixed-440 p-[theme(--spacing-fixed-28)_theme(--spacing-fixed-24)] [background:var(--surface)] text-secondary-text text-center">
      <LockKey size={40} weight="duotone" />
      <p>{text}</p>
      {action && (
        <button className="button primary" onClick={action.run}>
          {action.label}
        </button>
      )}
    </div>
  );
  let content;
  if (state.identity === undefined) content = gate(t("Wird geladen …", "Loading …"));
  else if (!state.identity)
    content = gate(t("Diese Seite ist Ende-zu-Ende-verschlüsselt. Richte zuerst deine Schlüssel ein.", "This page is end-to-end encrypted. Set up your keys first."), {
      label: t("Verschlüsselung einrichten", "Set up encryption"),
      run: () => setDialog("setup"),
    });
  else if (!state.unlocked)
    content = gate(t("Diese Seite ist Ende-zu-Ende-verschlüsselt.", "This page is end-to-end encrypted."), {
      label: t("Entsperren", "Unlock"),
      run: () => setDialog("unlock"),
    });
  else if (space === "loading") content = gate(t("Wird entschlüsselt …", "Decrypting …"));
  else if (space === "missing")
    content = gate(
      t(
        "Dir fehlt der Schlüssel dieses Bereichs. Ein Mitglied, das ihn hat, muss dich unter „Mitglieder und Schlüssel“ hinzufügen.",
        "You do not have the key of this space. A member who has it must add you under “Members and keys”.",
      ),
    );
  else if (folder) content = <EncryptedFolder key={page.id} page={{ ...page, title }} editable={editable} {...folder} />;
  else
    content = (
      <EncryptedEditor key={page.id} pageId={page.id} spaceId={spaceId} title={title} editable={editable} onStatus={onStatus} onError={onError} />
    );
  return (
    <>
      {content}
      <E2eeSetupDialog open={dialog === "setup"} onClose={() => setDialog(null)} />
      <E2eeUnlockDialog open={dialog === "unlock"} onClose={() => setDialog(null)} />
    </>
  );
}

// The title field of a page whose title is encrypted.
export function EncryptedTitleInput({
  page,
  title,
  editable,
  onSave,
  onError,
}: {
  page: TitledPage;
  title: string;
  editable: boolean;
  onSave: (cipher: string) => Promise<CommandAnswer>;
  onError: (message: string) => void;
}) {
  const t = useT();
  const state = useE2ee();
  const known = !page.title_cipher || decryptedTitle(page.id, page.title_cipher) !== undefined;
  return (
    <PageTitleField
      key={`${page.id}-title-${known}-${state.unlocked}`}
      className="page-title"
      aria-label={t("Seitentitel", "Page title")}
      defaultValue={known && state.unlocked ? (page.title_cipher ? title : "") : ""}
      placeholder={state.unlocked ? t("Ohne Titel", "Untitled") : t("Verschlüsselter Titel", "Encrypted title")}
      readOnly={!editable || !state.unlocked}
      onBlur={async (e) => {
        const value = e.target.value.trim();
        if (!value || value === title) return;
        try {
          await onSave(await encryptTitle(page.space_id, page.id, value));
        } catch (err) {
          onError(errorMessage(err) ?? "");
        }
      }}
    />
  );
}
