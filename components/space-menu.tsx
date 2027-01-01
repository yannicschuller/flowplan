"use client";
// The menu of a space and of a sub-space in the sidebar (#674, #909): right
// click on its heading or row, the "…" there or a long press on touch
// screens, like the menu of a page. Both have the same entries in the same
// order; what a space alone has (its archive, upkeep, uploads) is under
// "Mehr". Loaded on demand (components/workspace-app.tsx), so it stays out of
// the shared bundle. Each entry shows only when the person may do it; the
// workspace passes what applies and does the work.
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { MenuSwitch } from "./menu-switch";
import {
  Archive,
  ArrowDown,
  ArrowSquareOut,
  ArrowUp,
  ArrowsInSimple,
  ArrowsOutSimple,
  Broom,
  CloudCheck,
  DownloadSimple,
  FilePlus,
  FolderSimplePlus,
  GearSix,
  Globe,
  Link as LinkIcon,
  ListDashes,
  Trash,
  UploadSimple,
} from "@phosphor-icons/react";
import { Fragment, type ReactNode } from "react";
import { useT } from "./i18n";
import * as PageMenu from "./page-menu";
import { safeCollisionPadding } from "./safe-area";

export type SpaceMenuProps = {
  id: string;
  name: string;
  x: number;
  y: number;
  // A sheet with levels on phones (components/page-menu.tsx).
  sheet: boolean;
  // Where it stands among its siblings (0-based) and how many there are;
  // null when the person may not reorder them.
  place: { at: number; of: number } | null;
  // undefined: not shown; the offline entry also says when it cannot be kept.
  offline?: { kept: boolean; encrypted: boolean };
  onOpen: () => void;
  onSettings?: () => void;
  onNewPage?: () => void;
  onNewSubspace?: () => void;
  onMove?: (delta: -1 | 1) => void;
  onCopyLink: () => void;
  // "Alle auf-/zuklappen": its pages and the sub-spaces below.
  onFold: (open: boolean) => void;
  // The space's pages in the document list (#1010).
  onShowAll?: () => void;
  onArchive?: () => void;
  onUpkeep?: () => void;
  onUploadFile?: () => void;
  onUploadFolder?: () => void;
  onOffline?: (keep: boolean) => void;
  onExport?: () => void;
  // "Im Web veröffentlichen …" (lib/space-publication.ts).
  onPublish?: () => void;
  onDelete?: () => void;
  onClose: () => void;
  // Back to the row once the menu closes without opening anything else.
  onRestoreFocus: () => void;
};

export default function SpaceMenu(props: SpaceMenuProps) {
  const t = useT();
  const { name, place, offline } = props;
  const entry = (icon: ReactNode, label: string, run: (() => void) | undefined, disabled = false) =>
    run && (
      <PageMenu.Item className="dropdown-item" disabled={disabled} onSelect={run}>
        {icon}
        {label}
      </PageMenu.Item>
    );
  const line = <PageMenu.Separator className="dropdown-separator" />;
  const more: ReactNode[][] = [
    [
      entry(<ArrowsOutSimple />, t("Alle aufklappen", "Expand all"), () => props.onFold(true)),
      entry(<ArrowsInSimple />, t("Alle zuklappen", "Collapse all"), () => props.onFold(false)),
      entry(<ListDashes />, t("Alle Seiten anzeigen", "Show all pages"), props.onShowAll),
    ],
    [entry(<Archive />, t("Archiv", "Archive||pages"), props.onArchive), entry(<Broom />, t("Inhaltspflege …", "Content upkeep …"), props.onUpkeep)],
    [entry(<UploadSimple />, t("Datei hochladen …", "Upload file …"), props.onUploadFile), entry(<FolderSimplePlus />, t("Ordner hochladen …", "Upload folder …"), props.onUploadFolder)],
    [
      offline &&
        (offline.encrypted ? (
          <PageMenu.Item className="dropdown-item" disabled>
            <CloudCheck />
            {t("Offline behalten", "Keep offline")}
            <small className="dropdown-hint">{t("Verschlüsselte Bereiche bleiben nur online.", "Encrypted spaces stay online-only.")}</small>
          </PageMenu.Item>
        ) : (
          <PageMenu.CheckboxItem className="dropdown-item" checked={offline.kept} onSelect={() => props.onOffline?.(!offline.kept)}>
            <CloudCheck />
            {t("Offline behalten", "Keep offline")}
            <MenuSwitch on={offline.kept} />
          </PageMenu.CheckboxItem>
        )),
      entry(<DownloadSimple />, t("Als Markdown exportieren …", "Export as Markdown …"), props.onExport),
      entry(<Globe />, t("Im Web veröffentlichen …", "Publish on the web …"), props.onPublish),
    ],
  ];
  return (
    <Dropdown.Root open modal={false} onOpenChange={(open) => !open && props.onClose()}>
      <Dropdown.Trigger asChild>
        <span className="context-anchor" style={{ left: props.x, top: props.y }} aria-hidden="true" />
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <PageMenu.Content
          sheet={props.sheet}
          className="dropdown"
          align="start"
          sideOffset={2}
          collisionPadding={safeCollisionPadding()}
          aria-label={t(`Aktionen für ${name}`, `Actions for ${name}`)}
          // The "…" that opened it closes it itself.
          onInteractOutside={(e) => {
            const target = e.detail.originalEvent.target;
            if (target instanceof Element && target.closest(`[data-space-menu="${props.id}"]`)) e.preventDefault();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            props.onRestoreFocus();
          }}
        >
          <PageMenu.First>
            {entry(<ArrowSquareOut />, t("Öffnen", "Open"), props.onOpen)}
            {entry(<GearSix />, t("Bereichseinstellungen …", "Space settings …"), props.onSettings)}
            {entry(<FilePlus />, t("Neue Seite", "New page"), props.onNewPage)}
            {entry(<FolderSimplePlus />, t("Unterbereich hinzufügen …", "Add sub-space …"), props.onNewSubspace)}
            {place && props.onMove && (
              <>
                {entry(<ArrowUp />, t("Nach oben", "Move up"), () => props.onMove!(-1), place.at === 0)}
                {entry(<ArrowDown />, t("Nach unten", "Move down"), () => props.onMove!(1), place.at >= place.of - 1)}
              </>
            )}
            {entry(<LinkIcon />, t("Link kopieren", "Copy link"), props.onCopyLink)}
          </PageMenu.First>
          <PageMenu.More>
            {more
              .filter((group) => group.some(Boolean))
              .map((group, i) => (
                <Fragment key={i}>
                  {i > 0 && line}
                  {group.map((item, k) => (
                    <Fragment key={k}>{item}</Fragment>
                  ))}
                </Fragment>
              ))}
          </PageMenu.More>
          {props.onDelete && (
            <PageMenu.First>
              {line}
              <PageMenu.Item className="dropdown-item danger" onSelect={props.onDelete}>
                <Trash />
                {t("In den Papierkorb …", "Move to trash …")}
              </PageMenu.Item>
            </PageMenu.First>
          )}
        </PageMenu.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
