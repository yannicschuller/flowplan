"use client";
// The states of a task (#201, lib/task-status.ts), opened by a right click
// or a long press on its box (lib/document-schema.ts FlowTaskItem). The
// items and the hint below them are shared with the menu of a task in My
// tasks (#882, components/my-task-menu.tsx).
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { MenuContent } from "./menu-sheet";
import { useMemo, useState } from "react";
import { Check } from "@phosphor-icons/react";
import type { Editor } from "@tiptap/react";
import { safeCollisionPadding } from "./safe-area";
import { useT } from "./i18n";
import { STATUS_SYMBOL, TASK_STATUSES, continuedOn, shownStatusOf, statusName, uncontinuedAttrs, type TaskStatus } from "@/lib/task-status";
import { setTaskStatus } from "@/lib/task-status-commands";
import { formatCombo, isMacPlatform } from "@/lib/keymap";
import { heldNode, type HeldNode } from "@/lib/held-position";
import { scrollSnapshot, useFollowScroll } from "@/lib/scroll-follow";

export type TaskStatusTarget = { task: HeldNode | null; anchor: DOMRect };

// The box of a state, as in the editor (app/globals.css .task-status-icon).
export function TaskStatusIcon({ status }: { status: TaskStatus }) {
  return <span className="task-status-icon" data-status={status} aria-hidden />;
}

// The five states as radio items of a Radix menu, the current one ticked.
export function TaskStatusItems({ current, onChoose }: { current: TaskStatus; onChoose: (status: TaskStatus) => void }) {
  const t = useT();
  return (
    <Dropdown.RadioGroup value={current} onValueChange={(value) => onChoose(value as TaskStatus)}>
      {TASK_STATUSES.map((status) => (
        <Dropdown.RadioItem key={status} value={status} className="dropdown-item task-status-item">
          <TaskStatusIcon status={status} />
          <span className="task-status-name">{statusName(t, status)}</span>
          <kbd className="task-status-symbol">[{STATUS_SYMBOL[status]}]</kbd>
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
    <div className="task-status-hint">
      {t(`${formatCombo("Mod+L", isMacPlatform())}: nächster Status`, `${formatCombo("Mod+L", isMacPlatform())}: next status`)}
    </div>
  );
}

export function TaskStatusMenu({ editor, target, onClose }: { editor: Editor | null; target: TaskStatusTarget | null; onClose: () => void }) {
  const t = useT();
  // The anchor is the box's place when the menu opened (a fixed span); the
  // menu moves with the text from there while the page scrolls (#1189).
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const scroll = useMemo(() => (target && editor && !editor.isDestroyed ? scrollSnapshot(editor.view.dom) : null), [target]);
  useFollowScroll(content, scroll);
  if (!editor || !target) return null;
  // The task may move while the menu is open: others write above it.
  const taskNow = () => heldNode(editor.state, target.task) ?? -1;
  const pos = taskNow();
  const node = pos < 0 ? null : editor.state.doc.nodeAt(pos);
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
          className="task-status-anchor"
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
              setTaskStatus(editor.state, editor.view.dispatch, status, [taskNow()]);
              onClose();
            }}
          />
          {continued && (
            <>
              <Dropdown.Separator className="dropdown-separator" />
              <Dropdown.Item
                className="dropdown-item task-status-uncontinue"
                onSelect={() => {
                  const at = taskNow();
                  const now = at < 0 ? null : editor.state.doc.nodeAt(at);
                  if (now?.type.name === "taskItem")
                    editor.view.dispatch(editor.state.tr.setNodeMarkup(at, undefined, { ...now.attrs, ...uncontinuedAttrs(now.attrs) }));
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
