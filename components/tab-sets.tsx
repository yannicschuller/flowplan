"use client";
// Tab sets (#1961, #1964, lib/tab-sets.ts): the open tabs saved under a
// name. One button at the end of the main view's tab bar opens the menu; the
// quick search saves and opens sets and updates the one in use
// (components/workspace-app.tsx), also when a single tab shows no bar. Both load with their first use.
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { ArrowsClockwise, CaretRight, Check, PencilSimple, Plus, Tabs, Trash } from "@phosphor-icons/react";
import { MAX_TAB_SET_NAME, type TabSet } from "@/lib/tab-sets";
import { tr } from "@/lib/locale-tag";
import { promptText } from "./confirm-dialog";
import type { FrameTabs } from "./frame-tabs";
import { useT } from "./i18n";
import { MenuContent, MenuSubContent } from "./menu-sheet";
import { safeCollisionPadding } from "./safe-area";
import { showToast, showUndo } from "./toast";

export type TabSetsContext = {
  tabs: FrameTabs;
  sets: readonly TabSet[];
  workspaceId: string;
  // Runs a command; null when it failed (the message is shown then).
  act: (command: Record<string, unknown>) => Promise<unknown>;
};

// Two sets with the same name could not be told apart.
const nameTaken = (sets: readonly TabSet[], own?: string) => (name: string) =>
  sets.some((set) => set.id !== own && set.name.toLowerCase() === name.trim().toLowerCase()) ? tr("Es gibt schon ein Tab-Set mit diesem Namen.", "There is already a tab set with this name.") : null;

export async function saveTabSet({ tabs, sets, workspaceId, act }: TabSetsContext) {
  const layout = tabs.setLayout();
  if (!layout) return;
  const name = await promptText(tr("Name des Tab-Sets:", "Name of the tab set:"), { confirm: tr("Speichern", "Save"), maxLength: MAX_TAB_SET_NAME, check: nameTaken(sets) });
  if (!name) return;
  const made = (await act({ action: "tabSet.create", workspaceId, name, layout })) as { id: string } | null;
  if (!made?.id) return;
  tabs.markSet(made.id);
  showToast({ text: tr(`Tab-Set „${name}“ gespeichert.`, `Tab set “${name}” saved.`) });
}

export function openTabSet({ tabs, sets }: TabSetsContext, set: TabSet) {
  const opened = tabs.openSet(set, sets);
  if (!opened) return void showToast({ text: tr("Keine Seite dieses Tab-Sets lässt sich noch öffnen.", "None of this tab set’s pages can be opened any more."), tone: "note" });
  // Tabs that are in no set would be gone.
  if (!opened.saved) showUndo(tr(`Tab-Set „${set.name}“ geöffnet.`, `Tab set “${set.name}” opened.`), opened.undo);
}

export async function updateTabSet({ tabs, act }: TabSetsContext, set: TabSet) {
  const layout = tabs.setLayout();
  const marked = tabs.usedSet();
  if (!layout || !(await act({ action: "tabSet.update", id: set.id, layout }))) return;
  tabs.markSet(set.id);
  const text = tr(`Tab-Set „${set.name}“ aktualisiert.`, `Tab set “${set.name}” updated.`);
  // Nothing of it could be opened any more: nothing to go back to.
  if (!set.layout.frames.length) return void showToast({ text });
  showUndo(text, async () => {
    if ((await act({ action: "tabSet.update", id: set.id, layout: set.layout })) && tabs.usedSet() === set.id) tabs.markSet(marked);
  });
}

export async function renameTabSet({ sets, act }: TabSetsContext, set: TabSet) {
  const name = await promptText(tr("Name des Tab-Sets:", "Name of the tab set:"), { value: set.name, confirm: tr("Umbenennen", "Rename"), maxLength: MAX_TAB_SET_NAME, check: nameTaken(sets, set.id) });
  if (name && name !== set.name) await act({ action: "tabSet.update", id: set.id, name });
}

export async function deleteTabSet({ tabs, workspaceId, act }: TabSetsContext, set: TabSet) {
  if (!(await act({ action: "tabSet.delete", id: set.id }))) return;
  const text = tr(`Tab-Set „${set.name}“ gelöscht.`, `Tab set “${set.name}” deleted.`);
  if (!set.layout.frames.length) return void showToast({ text });
  showUndo(text, async () => {
    const made = (await act({ action: "tabSet.create", workspaceId, name: set.name, layout: set.layout })) as { id: string } | null;
    // Still the set in use: again, under its new id.
    if (made?.id && tabs.usedSet() === set.id) tabs.markSet(made.id);
  });
}

export function TabSetsMenu(context: TabSetsContext) {
  const t = useT();
  const sets = [...context.sets].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
  // An action for one of the sets: which one, the submenu says.
  const forOne = (icon: React.ReactNode, label: string, run: (context: TabSetsContext, set: TabSet) => unknown, danger = false) => (
    <Dropdown.Sub>
      <Dropdown.SubTrigger className={`dropdown-item page-menu-sub-trigger${danger ? " danger" : ""}`}>
        {icon}
        {label}
        <CaretRight className="page-menu-sub-caret" aria-hidden="true" />
      </Dropdown.SubTrigger>
      <Dropdown.Portal>
        <MenuSubContent className="dropdown page-menu-sub" sideOffset={4} alignOffset={-4} collisionPadding={safeCollisionPadding()}>
          <div className="tab-sets-list">
            {sets.map((set) => (
              <Dropdown.Item key={set.id} className={`dropdown-item${danger ? " danger" : ""}`} onSelect={() => void run(context, set)}>
                <span className="tab-set-name">{set.name}</span>
              </Dropdown.Item>
            ))}
          </div>
        </MenuSubContent>
      </Dropdown.Portal>
    </Dropdown.Sub>
  );
  return (
    <Dropdown.Root modal={false}>
      <Dropdown.Trigger asChild>
        <button type="button" className="frame-tab-new" aria-label={t("Tab-Sets", "Tab sets")} title={t("Tab-Sets", "Tab sets")}>
          <Tabs size={14} weight="bold" />
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent className="dropdown" align="end" sideOffset={4} collisionPadding={safeCollisionPadding()} aria-label={t("Tab-Sets", "Tab sets")}>
          {sets.length > 0 && (
            <>
              <Dropdown.Label className="menu-label">{t("Tab-Sets", "Tab sets")}</Dropdown.Label>
              <Dropdown.RadioGroup className="tab-sets-list" value={context.tabs.tabSet ?? ""}>
                {sets.map((set) => (
                  <Dropdown.RadioItem key={set.id} value={set.id} className="dropdown-item" onSelect={() => openTabSet(context, set)}>
                    <Tabs />
                    <span className="tab-set-name">{set.name}</span>
                    <Dropdown.ItemIndicator className="dropdown-hint">
                      <Check size={14} aria-hidden />
                    </Dropdown.ItemIndicator>
                  </Dropdown.RadioItem>
                ))}
              </Dropdown.RadioGroup>
              <Dropdown.Separator className="dropdown-separator" />
            </>
          )}
          <Dropdown.Item className="dropdown-item" onSelect={() => void saveTabSet(context)}>
            <Plus />
            {t("Offene Tabs als Tab-Set speichern …", "Save open tabs as a tab set …")}
          </Dropdown.Item>
          {sets.length > 0 && (
            <>
              {forOne(<ArrowsClockwise />, t("Mit offenen Tabs aktualisieren", "Update with open tabs"), updateTabSet)}
              {forOne(<PencilSimple />, t("Umbenennen", "Rename"), renameTabSet)}
              {forOne(<Trash />, t("Löschen", "Delete"), deleteTabSet, true)}
            </>
          )}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
