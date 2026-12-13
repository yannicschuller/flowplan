import { Node } from "@tiptap/core";
import { blockIdOf } from "@/modules/document-model/block-ids";
// A number from a database for dashboards (modules/editor-kit/ui/metric-view.ts draws
// and configures it). The query is stored as JSON in data-metric.
export const MetricBlock = Node.create({
  name: "metricBlock",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return { metric: { default: "{}" } };
  },
  parseHTML: () => [
    { tag: "div[data-metric]", getAttrs: (element) => ({ metric: element.getAttribute("data-metric") || "{}" }) },
  ],
  renderHTML: ({ node, HTMLAttributes }) => ["div", { ...blockIdOf(HTMLAttributes), "data-metric": node.attrs.metric, class: "metric-block" }],
});
