"use client";
// Choosing a Flowlet's block for a dashboard tile, a database view or a
// whiteboard element (#1318): only blocks whose `surfaces` name the place.
import { useCallback, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import type { FlowletSurface } from "@/modules/shared/flowlet-manifest";
import type { FlowletPlacement } from "@/modules/shared/flowlet-surfaces";
import type { surfaceBlocks } from "@/modules/editor-kit/ui/plugin-block";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";

export type SurfaceBlock = Awaited<ReturnType<typeof surfaceBlocks>>[number];
// null while loading; empty where nothing fits or Flowlets are switched off.
export function useSurfaceBlocks(pageId: string | undefined, surface: FlowletSurface, enabled = true) {
  const [blocks, setBlocks] = useState<SurfaceBlock[] | null>(null);
  const load = useCallback(async () => {
    if (!enabled || !pageId) return null;
    // The block's own code (and the editor's with it) only when it is needed.
    const { surfaceBlocks } = await import("@/modules/editor-kit/ui/plugin-block");
    return await surfaceBlocks(pageId, surface);
  }, [pageId, surface, enabled]);
  useAbortableTask(load, {
    onSuccess: (list) => {
      if (list) setBlocks(list);
    },
    onError: () => setBlocks([]),
  });
  return blocks;
}
export const newPlacement = ({ plugin, block }: SurfaceBlock, bindings = ""): FlowletPlacement => ({
  pluginId: plugin.id,
  blockType: block.type,
  label: block.label.slice(0, 60),
  bindings,
  data: "null",
});
const keyOf = (pluginId?: string, blockType?: string) => (pluginId ? `${pluginId}|${blockType}` : "");

export function FlowletSelect({ blocks, value, onChange, ...rest }: { blocks: SurfaceBlock[]; value: Partial<FlowletPlacement> | undefined; onChange: (block: SurfaceBlock) => void; disabled?: boolean; "aria-label"?: string }) {
  const t = useT();
  const current = keyOf(value?.pluginId, value?.blockType);
  const known = blocks.some(({ plugin, block }) => keyOf(plugin.id, block.type) === current);
  return (
    <Select
      {...rest}
      value={current}
      onChange={(e) => {
        const chosen = blocks.find(({ plugin, block }) => keyOf(plugin.id, block.type) === e.target.value);
        if (chosen) onChange(chosen);
      }}
    >
      {!current && <option value="">{t("Auswählen …", "Choose …")}</option>}
      {/* A block that no longer offers this place, or is gone, stays chosen. */}
      {current && !known && <option value={current}>{value?.label || "Flowlet"}</option>}
      {blocks.map(({ plugin, block }) => (
        <option key={keyOf(plugin.id, block.type)} value={keyOf(plugin.id, block.type)}>
          {`${block.icon ? `${block.icon} ` : ""}${block.label} · ${plugin.name}`}
        </option>
      ))}
    </Select>
  );
}
