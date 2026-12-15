"use client";
// "Lernkarten aus Klebeband" (#814): the tapes of a sheet become image
// occlusion cards in a deck – the existing ones (modules/document-model/study-occlusion.ts),
// one card per strip. The sheet is drawn here without its tapes (paper or
// PDF page, then the ink as SVG with its pictures inlined) into a PNG,
// uploaded to the deck's page, and study.occlusion.create adds the record
// (modules/study/study-tape-cards.ts). The masks can be changed later with
// "Bildverdeckung bearbeiten" in the record.
import { useCallback, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { errorMessage } from "@/modules/platform/error-message";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, api } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";

import { loadPdf, renderPage } from "@/modules/ui/ui/pdf-loader";
import { uploadToPage } from "./notebook-media";
import { inkFiles, type InkItem } from "@/modules/shared/ink/model";
import { inkSvg } from "@/modules/notebooks/ink/svg";
import { paperSvg, type PaperLayout } from "@/modules/shared/notebook-paper";
import { tapeMasks, type NotebookTape } from "@/modules/notebooks/notebook-organize-model";
import type { PageSize } from "@/modules/shared/ink/coords";
import type { NotebookBackground } from "@/modules/notebooks/notebook";
import { localZone } from "@/modules/ui/ui/format";

// The longest side of the picture in pixels.
const MAX_PIXELS = 2400;

async function dataUrl(src: string): Promise<string | null> {
  try {
    const response = await fetch(src, { credentials: "same-origin" });
    if (!response.ok) return null;
    const blob = await response.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result instanceof ArrayBuffer ? null : reader.result);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}
function drawSvg(ctx: CanvasRenderingContext2D, svg: string, width: number, height: number) {
  return new Promise<void>((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    const image = new Image();
    image.onload = () => {
      ctx.drawImage(image, 0, 0, width, height);
      URL.revokeObjectURL(url);
      resolve();
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("svg"));
    };
    image.src = url;
  });
}

// The sheet as a PNG, without its tapes.
export async function sheetPicture(sheet: { size: PageSize; layout: PaperLayout | null; background: NotebookBackground | null; items: InkItem[]; dark: boolean }, fileUrl: (file: string) => string): Promise<Blob> {
  const { size } = sheet;
  const scale = Math.min(2, MAX_PIXELS / Math.max(size.width, size.height));
  const width = Math.max(1, Math.round(size.width * scale)),
    height = Math.max(1, Math.round(size.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  if (sheet.background) {
    const aside = document.createElement("canvas");
    await renderPage(await loadPdf(fileUrl(sheet.background.file)), sheet.background.page, aside, width, 1);
    ctx.drawImage(aside, 0, 0, width, height);
  }
  // Pictures inside the SVG must be data: addresses (an SVG drawn as an
  // image loads nothing).
  const files = [...new Set([...inkFiles(sheet.items), ...(sheet.layout?.image?.file ? [sheet.layout.image.file] : [])])];
  const inline = new Map<string, string>();
  for (const file of files) {
    const url = await dataUrl(fileUrl(file));
    if (url) inline.set(file, url);
  }
  const imageHref = (file: string) => inline.get(file) ?? null;
  const paper = sheet.layout ? paperSvg(sheet.layout, { imageHref }) : "";
  await drawSvg(ctx, inkSvg(sheet.items, size, { paper, dark: sheet.dark, imageHref }), width, height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("png");
  return blob;
}

type Deck = { pageId: string; title: string };

export function TapeCardsDialog({
  workspaceId,
  title,
  sheetNumber,
  tapes,
  size,
  picture,
  onClose,
  onDone,
}: {
  workspaceId: string;
  title: string;
  sheetNumber: number;
  tapes: NotebookTape[];
  size: PageSize;
  picture: () => Promise<Blob>;
  onClose: () => void;
  onDone: (deck: { deckId: string; title: string; cards: number }) => void;
}) {
  const t = useT();
  const [decks, setDecks] = useState<Deck[] | null>(null),
    [deck, setDeck] = useState(""),
    [mode, setMode] = useState<"hide-all" | "hide-one">("hide-all"),
    [cardTitle, setCardTitle] = useState(`${title} – ${t(`Blatt ${sheetNumber}`, `Sheet ${sheetNumber}`)}`),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const activeRef = useLiveRef(workspaceId);
  const loadDecks = useCallback((signal: AbortSignal) =>
    api<{ decks: Deck[] }>(`/api/study/due?${new URLSearchParams({ workspace: workspaceId, zone: localZone() })}`, undefined, {}, signal), [workspaceId]);
  useAbortableTask(loadDecks, {
    onSuccess: (answer) => {
      setDecks(answer.decks);
      setDeck((current) => current || answer.decks[0]?.pageId || "");
    },
    onError: (cause) => setError(cause.message),
  });
  const masks = tapeMasks(tapes, size);
  return (
    <Modal open onClose={onClose} title={t("Lernkarten aus Klebeband", "Flashcards from tape")} sheet className="tape-cards-dialog">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!deck || !masks.length || busy) return;
          setBusy(true);
          setError("");
          const work = async () => {
            try {
              const file = new File([await picture()], `${cardTitle || "tape"}.png`.replace(/[\\/:*?"<>|]+/g, " "), { type: "image/png" });
              if (activeRef.current !== workspaceId) return;
              const uploaded = await uploadToPage(deck, file);
              if (activeRef.current !== workspaceId) return;
              const answer = await api<{ deckId: string; title: string; cards: number }>("/api/command", {
                action: "study.occlusion.create",
                pageId: deck,
                fileId: uploaded.id,
                masks,
                mode,
                title: cardTitle.trim(),
                alt: cardTitle.trim(),
                timeZone: localZone(),
              });
              if (activeRef.current === workspaceId) onDone(answer);
            } catch (e) {
              if (activeRef.current === workspaceId) setError(errorMessage(e) || t("Anfrage fehlgeschlagen", "Request failed"));
            }
          };
          await work().finally(() => {
            setBusy(false);
          });
        }}
      >
        <p className="muted">
          {masks.length === 1
            ? t("Das Blatt wird ein Bild mit einer Bildverdeckungskarte: der Streifen verdeckt die Antwort.", "The sheet becomes a picture with one image occlusion card: the strip covers the answer.")
            : t(`Das Blatt wird ein Bild mit ${masks.length} Bildverdeckungskarten – eine je Streifen.`, `The sheet becomes a picture with ${masks.length} image occlusion cards – one per strip.`)}
        </p>
        <label>
          {t("Stapel", "Deck")}
          <Select value={deck} onChange={(e) => setDeck(e.target.value)} disabled={!decks?.length}>
            {(decks || []).map((d) => (
              <option key={d.pageId} value={d.pageId}>
                {d.title || t("Ohne Titel", "Untitled")}
              </option>
            ))}
          </Select>
        </label>
        {decks && !decks.length && <p className="muted">{t("Noch kein Lernkarten-Stapel in diesem Arbeitsbereich.", "No flashcard deck in this workspace yet.")}</p>}
        <label>
          {t("Titel des Eintrags", "Title of the record")}
          <input value={cardTitle} maxLength={200} onChange={(e) => setCardTitle(e.target.value)} />
        </label>
        <fieldset className="tape-cards-mode">
          <legend>{t("Beim Lernen", "When studying")}</legend>
          <label className="checkbox-label">
            <input type="radio" name="tape-cards-mode" checked={mode === "hide-all"} onChange={() => setMode("hide-all")} />
            {t("Alle verdecken, eine abfragen", "Hide all, ask one")}
          </label>
          <label className="checkbox-label">
            <input type="radio" name="tape-cards-mode" checked={mode === "hide-one"} onChange={() => setMode("hide-one")} />
            {t("Eine verdecken, Rest sichtbar", "Hide one, show the rest")}
          </label>
        </fieldset>
        {error && (
          <p className="study-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={busy || !deck || !masks.length}>
            {busy ? t("Wird erstellt …", "Creating …") : t("Karten erstellen", "Create cards")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
