// The preview of a draft in the Flowlet editor (#1318, modules/flowlets/flowlet-drafts.ts
// previewDraft): the block's usual frame and protocol
// (modules/flowlets/ui/flowlet-block.ts) with sample records (modules/flowlets/flowlet-samples.ts).
// Real records come in only for a data source the author binds here; they
// are then read with the author's rights, and never changed.
import { tr } from "@/modules/i18n/locale-tag";
import { serverMessage } from "@/modules/i18n/server-message";
import { sampleRecords } from "@/modules/flowlets/flowlet-samples";
import type { RecordQuery } from "@/modules/shared/flowlet-manifest";
import { mountFlowlet } from "./flowlet-block";
import { showToast } from "@/modules/ui/ui/toast";
import type { PluginInfo } from "@/modules/shared/plugin-info";

export function mountPreview(element: HTMLElement, options: { plugin: PluginInfo; blockType: string; workspaceId: string; data: string; bindings: string; onData: (data: string) => void; onBindings: (bindings: string) => void }) {
  const { plugin } = options;
  const samples = sampleRecords(plugin.dataSources || {}, tr("Beispiel", "Example"));
  const grants = plugin.consent?.approved || [];
  return mountFlowlet(element, {
    plugin,
    blockType: options.blockType,
    label: "",
    data: options.data,
    bindings: options.bindings,
    editable: true,
    workspaceId: options.workspaceId,
    onData: options.onData,
    onBindings: options.onBindings,
    preview: {
      async records(op, source, extra, binding) {
        if (binding) {
          if (op !== "query") throw new Error(tr("In der Vorschau werden echte Datensätze nur gelesen.", "The preview only reads real records."));
          const response = await fetch("/api/flowlets/drafts/records", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ pluginId: plugin.id, hash: plugin.hash, source, binding, query: extra.query }),
          });
          const body = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(serverMessage(body.error) || `http-${response.status}`);
          return body;
        }
        if (op === "query") return samples.query(source, extra.query || ({} as RecordQuery));
        const values = (extra.values || {}) as Record<string, unknown>;
        return { record: op === "create" ? samples.create(source, values) : samples.update(source, extra.recordId || "", values) };
      },
      context: () => ({
        ...(grants.includes("page.read") ? { page: { id: "00000000-0000-4000-8000-000000000000", title: tr("Beispielseite", "Example page") } } : {}),
        ...(grants.includes("user.self") ? { user: { id: "00000000-0000-4000-8000-000000000001", name: "Ada" } } : {}),
      }),
      opened: () => showToast({ text: tr("Vorschau: Im Block öffnet sich hier eine Seite.", "Preview: in the block, a page opens here.") }),
    },
  });
}
