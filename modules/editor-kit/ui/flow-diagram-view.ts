// The flow diagram in the editor (#427): drawn from its text; "Edit" opens
// the text below it, the diagram follows while typing, problems are listed
// by line. Changes are saved to the block a moment after typing stops.
import { FlowDiagram } from "@/modules/document-model/flow-diagram-node";
import { MAX_FLOW_SOURCE, MAX_FLOW_UNIT, flowSvg, parseFlow } from "@/modules/document-model/flow-diagram";
import { tr } from "@/modules/i18n/locale-tag";
import { onEditableChange, nodeViewStopsEvent } from "./editor-editable";
import { cn } from "@/modules/ui/cn";

// The text fields' look (unit U4+, Tailwind): the type as the old `font` shorthand set it.
const FIELD_LABEL = cn("display-grid gap-1 m-0 text-secondary-text font-ui text-sm-plus font-semibold leading-[normal] [font-variant-ligatures:normal] [font-feature-settings:normal]");
const FIELD =
  cn("min-w-0 px-2 py-1.5 border border-border rounded-control bg-background text-foreground font-code text-md font-normal leading-[1.5] [font-variant-ligatures:none] [font-feature-settings:'calt'_0,'liga'_0]");

// The next flow diagram that appears opens its text, focused (set by the
// slash command right before inserting one).
let openNext = false;
export const openNextFlowDiagram = () => {
  openNext = true;
};

export const FlowDiagramView = FlowDiagram.extend({
  addNodeView() {
    return ({ node, editor, getPos }) => {
      let current = node;
      let source = String(node.attrs.source || ""),
        unit = String(node.attrs.unit || "");
      const saved = { source, unit };
      const dom = document.createElement("div");
      dom.className = "flow-diagram";
      dom.contentEditable = "false";
      const stage = document.createElement("div");
      stage.className = cn("leading-[0]");
      const controls = document.createElement("div");
      controls.className = cn("display-grid gap-2 mt-2 empty:hidden");
      dom.append(stage, controls);
      let open = openNext || (!source.trim() && editor.isEditable);
      const focus = openNext;
      openNext = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let errors: HTMLUListElement | null = null;

      const draw = () => {
        const graph = parseFlow(source);
        stage.innerHTML = flowSvg(graph, { unit });
        if (errors) {
          errors.replaceChildren(
            ...graph.errors.slice(0, 20).map((e) => {
              const item = document.createElement("li");
              item.textContent = tr(`Zeile ${e.line}: ${e.message}`, `Line ${e.line}: ${e.message}`);
              return item;
            }),
          );
          errors.hidden = !graph.errors.length;
        }
      };
      const save = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          const pos = getPos();
          if (pos === undefined || !editor.isEditable) return;
          const at = editor.state.doc.nodeAt(pos);
          if (at?.type.name !== "flowDiagram" || (at.attrs.source === source && at.attrs.unit === unit)) return;
          saved.source = source;
          saved.unit = unit;
          editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...at.attrs, source, unit }));
        }, 400);
      };
      const renderControls = (focusText = false) => {
        controls.replaceChildren();
        errors = null;
        if (!editor.isEditable) return;
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = cn("flow-toggle [justify-self:start] px-2 py-1 rounded-control text-md text-secondary-text hover:bg-hover hover:text-foreground");
        toggle.textContent = open ? tr("Fertig", "Done") : tr("Flüsse bearbeiten", "Edit flows");
        toggle.setAttribute("aria-expanded", String(open));
        toggle.addEventListener("click", (event) => {
          event.preventDefault();
          open = !open;
          renderControls(open);
        });
        controls.append(toggle);
        if (!open) return;
        const panel = document.createElement("div");
        panel.className = cn("flow-editor display-grid gap-2");
        const textLabel = document.createElement("label");
        textLabel.className = FIELD_LABEL;
        const textTitle = document.createElement("span");
        textTitle.textContent = tr("Flüsse – eine Zeile pro Fluss", "Flows – one line per flow");
        const text = document.createElement("textarea");
        text.className = cn(FIELD, "resize-y");
        text.value = source;
        text.rows = Math.min(16, Math.max(6, source.split("\n").length + 1));
        text.maxLength = MAX_FLOW_SOURCE;
        text.spellcheck = false;
        text.placeholder = tr("Hauptjob -> Budget: 2750\nBudget -> Fixkosten: 1.100,00\nFixkosten #f5c542", "Salary -> Budget: 2750\nBudget -> Fixed costs: 1,100.00\nFixed costs #f5c542");
        text.addEventListener("input", () => {
          source = text.value;
          draw();
          save();
        });
        textLabel.append(textTitle, text);
        const unitLabel = document.createElement("label");
        unitLabel.className = FIELD_LABEL;
        const unitTitle = document.createElement("span");
        unitTitle.textContent = tr("Einheit (optional)", "Unit (optional)");
        const unitInput = document.createElement("input");
        unitInput.className = cn(FIELD, "max-w-40");
        unitInput.value = unit;
        unitInput.maxLength = MAX_FLOW_UNIT;
        unitInput.placeholder = tr("z. B. €", "e.g. €");
        unitInput.addEventListener("input", () => {
          unit = unitInput.value;
          draw();
          save();
        });
        unitLabel.append(unitTitle, unitInput);
        errors = document.createElement("ul");
        errors.className = cn("py-1.5 pr-2.5 rounded-[0.4375rem] bg-hover text-signal text-sm-plus");
        errors.setAttribute("role", "status");
        errors.setAttribute("aria-label", tr("Probleme im Sankey-Diagramm", "Problems in the Sankey diagram"));
        const help = document.createElement("p");
        help.className = cn("text-muted-foreground text-sm");
        help.textContent = tr(
          "„Quelle -> Ziel: Betrag“ (auch → und Dezimalkomma). Gleiche Paare werden addiert. Farbe eines Knotens: „Name #f5c542“. Zeilen mit // sind Kommentare.",
          "“Source -> Target: amount” (→ and decimal commas work too). Equal pairs add up. A node's colour: “Name #f5c542”. Lines starting with // are comments.",
        );
        panel.append(textLabel, unitLabel, errors, help);
        controls.append(panel);
        draw();
        if (focusText) requestAnimationFrame(() => text.focus());
      };
      renderControls(focus);
      draw();
      // Reading mode on or off: the controls come and go.
      const unsubscribe = onEditableChange(editor, () => {
        renderControls();
        draw();
      });
      return {
        dom,
        update(next) {
          if (next.type !== current.type) return false;
          const outside =
            (next.attrs.source !== current.attrs.source && next.attrs.source !== saved.source) ||
            (next.attrs.unit !== current.attrs.unit && next.attrs.unit !== saved.unit);
          current = next;
          if (outside) {
            // A change from elsewhere (another person, undo); text being
            // typed in keeps its state until the next save.
            const typing = controls.contains(document.activeElement);
            source = saved.source = String(next.attrs.source || "");
            unit = saved.unit = String(next.attrs.unit || "");
            if (!typing) renderControls();
            draw();
          }
          return true;
        },
        destroy() {
          unsubscribe();
          clearTimeout(timer);
        },
        ignoreMutation: () => true,
        stopEvent: nodeViewStopsEvent,
      };
    };
  },
});
