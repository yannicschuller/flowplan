import { useCallback, useMemo, useRef } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { loadCatalog } from "@/modules/templates/template-catalog-client";
import { CATALOG_LOCALE } from "../lazy-views";
import { preloadFailed, preloadCatalog } from "../background-tasks";
import { useTemplateFlows } from "../templates/use-template-flows";
import type { PageDataState } from "../shell-data/use-page-data";
import type { NewPageDraft } from "./use-new-page-draft";
export function useNewPageFlow({ core, newPageDraft }: { core: PageDataState; newPageDraft: NewPageDraft }) {
  "use no memo";
  const { boot, notifyError } = core;
  const { create, newKind, parent, setTemplates, spaceId } = newPageDraft;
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
  return { privateTemplate, setPrivateTemplate, templateScope, setTemplateScope, templateSpaceRefs, setTemplateSpaceRefs, starterTemplate, setStarterTemplate, savedTemplate, setSavedTemplate, suggestedTitle, setSuggestedTitle, setGalleryCategory, savedTemplateCount, setSavedTemplateCount, shownCategory, templateFields, templateValues, setTemplateValues, openTemplates, createScope, templateRequest };
}
export type NewPageFlow = ReturnType<typeof useNewPageFlow>;
