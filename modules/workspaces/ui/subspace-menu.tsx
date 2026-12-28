"use client";
// The menu of a sub-space in the sidebar (#909): right click on its row, the
// "…" on the row (hover or focus) or a long press on touch screens, like the
// menu of a page row. Loaded on demand (modules/app-shell/ui/workspace-app.tsx), so it
// stays out of the shared bundle. Each entry shows only when the person may
// do it; the workspace passes what applies and does the work.
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuSwitch } from "@/modules/ui/ui/menu-switch";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import {
  ArrowDown,
  ArrowSquareOut,
  ArrowUp,
  ArrowsInSimple,
  ArrowsOutSimple,
  CloudCheck,
  DownloadSimple,
  FilePlus,
  FolderSimplePlus,
  GearSix,
  Globe,
  Link as LinkIcon,
  Trash,
} from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { subspaceFoldChanges } from "@/modules/ui/sidebar-folds";

export type SubspaceMenuProps = {
  id: string;
  name: string;
  x: number;
  y: number;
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
  // The workspace's pages and spaces: "Alle auf-/zuklappen" folds the
  // sub-space's pages and the sub-spaces below (modules/ui/sidebar-folds.ts).
  tree: { pages: Parameters<typeof subspaceFoldChanges>[0]; spaces: Parameters<typeof subspaceFoldChanges>[1] };
  onFold: (changes: Record<string, boolean>) => void;
  onCopyLink: () => void;
  onOffline?: (keep: boolean) => void;
  onExport?: () => void;
  // "Im Web veröffentlichen …" (modules/publishing/space-publication.ts).
  onPublish?: () => void;
  onDelete?: () => void;
  onClose: () => void;
  // Back to the row once the menu closes without opening anything else.
  onRestoreFocus: () => void;
};

export default function SubspaceMenu(props: SubspaceMenuProps) {
  const t = useT();
  const { name, place, offline } = props;
  return (
    <Dropdown.Root open modal={false} onOpenChange={(open) => !open && props.onClose()}>
      <Dropdown.Trigger asChild>
        <span className="context-anchor position-fixed w-[0] h-[0] pointer-events-none" style={{ left: props.x, top: props.y }} aria-hidden="true" />
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent
          className="dropdown"
          align="start"
          sideOffset={2}
          collisionPadding={safeCollisionPadding()}
          aria-label={t(`Aktionen für ${name}`, `Actions for ${name}`)}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            props.onRestoreFocus();
          }}
        >
          <Dropdown.Item className="dropdown-item" onSelect={props.onOpen}>
            <ArrowSquareOut />
            {t("Öffnen", "Open")}
          </Dropdown.Item>
          {props.onSettings && (
            <Dropdown.Item className="dropdown-item" onSelect={props.onSettings}>
              <GearSix />
              {t("Einstellungen …", "Settings …")}
            </Dropdown.Item>
          )}
          {(props.onNewPage || props.onNewSubspace) && <Dropdown.Separator className="dropdown-separator" />}
          {props.onNewPage && (
            <Dropdown.Item className="dropdown-item" onSelect={props.onNewPage}>
              <FilePlus />
              {t("Neue Seite", "New page")}
            </Dropdown.Item>
          )}
          {props.onNewSubspace && (
            <Dropdown.Item className="dropdown-item" onSelect={props.onNewSubspace}>
              <FolderSimplePlus />
              {t("Unterbereich hinzufügen", "Add sub-space")}
            </Dropdown.Item>
          )}
          {place && props.onMove && (
            <>
              <Dropdown.Separator className="dropdown-separator" />
              <Dropdown.Item className="dropdown-item" disabled={place.at === 0} onSelect={() => props.onMove!(-1)}>
                <ArrowUp />
                {t("Nach oben", "Move up")}
              </Dropdown.Item>
              <Dropdown.Item className="dropdown-item" disabled={place.at >= place.of - 1} onSelect={() => props.onMove!(1)}>
                <ArrowDown />
                {t("Nach unten", "Move down")}
              </Dropdown.Item>
            </>
          )}
          <Dropdown.Separator className="dropdown-separator" />
          <Dropdown.Item className="dropdown-item" onSelect={() => props.onFold(subspaceFoldChanges(props.tree.pages, props.tree.spaces, props.id, true))}>
            <ArrowsOutSimple />
            {t("Alle aufklappen", "Expand all")}
          </Dropdown.Item>
          <Dropdown.Item className="dropdown-item" onSelect={() => props.onFold(subspaceFoldChanges(props.tree.pages, props.tree.spaces, props.id, false))}>
            <ArrowsInSimple />
            {t("Alle zuklappen", "Collapse all")}
          </Dropdown.Item>
          <Dropdown.Separator className="dropdown-separator" />
          <Dropdown.Item className="dropdown-item" onSelect={props.onCopyLink}>
            <LinkIcon />
            {t("Link kopieren", "Copy link")}
          </Dropdown.Item>
          {offline &&
            (offline.encrypted ? (
              <Dropdown.Item className="dropdown-item" disabled>
                <CloudCheck />
                {t("Offline behalten", "Keep offline")}
                <small className="dropdown-hint">{t("Verschlüsselte Bereiche bleiben nur online.", "Encrypted spaces stay online-only.")}</small>
              </Dropdown.Item>
            ) : (
              <Dropdown.CheckboxItem className="dropdown-item" checked={offline.kept} onSelect={() => props.onOffline?.(!offline.kept)}>
                <CloudCheck />
                {t("Offline behalten", "Keep offline")}
                <MenuSwitch on={offline.kept} />
              </Dropdown.CheckboxItem>
            ))}
          {props.onExport && (
            <Dropdown.Item className="dropdown-item" onSelect={props.onExport}>
              <DownloadSimple />
              {t("Als Markdown exportieren …", "Export as Markdown …")}
            </Dropdown.Item>
          )}
          {props.onPublish && (
            <Dropdown.Item className="dropdown-item" onSelect={props.onPublish}>
              <Globe />
              {t("Im Web veröffentlichen …", "Publish on the web …")}
            </Dropdown.Item>
          )}
          {props.onDelete && (
            <>
              <Dropdown.Separator className="dropdown-separator" />
              <Dropdown.Item className="dropdown-item danger" onSelect={props.onDelete}>
                <Trash />
                {t("Löschen", "Delete")}
              </Dropdown.Item>
            </>
          )}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
