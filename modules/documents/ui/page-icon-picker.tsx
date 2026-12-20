"use client";
// The page icon dialog ("Seitensymbol": emoji, icon set, image and size),
// the same for the main frame (modules/app-shell/ui/workspace-app.tsx) and the split
// view's right frame (modules/app-shell/ui/split-pane.tsx, #652), for every kind of
// page. The tabs Emoji · Symbole · Bild and "Symbol entfernen" (#787) are
// the record icon dialog's as well (modules/ui/ui/icon-choice.tsx, #788);
// without an icon the page shows its kind's icon again.
import { documentFailed, useDocumentScope } from "./document-action";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { Modal } from "@/modules/ui/ui/ui";
import type { PageImage } from "@/modules/ui/page-appearance";
import { hasOwnIcon } from "@/modules/document-model/page-link-icons";
import type { Page } from "@/modules/shared/types";
import dynamic from "@/modules/ui/ui/lazy-view";
import { loadView } from "@/modules/ui/ui/view-fallback";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { JsonValue } from "@/modules/shared/json-value";
// Loads when the dialog opens (#788): neither the shell nor the database
// view carries the icon tabs.
const IconChoice = dynamic(() => loadView(() => import("@/modules/ui/ui/icon-choice").then((m) => ({ default: m.IconChoice }))), { ssr: false });

export function PageIconPicker({
  open,
  page,
  images,
  onClose,
  act,
}: {
  open: boolean;
  page: Page | undefined;
  images: PageImage[];
  onClose: () => void;
  // Runs the command; a falsy result (refused) keeps the dialog open.
  act: (body: Record<string, JsonValue | undefined>) => Promise<CommandAnswer>;
}) {
  const t = useT();
  const current = useDocumentScope(open && page ? page.id : "");
  const choose = async (icon: string) => {
    if (!page) return;
    try {
      if (await act({ action: "page.update", pageId: page.id, patch: { icon } }) && current()) onClose();
    } catch (error) {
      if (current()) documentFailed(error);
    }
  };
  return (
    <Modal open={open} sheet onClose={onClose} title={t("Seitensymbol", "Page icon")}>
      {open && page && (
        <IconChoice
          current={page.icon}
          label={t("Art des Seitensymbols", "Kind of page icon")}
          onSelect={choose}
          image={{ pageId: page.id, images }}
          onRemove={hasOwnIcon(page.icon) ? () => choose("") : undefined}
        >
          <label className="icon-size flex flex-row items-center gap-fixed-8 m-[theme(--spacing-fixed-8)_0]">
            {t("Größe", "Size")}
            <Select
              aria-label={t("Symbolgröße", "Icon size")}
              value={page.icon_size || ""}
              onChange={(e) => act({ action: "page.update", pageId: page.id, patch: { icon_size: e.target.value } }).catch(documentFailed)}
            >
              <option value="">{t("Standard", "Default")}</option>
              <option value="small">{t("Klein", "Small")}</option>
              <option value="large">{t("Groß", "Large")}</option>
            </Select>
          </label>
        </IconChoice>
      )}
    </Modal>
  );
}
