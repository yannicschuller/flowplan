"use client";
// The two menus of an open record's header: "Switch peek mode" (side peek,
// center peek, full page, new tab) and "More actions" (the record's own
// actions, an Export submenu, and the layout settings as a panel anchored
// to the button).
import { Fragment, useRef, type ReactNode } from "react";
import { AppWindow, ArrowSquareOut, ArrowsOut, CaretRight, Check, DotsThree, SidebarSimple, SlidersHorizontal, X } from "@phosphor-icons/react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { useT } from "@/modules/i18n/ui/i18n";
import { useRecordExportItems, type RecordExportProps } from "@/modules/import-export/ui/record-export";
import type { RecordOpenMode } from "@/modules/database-model/record-layout";
import { RecordPopover } from "./record-popover";
import { MenuContent, MenuSubContent } from "@/modules/ui/ui/menu-sheet";

export type RecordMenuEntry = {
  id: string;
  icon: ReactNode;
  label: string;
  // Keys shown at the right edge.
  hint?: string;
  // A toggle: the check mark at the right edge.
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  run: () => void;
};

function Entry({ item }: { item: RecordMenuEntry }) {
  const body = (
    <>
      {item.icon}
      <span className="dropdown-item-label">{item.label}</span>
      {item.hint && <kbd className="dropdown-shortcut">{item.hint}</kbd>}
      {item.checked && <Check size={14} className="dropdown-check" aria-hidden />}
    </>
  );
  const className = `dropdown-item${item.danger ? " danger" : ""}`;
  if (item.checked !== undefined)
    return (
      <Dropdown.CheckboxItem className={className} disabled={item.disabled} checked={item.checked} onSelect={item.run}>
        {body}
      </Dropdown.CheckboxItem>
    );
  return (
    <Dropdown.Item className={className} disabled={item.disabled} onSelect={item.run}>
      {body}
    </Dropdown.Item>
  );
}

// "Switch peek mode": how this record is shown, for this opening only; the
// last entry saves the choice as the view's default.
export function RecordPeekMenu({
  mode,
  onChoose,
  onNewTab,
  onSetDefault,
}: {
  mode: RecordOpenMode;
  onChoose: (mode: RecordOpenMode) => void;
  onNewTab: () => void;
  // Missing for someone who may not change the view.
  onSetDefault?: () => void;
}) {
  const t = useT();
  const label = t("Ansichtsmodus wechseln", "Switch peek mode");
  const modes: { id: RecordOpenMode; icon: ReactNode; label: string }[] = [
    { id: "side", icon: <SidebarSimple />, label: t("Seitenvorschau", "Side peek") },
    { id: "center", icon: <AppWindow />, label: t("Mittige Vorschau", "Center peek") },
    { id: "full", icon: <ArrowsOut />, label: t("Ganze Seite", "Full page") },
  ];
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>
        <button type="button" className="icon-button record-peek-mode" aria-label={label} title={label}>
          <AppWindow size={17} />
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown record-menu record-peek-menu" align="start" sideOffset={4}>
          <Dropdown.RadioGroup value={mode}>
            {modes.map((m) => (
              <Dropdown.RadioItem key={m.id} value={m.id} className="dropdown-item" onSelect={() => onChoose(m.id)}>
                {m.icon}
                <span className="dropdown-item-label">{m.label}</span>
              </Dropdown.RadioItem>
            ))}
          </Dropdown.RadioGroup>
          <Entry item={{ id: "tab", icon: <ArrowSquareOut />, label: t("In neuem Tab öffnen", "Open in new tab"), run: onNewTab }} />
          {onSetDefault && (
            <>
              <Dropdown.Separator className="dropdown-separator" />
              <Entry item={{ id: "default", icon: <SlidersHorizontal />, label: t("Als Ansichtsstandard festlegen", "Set as view default"), run: onSetDefault }} />
            </>
          )}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

// "More actions" of a record: `groups` (separated by lines), then the
// export entries (the formats in a submenu), then `last` (moving it to the
// trash). `panel`: what opens below the button, the layout settings.
export function RecordMoreMenu({
  groups,
  exportProps,
  last,
  footer,
  panel,
}: {
  groups: RecordMenuEntry[][];
  exportProps: RecordExportProps;
  last?: RecordMenuEntry[];
  footer?: string;
  panel?: { open: boolean; onClose: () => void; label: string; children: ReactNode };
}) {
  const t = useT();
  const trigger = useRef<HTMLButtonElement>(null);
  const { items, busy } = useRecordExportItems(exportProps);
  const formats = items.filter((item) => ["markdown", "zip", "word", "print", "pdf"].includes(item.id));
  const others = items.filter((item) => !formats.includes(item));
  const label = t("Weitere Aktionen", "More actions");
  // Opening the panel from the menu: the focus goes to the panel, not back to the button.
  const toPanel = useRef(false);
  return (
    <>
      <Dropdown.Root>
        <Dropdown.Trigger asChild>
          <button ref={trigger} type="button" className="icon-button record-more" aria-label={label} title={label} aria-busy={busy || undefined}>
            <DotsThree size={17} />
          </button>
        </Dropdown.Trigger>
        <Dropdown.Portal>
          <MenuContent
            collisionPadding={safeCollisionPadding()}
            className="dropdown record-menu record-more-menu"
            align="end"
            sideOffset={4}
            onCloseAutoFocus={(event) => {
              if (!toPanel.current) return;
              toPanel.current = false;
              event.preventDefault();
            }}
          >
            {groups.filter((group) => group.length).map((group, index) => (
              <Fragment key={group[0].id}>
                {index > 0 && <Dropdown.Separator className="dropdown-separator" />}
                {group.map((item) => (
                  <Entry key={item.id} item={item.id === "layout" ? { ...item, run: () => ((toPanel.current = true), item.run()) } : item} />
                ))}
              </Fragment>
            ))}
            <Dropdown.Separator className="dropdown-separator" />
            <Dropdown.Sub>
              <Dropdown.SubTrigger className="dropdown-item">
                <DotsThree />
                <span className="dropdown-item-label">{t("Exportieren", "Export")}</span>
                <CaretRight size={13} className="dropdown-check" aria-hidden />
              </Dropdown.SubTrigger>
              <Dropdown.Portal>
                <MenuSubContent className="dropdown record-menu" collisionPadding={safeCollisionPadding()}>
                  {formats.map((item) => (
                    <Dropdown.Item key={item.id} className="dropdown-item" disabled={item.disabled} onSelect={item.run}>
                      {item.icon}
                      <span className="dropdown-item-label">{item.label}</span>
                    </Dropdown.Item>
                  ))}
                </MenuSubContent>
              </Dropdown.Portal>
            </Dropdown.Sub>
            {others.map((item) => (
              <Dropdown.Item key={item.id} className="dropdown-item" disabled={item.disabled} onSelect={item.run}>
                {item.icon}
                <span className="dropdown-item-label">{item.label}</span>
              </Dropdown.Item>
            ))}
            {!!last?.length && (
              <>
                <Dropdown.Separator className="dropdown-separator" />
                {last.map((item) => (
                  <Entry key={item.id} item={item} />
                ))}
              </>
            )}
            {footer && <div className="dropdown-footer">{footer}</div>}
          </MenuContent>
        </Dropdown.Portal>
      </Dropdown.Root>
      {panel && (
        <RecordPopover open={panel.open} onClose={panel.onClose} anchor={() => trigger.current} label={panel.label} className="record-layout-popover" align="end" stayOpen>
          <div className="record-popover-head">
            <strong>{t("Darstellung und Layout", "Appearance & layout")}</strong>
            <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={panel.onClose}>
              <X size={15} />
            </button>
          </div>
          {panel.children}
        </RecordPopover>
      )}
    </>
  );
}
