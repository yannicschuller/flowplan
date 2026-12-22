// The number card of a dashboard: label, big number, source. In the editor
// a gear opens the settings in the card itself (database, view,
// calculation, property, label). The number is fetched from the server –
// only for people who can read the database – and refreshed every minute.
import { MetricBlock } from "@/modules/document-model/metric-node";
import { onEditableChange, nodeViewStopsEvent } from "./editor-editable";
import { cn } from "@/modules/ui/cn";
import { tr } from "@/modules/i18n/locale-tag";
import { checkEditorResponse, editorFailure } from "./editor-refusal";
import { z } from "zod";

export type MetricConfig = {
  source?: string;
  view?: string;
  aggregate?: "count" | "sum" | "average" | "min" | "max";
  field?: string;
  label?: string;
};
type Source = { id: string; title: string; views: { id: string; name: string }[]; numbers: { id: string; name: string }[] };

const metricText = z.string().optional().catch(undefined);
const storedMetric = z.looseObject({
  source: metricText,
  view: metricText,
  aggregate: z.enum(["count", "sum", "average", "min", "max"]).optional().catch(undefined),
  field: metricText,
  label: metricText,
});
export function parseMetric(value: string | null | undefined): MetricConfig {
  try {
    const data = JSON.parse(value || "{}");
    return storedMetric.safeParse(data).data ?? {};
  } catch {
    return {};
  }
}
// i18n-table: 2 – [key, German, English]
const aggregates: [NonNullable<MetricConfig["aggregate"]>, string, string][] = [
  ["count", "Anzahl Einträge", "Number of records"],
  ["sum", "Summe", "Sum"],
  ["average", "Durchschnitt", "Average"],
  ["min", "Minimum", "Minimum"],
  ["max", "Maximum", "Maximum"],
];

// The card's parts (unit U4+, Tailwind). The block itself keeps .metric-block
// of app/globals.css: exports draw it too (metric-node.ts).
const CARD = cn("relative px-4 pt-3.5 pb-3");
// metric-label, metric-value: hooks of tests/browser/dashboard-metric.spec.ts.
const LABEL = cn("metric-label pr-7 text-secondary-text font-ui text-sm-plus font-semibold leading-[normal] tracking-[0.01em] [font-variant-ligatures:normal] [font-feature-settings:normal]");
const VALUE = cn("metric-value mt-1 text-foreground font-display text-[2.5rem] font-display-face leading-[1.05] [font-variant-ligatures:normal] [font-feature-settings:normal] tabular-nums wrap-anywhere");
const CAPTION = cn("mt-1.5 min-h-compact-line text-muted-foreground text-sm");
const GEAR =
  cn("absolute top-2 right-2 w-6.5 h-6.5 p-0 rounded-control text-muted-foreground text-base opacity-0 [transition:opacity_var(--motion-base)] group-hover:opacity-100 focus-visible:opacity-100 [.ProseMirror-selectednode_&]:opacity-100 hover:bg-hover hover:text-foreground hover-none:opacity-100");
const SETTINGS =
  cn("display-grid gap-2 px-4 pt-3 pb-3.5 border-t border-t-border bg-surface rounded-b-[0.75rem] text-md text-secondary-text [&[hidden]]:hidden");
const FIELD = cn("display-grid gap-0.75 [&_span]:font-semibold [&_span]:text-sm [&_select]:w-full [&_select]:min-w-0 [&_input]:w-full [&_input]:min-w-0");
const DONE = cn("[justify-self:start] px-3 py-1.25 rounded-control [background:var(--blue)] text-primary-foreground font-semibold");

// Draws the card into `element`. `pageId` is the page the card is on (for
// choosing a source); `onChange` saves settings in the editor.
export function mountMetric(
  element: HTMLElement,
  initial: MetricConfig,
  options: { editable: boolean; pageId?: string; onChange?: (config: MetricConfig) => void },
) {
  let config = { ...initial };
  let sources: Source[] | null = null;
  let editing = options.editable && !config.source;
  // group: the gear shows while the block is hovered.
  element.classList.add("metric-block", "group");
  element.innerHTML = "";
  const card = document.createElement("div");
  card.className = CARD;
  const settings = document.createElement("div");
  settings.className = SETTINGS;
  element.append(card, settings);

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  let request = 0;
  let settingsRequest = 0;
  function refresh() {
    const id = ++request;
    card.innerHTML = "";
    const label = el("div", LABEL, config.label || tr("Kennzahl", "Metric"));
    const value = el("div", VALUE, "…");
    const caption = el("div", CAPTION);
    card.append(label, value, caption);
    if (options.editable) {
      const gear = el("button", GEAR, "⚙");
      gear.type = "button";
      gear.title = tr("Kennzahl einstellen", "Configure metric");
      gear.setAttribute("aria-label", gear.title);
      gear.addEventListener("click", () => {
        editing = !editing;
        renderSettings();
      });
      card.append(gear);
    }
    if (!config.source) {
      value.textContent = "–";
      caption.textContent = tr("Noch keine Datenbank gewählt.", "No database chosen yet.");
      return;
    }
    const params = new URLSearchParams({ source: config.source, aggregate: config.aggregate || "count" });
    if (config.view) params.set("view", config.view);
    if (config.field) params.set("field", config.field);
    fetch(`/api/dashboard-metric?${params}`, { cache: "no-store" })
      .then(async (response) => {
        if (id !== request) return;
        if (response.status === 401) {
          value.textContent = "–";
          caption.textContent = tr("Nur für angemeldete Mitglieder.", "Only for signed-in members.");
          return;
        }
        await checkEditorResponse(response);
        const data = await response.json();
        if (id !== request) return;
        if (!data?.formatted) {
          value.textContent = "–";
          caption.textContent = tr("Das hat nicht geklappt.", "That didn't work.");
          return;
        }
        value.textContent = data.formatted;
        caption.textContent = [data.source, data.view].filter(Boolean).join(" · ");
        const kind = aggregates.find(([k]) => k === (config.aggregate || "count"));
        if (!config.label && kind) label.textContent = tr(kind[1], kind[2]) + (data.field ? ` · ${data.field}` : "");
      })
      .catch((error) => {
        if (id !== request) return;
        value.textContent = "–";
        caption.textContent = editorFailure(error);
      });
  }
  function renderSettings() {
    const id = ++settingsRequest;
    settings.innerHTML = "";
    settings.hidden = !editing;
    if (!editing || !options.pageId) return;
    if (!sources) {
      settings.textContent = tr("Datenbanken werden geladen …", "Loading databases …");
      fetch(`/api/dashboard-sources?page=${options.pageId}`, { cache: "no-store" })
        .then(async (response) => {
          await checkEditorResponse(response);
          const loaded: Source[] = await response.json();
          if (id !== settingsRequest) return;
          if (!Array.isArray(loaded)) throw new TypeError();
          sources = loaded;
          drawSettings(loaded);
        })
        .catch((error) => {
          if (id !== settingsRequest) return;
          sources = null;
          const retry = el("button", DONE, tr("Erneut versuchen", "Retry"));
          retry.type = "button";
          retry.addEventListener("click", renderSettings);
          settings.replaceChildren(editorFailure(error), retry);
        });
      return;
    }
    drawSettings(sources);
  }
  function drawSettings(available: Source[]) {
    settings.replaceChildren();
    const source = available.find((s) => s.id === config.source);
    const select = (labelText: string, values: [string, string][], current: string, change: (v: string) => void) => {
      const label = el("label", FIELD);
      label.append(el("span", undefined, labelText));
      const input = el("select");
      for (const [v, text] of values) {
        const option = el("option", undefined, text);
        option.value = v;
        option.selected = v === current;
        input.append(option);
      }
      input.addEventListener("change", () => change(input.value));
      label.append(input);
      settings.append(label);
    };
    const update = (next: MetricConfig) => {
      config = next;
      options.onChange?.(config);
      refresh();
      renderSettings();
    };
    select(
      tr("Datenbank", "Database"),
      [["", tr("Auswählen …", "Choose …")], ...available.map((s): [string, string] => [s.id, s.title || tr("Ohne Titel", "Untitled")])],
      config.source || "",
      (v) => update({ ...config, source: v || undefined, view: "", field: "" }),
    );
    if (source) {
      select(
        tr("Ansicht (Filter)", "View (filters)"),
        [["", tr("Alle Einträge", "All records")], ...source.views.map((v): [string, string] => [v.id, v.name])],
        config.view || "",
        (v) => update({ ...config, view: v }),
      );
      select(
        tr("Berechnung", "Calculation"),
        aggregates.filter(([k]) => k === "count" || source.numbers.length).map(([k, de, en]) => [k, tr(de, en)]),
        config.aggregate || "count",
        (v) => {
          const aggregate = aggregates.find(([key]) => key === v)?.[0];
          if (aggregate) update({ ...config, aggregate, field: aggregate === "count" ? "" : config.field || source.numbers[0]?.id });
        },
      );
      if ((config.aggregate || "count") !== "count")
        select(
          tr("Eigenschaft", "Property"),
          source.numbers.map((f): [string, string] => [f.id, f.name]),
          config.field || source.numbers[0]?.id || "",
          (v) => update({ ...config, field: v }),
        );
    }
    const label = el("label", FIELD);
    label.append(el("span", undefined, tr("Beschriftung", "Label")));
    const input = el("input");
    input.value = config.label || "";
    input.maxLength = 80;
    input.placeholder = tr("z. B. Offene Tickets", "e.g. Open tickets");
    input.addEventListener("change", () => update({ ...config, label: input.value.trim() || undefined }));
    label.append(input);
    settings.append(label);
    const done = el("button", DONE, tr("Fertig", "Done"));
    done.type = "button";
    done.addEventListener("click", () => {
      editing = false;
      renderSettings();
    });
    settings.append(done);
  }
  refresh();
  renderSettings();
  const timer = setInterval(() => {
    if (document.visibilityState === "visible") refresh();
  }, 60_000);
  return {
    update(next: MetricConfig) {
      config = { ...next };
      refresh();
    },
    destroy() {
      request++;
      settingsRequest++;
      clearInterval(timer);
      element.innerHTML = "";
    },
  };
}

export const MetricView = MetricBlock.extend<{ pageId: string }>({
  addOptions() {
    return { pageId: "" };
  },
  addNodeView() {
    const pageId = this.options.pageId;
    return ({ node, editor, getPos }) => {
      let current = node;
      let saved = z.string().safeParse(node.attrs.metric).data;
      const dom = document.createElement("div");
      dom.contentEditable = "false";
      const mount = () =>
        mountMetric(dom, parseMetric(current.attrs.metric), {
          editable: editor.isEditable,
          pageId,
          onChange: (config) => {
            const pos = getPos();
            if (pos === undefined || !editor.isEditable) return;
            const at = editor.state.doc.nodeAt(pos);
            if (at?.type.name !== "metricBlock") return;
            saved = JSON.stringify(config);
            editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...at.attrs, metric: saved }));
          },
        });
      let handle = mount();
      // Reading mode on or off: the settings come and go (issue #67).
      const unsubscribe = onEditableChange(editor, () => {
        handle.destroy();
        handle = mount();
      });
      return {
        dom,
        update(next) {
          if (next.type !== current.type) return false;
          if (next.attrs.metric !== current.attrs.metric && next.attrs.metric !== saved) handle.update(parseMetric(next.attrs.metric));
          current = next;
          return true;
        },
        destroy: () => {
          unsubscribe();
          handle.destroy();
        },
        ignoreMutation: () => true,
        stopEvent: nodeViewStopsEvent,
      };
    };
  },
});
