import type { Bootstrap } from "@/modules/shared/types";
import { useState, useCallback } from "react";
import type { MetaPlan } from "@/modules/document-model/meta-scope";
import type { TemplatePropertyField } from "@/modules/document-model/page-properties";
import { api } from "@/modules/ui/ui/ui";
import { preloadFailed } from "../background-tasks";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import type { JsonValue } from "@/modules/shared/json-value";
export function useTemplateFlows({ create, spaceId, boot }: {
  create: boolean;
  spaceId: string;
  boot: Bootstrap;
}) {
  const [privateTemplate, setPrivateTemplate] = useState(false);
  // The scope of a template being saved (#136): the page's space (null:
  // the whole workspace); `templateSpaceRefs` holds the server's answer when
  // the page uses tags of its space a workspace template may not carry.
  const [templateScope, setTemplateScope] = useState<"space" | "workspace">("space"),
    [templateSpaceRefs, setTemplateSpaceRefs] = useState("");
  const [starterTemplate, setStarterTemplate] = useState<string | null>(null);
  // A saved template chosen for the "New page" dialog; `meta` holds what
  // to do with its space's tags, decided for the space `metaSpace` (#136).
  const [savedTemplate, setSavedTemplate] = useState<{ id: string; name: string; meta?: MetaPlan; metaSpace?: string } | null>(null);
  // The name a chosen template put into the dialog's name field: replaced by
  // the next template's, unlike a name typed by hand (#213).
  const [suggestedTitle, setSuggestedTitle] = useState<string | null>(null);
  const [galleryCategory, setGalleryCategory] = useState("all");
  // Saved templates of this workspace (and personal ones): their own
  // category in the gallery, hidden while there are none (#132).
  const [savedTemplateCount, setSavedTemplateCount] = useState(0);
  const shownCategory = galleryCategory === "mine" && !savedTemplateCount ? "all" : galleryCategory;
  // The chosen saved template's page properties in the "New page" dialog
  // (#653), as a page from it in the dialog's space gets them, and the
  // values typed there (by `key`; only those changed).
  const [templateFields, setTemplateFields] = useState<TemplatePropertyField[] | null>(null),
    [templateValues, setTemplateValues] = useState<Record<string, JsonValue | undefined>>({});
  const templateFieldsSpace = savedTemplate && create ? spaceId : null;
  const templateFieldsMeta = savedTemplate?.meta && savedTemplate.metaSpace === spaceId ? savedTemplate.meta : undefined;
  // Pages of encrypted spaces carry no properties.
  const templateSpaceEncrypted = !!(boot.spaces.find((s) => s.id === templateFieldsSpace) as { encrypted?: number } | undefined)?.encrypted;
  const templateFieldsKey = { savedTemplate, templateFieldsSpace, templateFieldsMeta, templateSpaceEncrypted, workspaceId: boot.workspace.id };
  const [templateFieldsFor, setTemplateFieldsFor] = useState(templateFieldsKey);
  if (
    templateFieldsFor.savedTemplate !== savedTemplate ||
    templateFieldsFor.templateFieldsSpace !== templateFieldsSpace ||
    templateFieldsFor.templateFieldsMeta !== templateFieldsMeta ||
    templateFieldsFor.templateSpaceEncrypted !== templateSpaceEncrypted ||
    templateFieldsFor.workspaceId !== boot.workspace.id
  ) {
    setTemplateFieldsFor(templateFieldsKey);
    setTemplateFields(null);
    setTemplateValues({});
  }
  const loadTemplateFields = useCallback(async () => {
    if (!savedTemplate || !templateFieldsSpace || templateSpaceEncrypted) return null;
    try {
      const result = await api<{ properties: TemplatePropertyField[] }>("/api/command", {
        action: "template.properties",
        workspaceId: boot.workspace.id,
        templateId: savedTemplate.id,
        spaceId: templateFieldsSpace,
        ...(!!templateFieldsMeta && { meta: templateFieldsMeta }),
      });
      return result.properties;
    } catch (cause) {
      // Without them the page is made as before: with the template's values.
      preloadFailed(cause);
      return null;
    }
  }, [savedTemplate, templateFieldsSpace, templateFieldsMeta, templateSpaceEncrypted, boot.workspace.id]);
  useAbortableTask(loadTemplateFields, {
    onSuccess: (properties) => {
      if (properties) setTemplateFields(properties);
    },
    onError: preloadFailed,
  });
  return {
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
  };
}
