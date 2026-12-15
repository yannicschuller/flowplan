import type { Dispatch, SetStateAction } from "react";
import type { useT } from "@/modules/i18n/ui/i18n";
import type { useTemplateFlows } from "./use-template-flows";
import type { MetaPlan } from "@/modules/document-model/meta-scope";
import type { Bootstrap, Page } from "@/modules/shared/types";
import type { PageLocation } from "@/modules/ui/page-location";
import { Modal, offlineNotice as offlineNoteText } from "@/modules/ui/ui/ui";
import { templateCategories, templateKindLabel } from "@/modules/platform/template-categories";
import { catalogNow, SavedTemplates } from "../lazy-views";
import { offlineTemplate } from "@/modules/offline/offline-create";
import { MarketplaceLink } from "@/modules/editor-kit/ui/marketplace";
import { Storefront, ArrowSquareOut } from "@phosphor-icons/react";
import { appCache, pageKey } from "@/modules/shared/swr-cache";
import { runWorkspaceAction } from "../background-tasks";
export function TemplateGallery({
  templates,
  setTemplates,
  templatesFor,
  setTemplatesFor,
  setCreate,
  t,
  savedTemplateCount,
  shownCategory,
  setGalleryCategory,
  online,
  newPageFromTemplate,
  currentSpaceId,
  boot,
  canCreate,
  notifyError,
  setSavedTemplateCount,
  liveSpaces,
  openPage,
  activePages,
}: {
  templates: boolean;
  setTemplates: Dispatch<SetStateAction<boolean>>;
  templatesFor: { spaceId: string; parent: string | null } | null;
  setTemplatesFor: Dispatch<SetStateAction<{ spaceId: string; parent: string | null } | null>>;
  setCreate: Dispatch<SetStateAction<boolean>>;
  t: ReturnType<typeof useT>;
  savedTemplateCount: ReturnType<typeof useTemplateFlows>["savedTemplateCount"];
  shownCategory: ReturnType<typeof useTemplateFlows>["shownCategory"];
  setGalleryCategory: ReturnType<typeof useTemplateFlows>["setGalleryCategory"];
  online: boolean;
  newPageFromTemplate: (template: { starter: string; name: string; kind: string } | { saved: string; name: string; kind: string; meta?: MetaPlan }, sid: string, parentId: string | null, typed: boolean) => void;
  currentSpaceId: string;
  boot: Bootstrap;
  canCreate: boolean;
  notifyError: (cause: unknown, retry?: () => void) => void;
  setSavedTemplateCount: ReturnType<typeof useTemplateFlows>["setSavedTemplateCount"];
  liveSpaces: Bootstrap["spaces"];
  openPage: (id: string, target?: PageLocation, keepNav?: boolean) => Promise<void>;
  activePages: Page[];
}) {
  return (
    <>
    <Modal sheet
      open={templates}
      onClose={() => {
        setTemplates(false);
        // Opened from the "New page" dialog: back to it.
        if (templatesFor) {
          setTemplatesFor(null);
          setCreate(true);
        }
      }}
      title={t("Vorlagen", "Templates")}
    >
      <p className="muted">
        {t("Starte mit einer Struktur oder verwende deine gespeicherten Vorlagen.", "Start with a structure or use your saved templates.")}
      </p>
      <nav className="template-categories" aria-label={t("Kategorien", "Categories")}>
        {[
          ["all", t("Alle", "All")],
          ...(savedTemplateCount ? [["mine", t("Eigene Vorlagen", "My templates")]] : []),
          ...Object.entries(templateCategories).map(([id, label]) => [id, t(label)]),
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={shownCategory === id ? "selected" : ""}
            aria-pressed={shownCategory === id}
            onClick={() => setGalleryCategory(id)}
          >
            {label}
          </button>
        ))}
      </nav>
      {shownCategory !== "mine" && (
        <div className="template-grid display-grid gap-fixed-15">
          {Object.entries(catalogNow())
            .filter(([, template]) => shownCategory === "all" || template.category === shownCategory)
            .map(([templateKey, template]) => (
              <button
                key={templateKey}
                // Offline: templates whose content comes with the app (#370).
                disabled={!online && !offlineTemplate(templateKey, template)}
                title={!online && !offlineTemplate(templateKey, template) ? offlineNoteText() : undefined}
                onClick={() => {
                  setTemplates(false);
                  // From the "New page" dialog the page keeps its place
                  // and the name typed there (#213).
                  newPageFromTemplate({ starter: templateKey, name: template.name, kind: template.kind }, templatesFor?.spaceId ?? currentSpaceId, templatesFor?.parent ?? null, !!templatesFor);
                  setTemplatesFor(null);
                }}
              >
                <span className="template-emoji text-[length:theme(--spacing-fixed-24)] [line-height:1] mb-fixed-4" aria-hidden="true">
                  {template.icon}
                </span>
                <strong>{template.name}</strong>
                <small>{template.description}</small>
                <small className="template-meta">
                  {templateKindLabel(t, template)} · {t(templateCategories[template.category])}
                </small>
              </button>
            ))}
        </div>
      )}
      {/* The Flowplan Marketplace for more (modules/editor-kit/ui/marketplace.tsx); nothing when it is off. */}
      <MarketplaceLink config={boot.workspace.guest ? null : boot.instance?.marketplace} className="template-more">
        <Storefront aria-hidden /> {t("Mehr Vorlagen im Marketplace", "More templates in the marketplace")}
        <ArrowSquareOut aria-hidden />
      </MarketplaceLink>
      {!online ? (
        <p className="muted" role="note">
          {t("Gespeicherte Vorlagen und der Marketplace gehen nur mit Verbindung – du bist gerade offline.", "Saved templates and the marketplace need a connection – you're offline right now.")}
        </p>
      ) : (
      <SavedTemplates
        workspaceId={boot.workspace.id}
        canCreate={canCreate}
        isAdmin={!!boot.user.isAdmin}
        trashDays={boot.trashDays}
        onError={notifyError}
        onCount={setSavedTemplateCount}
        // The space a new page goes to – the "New page" dialog's, else the
        // current one (#317): its templates and the workspace's first;
        // others bring their space's tags along (#136).
        spaceId={templatesFor?.spaceId ?? (currentSpaceId || undefined)}
        spaces={liveSpaces}
        manageWorkspace={!!boot.taxonomy?.manage}
        marketplace={boot.workspace.guest ? null : boot.instance?.marketplace}
        // The "New page" dialog with the template chosen: the name first
        // (#213), then the page.
        onUse={async (t, meta) => {
          setTemplates(false);
          newPageFromTemplate({ saved: t.id, name: t.name, kind: t.kind, meta }, templatesFor?.spaceId ?? currentSpaceId, templatesFor?.parent ?? null, !!templatesFor);
          setTemplatesFor(null);
        }}
        // "Inhalt bearbeiten" (#461): the template's draft opens as a page.
        onOpenDraft={(id) => {
          setTemplates(false);
          setTemplatesFor(null);
          appCache().delete(pageKey(id));
          runWorkspaceAction(openPage(id));
        }}
        // "Aus Seite ersetzen …" (#461): the pages to choose from.
        pages={activePages}
      />
      )}
    </Modal>
    </>
  );
}
