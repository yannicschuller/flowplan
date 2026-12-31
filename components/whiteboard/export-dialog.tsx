"use client";
// "Exportieren …": the whole board, the selection or one frame as PNG (1×,
// 2×, 4×), SVG or PDF – the PDF with the whole board on one page or one
// page per frame in presentation order (lib/whiteboard-pdf.ts). A frame's
// own export (one frame, a page per frame) shows a collapsed frame open with
// all it holds; the whole board keeps its bar (#455).
import { useEffect, useState } from "react";
import { DownloadSimple } from "@phosphor-icons/react";
import { choiceKeys } from "../choice-keys";
import { useT } from "../i18n";
import { Modal } from "../ui";
import { Select } from "../select";
import { SettingsGroup, SettingsRow } from "../settings-dialog";
import { contentBounds } from "@/lib/whiteboard-geometry";
import { EXPORT_PAD, boardPdf, exportPages, frameBox, type Box, type PdfPicture } from "@/lib/whiteboard-pdf";
import { frameSequence } from "@/lib/whiteboard-frames";
import type { WhiteboardItem } from "@/lib/whiteboard-model";
import { boardSvgSource, exportFileName, rasterize, saveFile } from "./board-export";

export type ExportScope = { kind: "board" } | { kind: "selection" } | { kind: "frame"; id: string };
type Format = "png" | "svg" | "pdf";

export function ExportDialog({
  open,
  initial,
  items,
  selection,
  title,
  svg,
  lightCopy,
  storedFrame,
  openFrame,
  onClose,
  onError,
}: {
  open: boolean;
  initial: ExportScope;
  items: WhiteboardItem[];
  selection: Set<string>;
  title: string;
  svg: () => SVGSVGElement | null;
  // Copies the drawing while the board is drawn light (the dark canvas, #399).
  lightCopy?: <T>(copy: () => T) => T;
  // A frame as stored (full size when collapsed) and copying while it is
  // drawn open (frame-collapse.tsx withOpen).
  storedFrame?: (id: string) => WhiteboardItem | undefined;
  openFrame?: <T>(id: string, copy: () => T) => T;
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const frames = frameSequence(items);
  const [scope, setScope] = useState<string>("board"),
    [format, setFormat] = useState<Format>("png"),
    [scale, setScale] = useState(2),
    [pdfMode, setPdfMode] = useState<"board" | "frames">("board"),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setScope(initial.kind === "frame" ? `frame:${initial.id}` : initial.kind);
    if (initial.kind !== "board") setPdfMode("board");
  }, [open, initial]);
  const map = new Map(items.map((i) => [i.id, i]));
  // The copy for a page: light, and with its frame open.
  const copyFor = (frame?: string) =>
    frame && openFrame
      ? <T,>(copy: () => T): T => openFrame(frame, () => (lightCopy ? lightCopy(copy) : copy()))
      : lightCopy;
  const scopeItems = (): { box: Box; name: string; frame?: string } | null => {
    if (scope.startsWith("frame:")) {
      const frame = map.get(scope.slice(6));
      return frame ? { box: frameBox(storedFrame?.(frame.id) ?? frame), name: frame.text || t("Rahmen", "Frame"), frame: frame.id } : null;
    }
    const list = scope === "selection" ? items.filter((i) => selection.has(i.id)) : items.filter((i) => i.type !== "comment");
    const box = contentBounds(list, map);
    return box
      ? { box: { x: box.x - EXPORT_PAD, y: box.y - EXPORT_PAD, w: box.w + EXPORT_PAD * 2, h: box.h + EXPORT_PAD * 2 }, name: title }
      : null;
  };
  async function run() {
    const node = svg();
    if (!node) return;
    setBusy(true);
    try {
      if (format === "pdf") {
        const pages =
          scope === "board"
            ? exportPages(items, pdfMode, title, storedFrame)
            : (() => {
                const one = scopeItems();
                return one ? [{ box: one.box, title: one.name, frame: one.frame }] : [];
              })();
        if (!pages.length) throw new Error(pdfMode === "frames" ? t("Auf diesem Board gibt es keine Rahmen für die Präsentation.", "This board has no frames for the presentation.") : t("Das Whiteboard ist leer.", "The whiteboard is empty."));
        const pictures: PdfPicture[] = [];
        for (const page of pages) {
          const { blob } = await rasterize(await boardSvgSource(node, page.box, { copy: copyFor(page.frame) }), page.box, 2);
          pictures.push({ png: new Uint8Array(await blob.arrayBuffer()), width: page.box.w, height: page.box.h, title: page.title });
        }
        const bytes = await boardPdf(pictures, title);
        saveFile(new Blob([bytes as BlobPart], { type: "application/pdf" }), exportFileName(title, "pdf"));
      } else {
        const target = scopeItems();
        if (!target) throw new Error(t("Das Whiteboard ist leer.", "The whiteboard is empty."));
        const source = await boardSvgSource(node, target.box, { inline: format === "png", copy: copyFor(target.frame) });
        if (format === "svg") saveFile(new Blob([source], { type: "image/svg+xml" }), exportFileName(target.name, "svg"));
        else {
          const { blob } = await rasterize(source, target.box, scale);
          saveFile(blob, exportFileName(target.name, "png"));
        }
      }
      onClose();
    } catch (e) {
      const message = (e as Error).message;
      onError(message === "render" ? t("Der Browser konnte das Bild nicht erzeugen. Bitte SVG verwenden.", "The browser could not create the picture. Please use SVG.") : message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title={t("Exportieren", "Export")} sheet className="wb-export-dialog">
      <div className="wb-export-form">
        <SettingsGroup>
          <SettingsRow label={t("Was", "What")}>
            <Select value={scope} onChange={(e) => setScope(e.target.value)} aria-label={t("Was exportieren", "What to export")}>
              <option value="board">{t("Ganzes Board", "Whole board")}</option>
              {selection.size > 0 && <option value="selection">{t("Auswahl", "Selection")}</option>}
              {frames.map((f) => (
                <option key={f.id} value={`frame:${f.id}`}>
                  {t("Rahmen", "Frame")}: {f.text || t("Ohne Titel", "Untitled")}
                </option>
              ))}
            </Select>
          </SettingsRow>
          <SettingsRow
            label={t("Format", "Format")}
            hint={format === "pdf" ? t("Rahmen kommen in der Reihenfolge der Präsentation; ausgeblendete Rahmen fehlen.", "Frames follow the presentation order; hidden frames are left out.") : format === "svg" ? t("Vektorgrafik, beliebig skalierbar.", "Vector graphic, scales to any size.") : undefined}
          >
            <div className="segmented wb-export-formats" role="radiogroup" aria-label={t("Format", "Format")} onKeyDown={choiceKeys}>
              {(["png", "svg", "pdf"] as const).map((f) => (
                <button key={f} type="button" role="radio" aria-checked={format === f} tabIndex={format === f ? 0 : -1} onClick={() => setFormat(f)}>
                  {f.toUpperCase()}
                </button>
              ))}
            </div>
          </SettingsRow>
          {format === "png" && (
            <SettingsRow label={t("Auflösung", "Resolution||image")} hint={t("Höhere Auflösung für Druck und große Bildschirme.", "Higher resolution for print and large screens.")}>
              <div className="segmented wb-export-formats" role="radiogroup" aria-label={t("Auflösung", "Resolution||image")} onKeyDown={choiceKeys}>
                {[1, 2, 4].map((s) => (
                  <button key={s} type="button" role="radio" aria-checked={scale === s} tabIndex={scale === s ? 0 : -1} onClick={() => setScale(s)}>
                    {s}×
                  </button>
                ))}
              </div>
            </SettingsRow>
          )}
          {format === "pdf" && scope === "board" && (
            <SettingsRow label={t("Seiten", "Pages")}>
              <div className="segmented wb-export-formats" role="radiogroup" aria-label={t("Seiten", "Pages")} onKeyDown={choiceKeys}>
                <button type="button" role="radio" aria-checked={pdfMode === "board"} tabIndex={pdfMode === "board" ? 0 : -1} onClick={() => setPdfMode("board")}>
                  {t("Alles auf einer Seite", "Everything on one page")}
                </button>
                <button type="button" role="radio" aria-checked={pdfMode === "frames"} tabIndex={pdfMode === "frames" ? 0 : -1} onClick={() => setPdfMode("frames")}>
                  {t("Eine Seite pro Rahmen", "One page per frame")}
                </button>
              </div>
            </SettingsRow>
          )}
        </SettingsGroup>
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="button" className="button primary" disabled={busy} onClick={() => void run()}>
            <DownloadSimple size={16} /> {busy ? t("Wird erstellt …", "Creating …") : t("Exportieren", "Export")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
