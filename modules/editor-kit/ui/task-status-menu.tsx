"use client";
// The states of a task (#201, modules/document-model/task-status.ts), opened by a right click
// or a long press on its box (modules/document-model/document-schema.ts FlowTaskItem). The
// items and the hint below them are shared with the menu of a task in My
// tasks (#882, modules/tasks/ui/my-task-menu.tsx).
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { useMemo, useState } from "react";
import { Check } from "@phosphor-icons/react";
import type { Editor } from "@tiptap/react";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { useT } from "@/modules/i18n/ui/i18n";
import { STATUS_SYMBOL, TASK_STATUSES, continuedOn, shownStatusOf, statusName, uncontinuedAttrs, type TaskStatus } from "@/modules/document-model/task-status";
import { setTaskStatus } from "@/modules/document-model/task-status-commands";
import { formatCombo, isMacPlatform } from "@/modules/ui/keymap";
import { scrollSnapshot, useFollowScroll } from "@/modules/ui/scroll-follow";
import { useMedia } from "@/modules/ui/ui/use-media";
import { SHEET_MEDIA } from "@/modules/ui/sheet-media";

export type TaskStatusTarget = { pos: number; anchor: DOMRect };

// The box of a state, as in the editor (app/globals.css .task-status-icon).
export function TaskStatusIcon({ status }: { status: TaskStatus }) {
  return <span className="task-status-icon" data-status={status} aria-hidden />;
}

// The five states as radio items of a Radix menu, the current one ticked.
export function TaskStatusItems({ current, onChoose }: { current: TaskStatus; onChoose: (status: TaskStatus) => void }) {
  const t = useT();
  return (
    <Dropdown.RadioGroup value={current} onValueChange={(value) => {
        const status = TASK_STATUSES.find((item) => item === value);
        if (status) onChoose(status);
      }}>
      {TASK_STATUSES.map((status) => (
        <Dropdown.RadioItem key={status} value={status} className="dropdown-item task-status-item">
          <TaskStatusIcon status={status} />
          <span className="task-status-name flex-1">{statusName(t, status)}</span>
          <kbd className="task-status-symbol text-muted-foreground [background:none] [border:0] p-[0]">[{STATUS_SYMBOL[status]}]</kbd>
          <Dropdown.ItemIndicator className="task-status-check">
            <Check size={14} weight="bold" />
          </Dropdown.ItemIndicator>
        </Dropdown.RadioItem>
      ))}
    </Dropdown.RadioGroup>
  );
}
// "Ctrl + L: next status" below the states.
export function TaskStatusHint() {
  const t = useT();
  return (
    <div className="task-status-hint p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-10)_theme(--spacing-fixed-4)] [font-size:var(--text-sm)] text-muted-foreground [border-top:theme(--spacing-fixed-1)_solid_var(--border)] mt-fixed-4">
      {t(`${formatCombo("Mod+L", isMacPlatform())}: nächster Status`, `${formatCombo("Mod+L", isMacPlatform())}: next status`)}
    </div>
  );
}

export function TaskStatusMenu({ editor, target, onClose }: { editor: Editor | null; target: TaskStatusTarget | null; onClose: () => void }) {
  // safeCollisionPadding() reads the device's safe areas, which change when
  // the screen turns: each opening measures them again.
  "use no memo";
  const t = useT();
  // The anchor is the box's place when the menu opened (a fixed span); the
  // menu moves with the text from there while the page scrolls (#1189).
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const scroll = useMemo(() => (target && editor && !editor.isDestroyed ? scrollSnapshot(editor.view.dom) : null), [target, editor]);
  // On phones the menu is a sheet at the bottom edge: nothing to follow.
  const phone = useMedia(SHEET_MEDIA);
  useFollowScroll(content, phone ? null : scroll);
  if (!editor || !target) return null;
  const node = editor.state.doc.nodeAt(target.pos);
  if (node?.type.name !== "taskItem") return null;
  // A continued journal task (#536): the state it shows on its day.
  const current = shownStatusOf(node.attrs);
  const continued = !!continuedOn(node.attrs);
  const { anchor } = target;
  return (
    <Dropdown.Root open modal={false} onOpenChange={(open) => !open && onClose()}>
      <Dropdown.Trigger asChild>
        <span
          aria-hidden
          className="task-status-anchor position-fixed pointer-events-none"
          style={{ left: anchor.left, top: anchor.top, width: anchor.width, height: anchor.height }}
        />
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent
          ref={setContent}
          collisionPadding={safeCollisionPadding()}
          className="dropdown task-status-menu"
          align="start"
          sideOffset={6}
          aria-label={t("Status der Aufgabe", "Task status")}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            editor.commands.focus(undefined, { scrollIntoView: false });
          }}
        >
          <TaskStatusItems
            current={current}
            onChoose={(status) => {
              setTaskStatus(editor.state, editor.view.dispatch, status, [target.pos]);
              onClose();
            }}
          />
          {continued && (
            <>
              <Dropdown.Separator className="dropdown-separator" />
              <Dropdown.Item
                className="dropdown-item task-status-uncontinue"
                onSelect={() => {
                  const now = editor.state.doc.nodeAt(target.pos);
                  if (now?.type.name === "taskItem")
                    editor.view.dispatch(editor.state.tr.setNodeMarkup(target.pos, undefined, { ...now.attrs, ...uncontinuedAttrs(now.attrs) }));
                  onClose();
                }}
              >
                {t("Nicht mehr als weitergeführt markieren", "Unmark as continued")}
              </Dropdown.Item>
            </>
          )}
          <TaskStatusHint />
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
