import { errorMessage } from "@/modules/platform/error-message";
import type { Dispatch, SetStateAction } from "react";
import type { Command } from "@/modules/app-shell/optimistic-commands";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { useT } from "@/modules/i18n/ui/i18n";
import type { PageData } from "../page-data";
import type { useTemplateFlows } from "./use-template-flows";
import type { Bootstrap } from "@/modules/shared/types";
import { Modal } from "@/modules/ui/ui/ui";
import { isSpaceRefsRefusal } from "@/modules/shared/template-rules";
import { ScopeChoice } from "@/modules/documents/ui/meta-scope";
export function SaveTemplateDialog({
  templateName,
  setTemplateName,
  t,
  pageId,
  templateTitle,
  data,
  privateTemplate,
  templateScope,
  templateSpaceRefs,
  mutate,
  setTemplateSpaceRefs,
  notifyError,
  notify,
  setTemplateTitle,
  setPrivateTemplate,
  boot,
  setTemplateScope,
}: {
  templateName: boolean;
  setTemplateName: Dispatch<SetStateAction<boolean>>;
  t: ReturnType<typeof useT>;
  pageId: string | null;
  templateTitle: string;
  data: PageData | null;
  privateTemplate: ReturnType<typeof useTemplateFlows>["privateTemplate"];
  templateScope: ReturnType<typeof useTemplateFlows>["templateScope"];
  templateSpaceRefs: ReturnType<typeof useTemplateFlows>["templateSpaceRefs"];
  mutate: (b: Command, options?: { refresh?: boolean }) => Promise<CommandAnswer | null>;
  setTemplateSpaceRefs: ReturnType<typeof useTemplateFlows>["setTemplateSpaceRefs"];
  notifyError: (cause: unknown, retry?: () => void) => void;
  notify: (s: string, error?: boolean) => void;
  setTemplateTitle: Dispatch<SetStateAction<string>>;
  setPrivateTemplate: ReturnType<typeof useTemplateFlows>["setPrivateTemplate"];
  boot: Bootstrap;
  setTemplateScope: ReturnType<typeof useTemplateFlows>["setTemplateScope"];
}) {
  return (
    <>
    <Modal sheet
      open={templateName}
      onClose={() => setTemplateName(false)}
      title={t("Vorlage speichern", "Save template")}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const body = {
            action: "template.save",
            pageId,
            name: templateTitle || data?.page.title,
            private: privateTemplate,
            ...(templateScope === "workspace" && { spaceId: null, ...(!!templateSpaceRefs && { spaceMeta: "remove" }) }),
          };
          let saved = false;
          try {
            saved = !!(await mutate(body));
          } catch (error) {
            // A workspace template with tags of this space: say which, and
            // offer to save it without them.
            const message = (errorMessage(error) ?? "");
            if (templateScope === "workspace" && !templateSpaceRefs && isSpaceRefsRefusal(error)) {
              setTemplateSpaceRefs(message);
              return;
            }
            notifyError(error);
          }
          if (saved) {
            setTemplateName(false);
            setTemplateSpaceRefs("");
            notify(t("Vorlage gespeichert", "Template saved"));
          }
        }}
      >
        <label>
          {t("Name", "Name")}
          <input
            autoFocus
            value={templateTitle}
            onChange={(e) => setTemplateTitle(e.target.value)}
            placeholder={data?.page.title}
          />
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={privateTemplate}
            onChange={(e) => setPrivateTemplate(e.target.checked)}
          />
          {t("Nur für mich sichtbar", "Only visible to me")}
        </label>
        {data?.page && (
          <ScopeChoice
            value={templateScope === "workspace" ? null : data.page.space_id}
            spaceId={data.page.space_id}
            spaceName={boot.spaces.find((sp) => sp.id === data.page.space_id)?.name}
            workspaceAllowed={privateTemplate || !!boot.taxonomy?.manage}
            onChange={(next) => {
              setTemplateScope(next ? "space" : "workspace");
              setTemplateSpaceRefs("");
            }}
          />
        )}
        {templateSpaceRefs && (
          <p className="callout" role="alert">
            {templateSpaceRefs}{" "}
            {t("„Speichern“ speichert die Vorlage ohne sie.", "“Save” saves the template without them.")}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="button" onClick={() => setTemplateName(false)}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary">{t("Speichern", "Save")}</button>
        </div>
      </form>
    </Modal>
    </>
  );
}
