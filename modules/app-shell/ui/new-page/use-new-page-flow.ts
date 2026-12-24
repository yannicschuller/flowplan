import { offlineTemplate } from "@/modules/offline/offline-create";
import { z } from "zod";
import { needsConnection } from "@/modules/ui/ui/ui";
import type { MetaPlan } from "@/modules/document-model/meta-scope";
import { catalogNow, CATALOG_LOCALE } from "../lazy-views";
import { useCallback, useMemo, useRef } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { loadCatalog } from "@/modules/templates/template-catalog-client";
import { preloadFailed, preloadCatalog } from "../background-tasks";
import { useTemplateFlows } from "../templates/use-template-flows";
import type { PageDataState } from "../shell-data/use-page-data";
import type { NewPageDraft } from "./use-new-page-draft";
export function useNewPageFlow({ core, newPageDraft }: { core: PageDataState; newPageDraft: NewPageDraft }) {
  "use no memo";
  const { boot, notifyError } = core;
  const { create, newKind, newTitle, parent, setCreate, setNewKind, setNewTitle, setParent, setSpaceId, setTemplates, spaceId } = newPageDraft;
  const {
    privateTemplate,
    setPrivateTemplate,
    templateScope,
    setTemplateScope,
    templateSpaceRefs,
    setTemplateSpaceRefs,
    starterTemplate,
    setStarterTemplate,
    savedTemplate,
    setSavedTemplate,
    suggestedTitle,
    setSuggestedTitle,
    setGalleryCategory,
    savedTemplateCount,
    setSavedTemplateCount,
    shownCategory,
    templateFields,
    templateValues,
    setTemplateValues,
  } = useTemplateFlows({ create, spaceId, boot });
  // The template gallery opens once the catalog is there (no empty grid).
  const openTemplates = useCallback(() => {
    loadCatalog(CATALOG_LOCALE).then(() => setTemplates(true)).catch(notifyError);
  }, [notifyError, setTemplates]);
  // A slow import must not reopen a dismissed dialog or use an old parent.
  const createScope = useMemo(
    () => create ? { spaceId, parent, newKind, workspaceId: boot.workspace.id } : null,
    [create, spaceId, parent, newKind, boot.workspace.id],
  );
  const templateRequest = useRef<AbortController | null>(null);
  useLayoutSync(() => {
    if (!createScope) return;
    const request = new AbortController();
    templateRequest.current = request;
    return () => request.abort();
  }, [createScope]);
  // The "New page" dialog fetches it ahead, for "From template".
  const preloadCreateCatalog = useCallback(async () => {
    if (create) await preloadCatalog();
  }, [create]);
  useAbortableTask(preloadCreateCatalog, { onError: preloadFailed });
  // A template chosen for the "New page" dialog (#213): a name typed there
  // before stays; otherwise the template's name goes into the field,
  // selected, so typing replaces it and Enter creates the page. `typed`:
  // chosen from the dialog, whose name field may hold a name typed by hand.
  function newPageFromTemplate(
    template: { starter: string; name: string; kind: string } | { saved: string; name: string; kind: string; meta?: MetaPlan },
    sid: string,
    parentId: string | null,
    typed: boolean,
  ) {
    // Offline only built-in templates whose content comes with the app (#370).
    if ((!("starter" in template) || !offlineTemplate(template.starter, catalogNow()[template.starter])) && needsConnection()) return;
    if (!typed || !newTitle.trim() || newTitle === suggestedTitle) {
      setNewTitle(template.name);
      setSuggestedTitle(template.name);
    }
    setStarterTemplate("starter" in template ? template.starter : null);
    setSavedTemplate("saved" in template ? { id: template.saved, name: template.name, meta: template.meta, metaSpace: sid } : null);
    setNewKind(z.enum(["document", "database", "whiteboard", "journal", "dashboard", "notebook", "workflow", "folder"]).parse(template.kind));
    setSpaceId(sid);
    setParent(parentId);
    setCreate(true);
  }
  return { privateTemplate, setPrivateTemplate, templateScope, setTemplateScope, templateSpaceRefs, setTemplateSpaceRefs, starterTemplate, setStarterTemplate, savedTemplate, setSavedTemplate, suggestedTitle, setSuggestedTitle, setGalleryCategory, savedTemplateCount, setSavedTemplateCount, shownCategory, templateFields, templateValues, setTemplateValues, openTemplates, createScope, templateRequest, newPageFromTemplate };
}
export type NewPageFlow = ReturnType<typeof useNewPageFlow>;
