"use client";
// draw.io diagrams in the editor (#110, modules/document-model/drawio.ts). The block shows its
// stored picture; editing (button, double-click, Enter) opens draw.io in
// embed mode in a dialog. Saving there asks draw.io for the picture
// (xmlsvg export), cleans it (modules/document-model/drawio-svg.ts) and writes diagram and
// picture into the block in one step – undo takes it back.
import { useCallback, useEffectEvent, useRef, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import type { Editor } from "@tiptap/core";
import { useT } from "@/modules/i18n/ui/i18n";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { Modal } from "@/modules/ui/ui/ui";
import { diagramToolButton } from "@/modules/editor-kit/diagram-tools";
import { beginUndoStep, nodeTargetPosition, openedNode } from "@/modules/editor-kit/node-target";
import { onEditableChange } from "@/modules/editor-kit/ui/editor-editable";
import { DrawioBlock } from "@/modules/document-model/drawio-node";
import { mountDrawioPreview, drawioLabel } from "@/modules/drawio/drawio-preview";
import { ArrowsIn, ArrowsOut } from "@phosphor-icons/react";
import { drawioEditor } from "../editor-session";
import { drawioMaximized, setDrawioMaximized, useDrawioPrefs } from "@/modules/drawio/drawio-prefs";
import {
  MAX_DRAWIO_SVG,
  MAX_DRAWIO_XML,
  drawioDark,
  drawioEditorUrl,
  drawioImageUrl,
  parseDrawioMessage,
  svgFromDataUrl,
} from "@/modules/document-model/drawio";
import { requestExpand } from "@/modules/ui/expand-items";
import { drawioKeptOffline, warmDrawio } from "@/modules/drawio/drawio-offline";
import { PAGE_LOCALE, tr } from "@/modules/i18n/locale-tag";
import type { JsonValue } from "@/modules/shared/json-value";

export type DrawioTarget = {
  xml: string;
  getPos?: () => number | undefined;
};

export function drawioNodeView(onEdit: (target: DrawioTarget) => void) {
  return DrawioBlock.extend({
    addNodeView() {
      return ({ node, editor, getPos }) => {
        let current = node;
        if (editor.isEditable) warmDrawio(drawioEditor(), PAGE_LOCALE).catch((error) => {
          throw error;
        });
        const dom = document.createElement("div");
        dom.className = "drawio-block";
        dom.contentEditable = "false";
        const position = () => getPos();
        const edit = () => {
          if (!editor.isEditable || !drawioEditor()) return;
          onEdit({ xml: String(current.attrs.xml || ""), getPos: position });
        };
        const remove = () => {
          const pos = position();
          if (pos === undefined || !editor.isEditable) return;
          const at = editor.state.doc.nodeAt(pos);
          if (at?.type.name === "drawioBlock") editor.view.dispatch(editor.state.tr.delete(pos, pos + at.nodeSize));
        };
        const render = () => {
          const svg = String(current.attrs.svg || "");
          mountDrawioPreview(dom, svg, !!current.attrs.xml);
          const editable = editor.isEditable;
          dom.setAttribute("role", editable ? "button" : "figure");
          dom.setAttribute("aria-label", editable ? tr("draw.io-Diagramm bearbeiten", "Edit draw.io diagram") : drawioLabel());
          dom.tabIndex = editable ? 0 : -1;
          const tools = document.createElement("div");
          tools.className = "diagram-tools";
          tools.setAttribute("role", "toolbar");
          tools.setAttribute("aria-label", drawioLabel());
          // Enlarged in the viewer of images and diagrams (#1046), alone.
          if (svg) {
            const expand = diagramToolButton(tr("Diagramm vergrößern", "Expand diagram"), "⤢", () =>
              requestExpand({ from: expand, items: [{ kind: "diagram", url: drawioImageUrl(svg), title: drawioLabel() }] }),
            );
            tools.append(expand);
          }
          if (editable) {
            const button = diagramToolButton(tr("In draw.io bearbeiten", "Edit in draw.io"), tr("Bearbeiten", "Edit"), edit);
            if (!drawioEditor()) {
              button.disabled = true;
              button.title = tr("draw.io ist auf diesem Server nicht eingerichtet.", "draw.io is not set up on this server.");
            }
            tools.append(button, diagramToolButton(tr("Diagramm löschen", "Delete diagram"), "×", remove));
          }
          if (tools.childElementCount) dom.append(tools);
        };
        dom.addEventListener("dblclick", (event) => {
          if (((event.target instanceof Element ? event.target : null))?.closest?.(".diagram-tools")) return;
          event.preventDefault();
          edit();
        });
        dom.addEventListener("keydown", (event) => {
          if (event.target === dom && event.key === "Enter") {
            event.preventDefault();
            edit();
          }
        });
        render();
        const unsubscribe = onEditableChange(editor, render);
        return {
          dom,
          update(next) {
            if (next.type !== current.type) return false;
            const changed = next.attrs.svg !== current.attrs.svg || next.attrs.xml !== current.attrs.xml;
            current = next;
            if (changed) render();
            return true;
          },
          destroy: unsubscribe,
          ignoreMutation: () => true,
          // Clicks select the block (for the block menu and Backspace);
          // double-click, Enter and the tools belong to the view.
          stopEvent: (event) =>
            event.type === "dblclick" ||
            (event.type === "keydown" && event instanceof KeyboardEvent && event.key === "Enter") ||
            !!((event.target instanceof Element ? event.target : null))?.closest?.(".diagram-tools"),
        };
      };
    },
  });
}

function preloadDrawioCleaner() {
  import("@/modules/document-model/drawio-svg").catch(() => {
    if (navigator.onLine) console.debug("Diagram cleaner preload failed");
  });
}

export function DrawioEditorDialog({
  editor,
  target,
  onClose,
}: {
  editor: Editor | null;
  target: DrawioTarget;
  onClose: () => void;
}) {
  const t = useT();
  const config = drawioEditor();
  const prefs = useDrawioPrefs();
  // Fixed while the dialog is open: a new address would reload draw.io.
  const [src] = useState(
    () =>
      config
        ? drawioEditorUrl(config, {
            ui: prefs.ui,
            dark: drawioDark(prefs.theme, typeof document !== "undefined" && document.documentElement.dataset.theme === "dark"),
            lang: PAGE_LOCALE,
          })
        : "",
  );
  const frame = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "saving">("loading");
  const [problem, setProblem] = useState("");
  // Without a connection: draw.io loads only from this device's copy (#454).
  const [offlineAtOpen] = useState(() => typeof navigator !== "undefined" && !navigator.onLine);
  const [unreachable, setUnreachable] = useState<"" | "online-only" | "not-kept">(config && offlineAtOpen && !config.bundled ? "online-only" : "");
  const [bundledOffline] = useState(() => (config?.bundled && offlineAtOpen ? config : null));
  const checkOffline = useCallback(async (): Promise<typeof unreachable | null> => {
    if (!bundledOffline) return null;
    return (await drawioKeptOffline(bundledOffline)) ? "" : "not-kept";
  }, [bundledOffline]);
  useAbortableTask(checkOffline, {
    onSuccess: (found) => {
      if (found !== null) setUnreachable(found);
    },
    onError: console.error,
  });
  // The diagram as it was when the dialog opened (modules/editor-kit/node-target.ts).
  const [opened] = useState(() => (editor ? openedNode(editor.state, target) : null));
  const modified = useRef(false);
  const closeFromListener = useEffectEvent(onClose);

  const listenToFrame = useEffectEvent(() => {
    if (!config) return () => {};
    // The picture's cleaning is loaded while draw.io opens, not on saving –
    // a connection lost meanwhile does not stop the save.
    preloadDrawioCleaner();
    const origin = config.origin;
    let saving: string | null = null;
    // A fast Escape or backdrop click can beat the iframe's asynchronous
    // autosave message. Once focus enters the loaded editor, guard external
    // dismissal too. draw.io's own Save and Exit remain authoritative.
    let loaded = false;
    const guardFrameEdits = () => {
      if (loaded && frame.current && document.activeElement === frame.current) modified.current = true;
    };
    const post = (message: Record<string, JsonValue | undefined>) => frame.current?.contentWindow?.postMessage(JSON.stringify(message), origin);
    const fail = (text: string) => {
      saving = null;
      setState("ready");
      setProblem(text);
      post({ action: "spinner", show: false });
    };
    const apply = async (xml: string, exported: string) => {
      if (!xml || xml.length > MAX_DRAWIO_XML) return fail(t("Das Diagramm ist zu groß, um es hier zu speichern.", "The diagram is too large to be saved here."));
      const { sanitizeDrawioSvg } = await import("@/modules/document-model/drawio-svg");
      const svg = sanitizeDrawioSvg(exported);
      if (!svg || svg.length > MAX_DRAWIO_SVG)
        return fail(
          exported.length > MAX_DRAWIO_SVG
            ? t("Das Diagramm ist zu groß, um es hier zu speichern.", "The diagram is too large to be saved here.")
            : t("draw.io hat kein Bild des Diagramms geliefert.", "draw.io did not return a picture of the diagram."),
        );
      if (!editor?.isEditable) return fail(t("Das Dokument kann nicht bearbeitet werden.", "The document cannot be edited."));
      if (target.getPos) {
        const pos = nodeTargetPosition(editor.state, target, opened);
        const node = pos === undefined ? null : editor.state.doc.nodeAt(pos);
        if (pos === undefined || node?.type.name !== "drawioBlock" || node.attrs.xml !== target.xml)
          return fail(
            t(
              "Dieses Diagramm wurde inzwischen geändert oder gelöscht. Deine Änderungen sind noch in draw.io geöffnet – exportiere sie dort, bevor du schließt.",
              "This diagram was changed or deleted in the meantime. Your changes are still open in draw.io – export them there before closing.",
            ),
          );
        beginUndoStep(editor.state);
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, xml, svg }));
      } else {
        beginUndoStep(editor.state);
        editor.chain().focus().insertContent({ type: "drawioBlock", attrs: { xml, svg } }).run();
      }
      modified.current = false;
      closeFromListener();
    };
    const listener = (event: MessageEvent) => {
      if (event.origin !== origin || !frame.current || event.source !== frame.current.contentWindow) return;
      const message = parseDrawioMessage(event.data);
      if (!message) return;
      switch (message.event) {
        case "init":
          // autosave: draw.io tells about every change, so closing the
          // dialog can ask before throwing changes away.
          post({ action: "load", xml: target.xml, autosave: 1, title: drawioLabel() });
          return;
        case "load":
          loaded = true;
          setState("ready");
          return;
        case "autosave":
          modified.current = true;
          return;
        case "save":
          if (saving !== null) return;
          saving = message.xml;
          setProblem("");
          setState("saving");
          post({ action: "export", format: "xmlsvg", spinKey: "saving" });
          return;
        case "export":
          if (saving === null) return;
          apply(saving || message.xml, svgFromDataUrl(message.data)).catch(() =>
            fail(t("Das Diagramm konnte nicht gespeichert werden. Versuche es noch einmal.", "The diagram could not be saved. Try again.")),
          );
          return;
        case "exit":
          modified.current = false;
          closeFromListener();
          return;
      }
    };
    window.addEventListener("message", listener);
    window.addEventListener("blur", guardFrameEdits);
    return () => {
      window.removeEventListener("message", listener);
      window.removeEventListener("blur", guardFrameEdits);
    };
  });
  useSubscription(() => listenToFrame(), []);

  const dismiss = async () => {
    if (modified.current && !(await confirmDanger(t("Änderungen am Diagramm verwerfen?", "Discard changes to the diagram?"), t("Verwerfen", "Discard")))) return;
    onClose();
  };
  // Maximized: the dialog fills the window (safe areas kept free); the
  // choice stays on this device. Only the frame around draw.io changes –
  // the iframe stays, so nothing in draw.io is reloaded or lost.
  const [maximized, setMaximized] = useState(drawioMaximized);
  const toggleSize = () => {
    setDrawioMaximized(!maximized);
    setMaximized(!maximized);
  };
  const sizeLabel = maximized ? t("Verkleinern", "Restore size") : t("Maximieren", "Maximize");
  const sizeClasses = maximized ? "drawio-maximized drawio-fullscreen" : "drawio-windowed drawio-phone:drawio-fullscreen";
  return (
    <Modal sheet={false}
      open
      wide
      className={`drawio-dialog drawio-heading flex max-h-none flex-col ${sizeClasses}`}
      title={t("draw.io-Diagramm", "draw.io diagram")}
      actions={
        <button
          type="button"
          className="icon-button drawio-size"
          aria-pressed={maximized}
          aria-label={sizeLabel}
          title={sizeLabel}
          onClick={toggleSize}
        >
          {maximized ? <ArrowsIn size={18} /> : <ArrowsOut size={18} />}
        </button>
      }
      onClose={dismiss}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        editor?.commands.focus();
      }}
    >
      {config?.external && (
        <p className="drawio-privacy mx-0 mt-0 mb-2.5 text-[0.8125rem] text-secondary-text">
          {t(
            "Während du bearbeitest, wird der Inhalt des Diagramms an diagrams.net (draw.io) gesendet. Zum Anzeigen braucht K-Note diagrams.net nicht.",
            "While you edit, the diagram's content is sent to diagrams.net (draw.io). K-Note does not need diagrams.net to show it.",
          )}
        </p>
      )}
      {unreachable && (
        <p className="drawio-privacy mx-0 mt-0 mb-2.5 text-[0.8125rem] text-secondary-text" role="alert">
          {unreachable === "online-only"
            ? t(
                "Ohne Verbindung kann draw.io nicht geladen werden. Deine Diagramme bleiben als Bilder sichtbar.",
                "draw.io cannot be loaded without a connection. Your diagrams stay visible as pictures.",
              )
            : t(
                "draw.io ist auf diesem Gerät noch nicht offline gespeichert. Öffne den Editor einmal mit Verbindung, dann geht es auch ohne.",
                "draw.io is not stored on this device for offline use yet. Open the editor once while online, then it also works without a connection.",
              )}
        </p>
      )}
      {problem && (
        <p className="math-validation text-danger wrap-anywhere text-md" role="alert">
          {problem}
        </p>
      )}
      {config ? (
        <div className="drawio-frame min-h-0 flex-1 overflow-hidden rounded-[0.4375rem] border border-solid border-border" data-state={state}>
          <iframe
            className="block h-full w-full [border:0]"
            ref={frame}
            src={src}
            title={t("draw.io-Editor", "draw.io editor")}
            referrerPolicy="no-referrer"
            allow="clipboard-read; clipboard-write"
            sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-downloads allow-forms allow-modals"
          />
        </div>
      ) : (
        <p role="alert">{t("draw.io ist auf diesem Server nicht eingerichtet.", "draw.io is not set up on this server.")}</p>
      )}
    </Modal>
  );
}
