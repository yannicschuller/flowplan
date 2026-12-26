"use client";
// The ⋯ of a Flowlet in a card's heading, on the start page and on
// dashboards (#1730): the card is its frame and has its title, so the block
// draws no border and no caption there (`onMenu`, modules/flowlets/ui/flowlet-block.ts).
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Database, DotsThree, PencilSimple, PuzzlePiece } from "@phosphor-icons/react";
import type { FlowletMenuState } from "./flowlet-block";
import { ContextMenu } from "@/modules/ui/ui/context-menu";
import { useT } from "@/modules/i18n/ui/i18n";

const ICONS = { sources: Database, edit: PencilSimple };

export function FlowletMenu({ menu }: { menu: FlowletMenuState | null }) {
  const t = useT();
  const button = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  if (!menu?.actions.length) return null;
  const label = t("Flowlet-Menü", "Flowlet menu");
  return (
    <>
      <button
        ref={button}
        type="button"
        className="icon-button flowlet-menu-button"
        aria-label={label}
        title={menu.name}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setAt({ x: rect.right - 240, y: rect.bottom + 4 });
        }}
      >
        <DotsThree size={18} aria-hidden />
      </button>
      {/* Out of the card: a widget is a container, which a fixed menu would
          be placed in. */}
      {at &&
        createPortal(
          <ContextMenu
            x={at.x}
            y={at.y}
            label={label}
            onClose={() => {
              setAt(null);
              button.current?.focus({ preventScroll: true });
            }}
            items={[
              { icon: <PuzzlePiece size={16} />, label: menu.name, disabled: true, run: () => {} },
              "separator",
              ...menu.actions.map((action) => {
                const Icon = ICONS[action.id];
                return { icon: <Icon size={16} />, label: action.label, run: action.run };
              }),
            ]}
          />,
          document.body,
        )}
    </>
  );
}
