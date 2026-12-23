"use client";
// "Mit KI auswerten" (#1536, modules/ai/picture.ts): a picture – an image of a
// document (modules/documents/ui/image-tools.tsx), a lasso selection
// (modules/notebooks/ui/ink/ai-convert.tsx) or a whiteboard selection
// (modules/whiteboards/ui/ai-panel.tsx) – goes to the instance's AI, either
// for its text or with the person's own instruction. The answer comes back
// into the dialog to edit: text, or a Mermaid diagram that is drawn and
// checked first. Only a button of the place puts it into the content.
import { useCallback, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, CircleNotch, ClipboardText, Sparkle, Warning } from "@phosphor-icons/react";
import { askPictureAi } from "@/modules/ui/ai-request";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { errorMessage, errorText } from "@/modules/platform/error-message";
import { PICTURE_LIMITS, type PictureAnswer, type PictureMode, type PicturePlace } from "@/modules/shared/picture-shared";
import { renderDiagram } from "@/modules/editor-kit/mermaid-render";
import { serverMessage } from "@/modules/i18n/server-message";
import { AiProviderFooter } from "@/modules/ui/ui/ai-context";
import { blobBase64 } from "@/modules/ui/picture-data";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, reportError } from "@/modules/ui/ui/ui";

// A way to put the answer into the content. `run` may answer why it did not
// work: the dialog then stays open with the answer and the message.
export type PictureAction = { key: string; label: string; icon: ReactNode; primary?: boolean; run: () => void | string | Promise<void | string> };

type Step = "ready" | "working" | "done";
const contentOf = (answer: PictureAnswer) => (answer.kind === "text" ? answer.text : answer.source);
const withContent = (answer: PictureAnswer, value: string): PictureAnswer => (answer.kind === "text" ? { kind: "text", text: value } : { kind: "diagram", source: value });

export function AiPictureDialog({
  title,
  alt,
  pageId,
  rowId,
  place,
  modes,
  picture,
  recognize,
  checkDiagram,
  actions,
  textLimit = PICTURE_LIMITS.text,
  onClose,
  onCloseAutoFocus,
}: {
  title: string;
  // What the picture shows, for screen readers.
  alt: string;
  pageId: string;
  rowId?: string;
  place: PicturePlace;
  // What is offered here; the first one is chosen.
  modes: PictureMode[];
  // The picture for a mode (PNG or JPEG within PICTURE_LIMITS), null when it
  // cannot be made.
  picture: (mode: PictureMode) => Promise<Blob | null>;
  // Another way to read the text (handwriting: modules/ai/handwriting.ts).
  recognize?: (image: string, signal: AbortSignal) => Promise<string>;
  // Why the place cannot take a diagram, null when it can (the board makes
  // shapes from it); without it, what Mermaid draws is fine.
  checkDiagram?: (source: string) => string | null;
  actions: (answer: PictureAnswer, mode: PictureMode) => PictureAction[];
  textLimit?: number;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const t = useT();
  const [mode, setMode] = useState<PictureMode>(modes[0]);
  const [prompt, setPrompt] = useState("");
  const [shot, setShot] = useState<{ mode: PictureMode; blob: Blob } | null>(null);
  const [step, setStep] = useState<Step>("ready");
  const [answer, setAnswer] = useState<PictureAnswer | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [placing, setPlacing] = useState(false);
  const abort = useRef<AbortController | null>(null);

  // The picture as it was when the dialog opened (or the mode was chosen).
  // Closing the dialog also ends a question about it.
  const makePicture = useLiveRef(picture);
  const makeShot = useCallback(
    async (closed: AbortSignal) => {
      closed.addEventListener("abort", () => abort.current?.abort(), { once: true });
      const blob = await makePicture.current?.(mode);
      if (!blob) throw new Error("No picture");
      return { mode, blob };
    },
    [mode, makePicture],
  );
  useAbortableTask(makeShot, {
    onSuccess: setShot,
    onError: () => setError(t("Das Bild konnte nicht gelesen werden. Bilder anderer Webseiten musst du zuerst hochladen.", "The picture could not be read. Upload pictures of other websites first.")),
  });
  // The one before stays until the next is there: nothing jumps.
  const showShot = useCallback(
    (image: HTMLImageElement | null) => {
      if (!image || !shot) return;
      const url = URL.createObjectURL(shot.blob);
      image.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [shot],
  );

  const ready = shot?.mode === mode && (mode === "text" || !!prompt.trim());
  const ask = async () => {
    if (!shot || !ready || step === "working") return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setError("");
    setStep("working");
    try {
      const image = await blobBase64(shot.blob);
      const result: PictureAnswer =
        mode === "text" && recognize
          ? { kind: "text", text: await recognize(image, controller.signal) }
          : await askPictureAi({ pageId, rowId, image, mode, prompt: mode === "prompt" ? prompt.trim() : undefined, place }, controller.signal);
      if (controller.signal.aborted) return;
      if (!contentOf(result).trim()) {
        setError(mode === "text" ? t("Im Bild wurde kein Text erkannt.", "No text was recognised in the picture.") : t("Die KI hat nicht geantwortet. Versuche es noch einmal.", "The AI gave no answer. Try again."));
        setStep("ready");
        return;
      }
      setCopied(false);
      setAnswer(result);
      setStep("done");
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError(errorMessage(cause) || t("Die KI-Anfrage ist fehlgeschlagen. Versuche es noch einmal.", "The AI request failed. Try again."));
      setStep("ready");
    }
  };
  const stop = () => {
    abort.current?.abort();
    setStep("ready");
  };

  // A diagram is drawn – as a picture, never as live SVG (modules/editor-kit/mermaid-render.ts)
  // – and only then offered for the content.
  const source = step === "done" && answer?.kind === "diagram" ? answer.source : null;
  const [diagram, setDiagram] = useState<{ source: string; url: string; problem: string } | null>(null);
  const check = useLiveRef(checkDiagram);
  const drawDiagram = useCallback(async () => {
    if (source === null) return null;
    let url = "",
      problem = "";
    try {
      url = await renderDiagram(source);
    } catch (cause) {
      problem = serverMessage(errorText(cause));
    }
    // Where the place has its own reader, that one decides.
    if (check.current) problem = check.current(source) || "";
    return { source, url, problem };
  }, [source, check]);
  useAbortableTask(drawDiagram, { delay: 250, onSuccess: setDiagram, onError: (cause) => setError(cause.message) });
  const checked = source === null || diagram?.source === source;
  const problem = source !== null && diagram?.source === source ? diagram.problem : "";

  const copy = async () => {
    if (!answer) return;
    try {
      await navigator.clipboard.writeText(contentOf(answer));
      setCopied(true);
    } catch {
      // No clipboard access here: the text stays in the field to copy by hand.
    }
  };
  const run = async (action: PictureAction) => {
    if (placing) return;
    setPlacing(true);
    setError("");
    try {
      const refused = await action.run();
      if (refused) return setError(refused);
      onClose();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setPlacing(false);
    }
  };

  const failure = error && (
    <p className="ai-picture-error" role="alert">
      <Warning size={16} aria-hidden />
      <span>{error}</span>
    </p>
  );
  const modeText = { text: t("Text erkennen", "Recognise text"), prompt: t("Eigene Anweisung", "Own instruction") } satisfies Record<PictureMode, string>;
  return (
    <Modal sheet open onClose={onClose} title={title} className="ai-picture" onCloseAutoFocus={onCloseAutoFocus}>
      {step === "done" && answer ? (
        <div className="ai-picture-body">
          {answer.kind === "diagram" && diagram?.url && !problem && (
            <div className="ai-picture-stage is-diagram">
              <img src={diagram.url} alt={t("Vorschau des Diagramms", "Preview of the diagram")} />
            </div>
          )}
          {problem && (
            <div className="ai-picture-error" role="alert">
              <Warning size={16} aria-hidden />
              <span>
                {t("Dieses Diagramm lässt sich nicht zeichnen. Versuche es noch einmal oder berichtige den Quelltext.", "This diagram cannot be drawn. Try again or correct the source.")}
                <small>{problem}</small>
              </span>
              <button type="button" className="button compact" onClick={ask}>
                {t("Erneut versuchen", "Try again")}
              </button>
            </div>
          )}
          <label className="ai-picture-field">
            {answer.kind === "diagram" ? t("Mermaid-Quelltext", "Mermaid source") : mode === "text" ? t("Erkannter Text", "Recognised text") : t("Antwort", "Answer||of the AI")}
            <textarea
              className={answer.kind === "diagram" ? "is-source" : undefined}
              value={contentOf(answer)}
              maxLength={answer.kind === "diagram" ? PICTURE_LIMITS.text : textLimit}
              spellCheck={answer.kind === "text"}
              rows={Math.min(12, Math.max(4, contentOf(answer).split("\n").length + 1))}
              onChange={(e) => {
                setCopied(false);
                setAnswer(withContent(answer, e.target.value));
              }}
            />
          </label>
          {failure}
          <div className="modal-actions">
            <span className="ai-picture-tools">
              <button type="button" className="button" disabled={placing} onClick={() => setStep("ready")}>
                <ArrowLeft size={16} /> {t("Zurück", "Back")}
              </button>
              <button type="button" className="button" onClick={copy}>
                <ClipboardText size={16} /> {copied ? t("Kopiert", "Copied") : t("Kopieren", "Copy")}
              </button>
            </span>
            <span className="ai-picture-inserts">
              {actions(answer, mode).map((action) => (
                <button
                  key={action.key}
                  type="button"
                  className={`button${action.primary ? " primary" : ""}`}
                  disabled={placing || !contentOf(answer).trim() || !checked || !!problem}
                  onClick={() => { run(action).catch(reportError); }}
                >
                  {action.icon} {action.label}
                </button>
              ))}
            </span>
          </div>
          <AiProviderFooter />
        </div>
      ) : (
        <form
          className="ai-picture-body"
          onSubmit={(e) => {
            e.preventDefault();
            ask().catch(reportError);
          }}
        >
          {modes.length > 1 && (
            <div className="segmented" role="radiogroup" aria-label={t("Was soll die KI tun?", "What should the AI do?")}>
              {modes.map((value) => (
                <label key={value} data-active={mode === value}>
                  <input
                    type="radio"
                    name="ai-picture-mode"
                    checked={mode === value}
                    disabled={step === "working"}
                    onChange={() => {
                      setError("");
                      setMode(value);
                    }}
                  />
                  {modeText[value]}
                </label>
              ))}
            </div>
          )}
          {mode === "prompt" && (
            <textarea
              rows={2}
              maxLength={PICTURE_LIMITS.prompt}
              value={prompt}
              disabled={step === "working"}
              aria-label={t("Was soll die KI mit dem Bild tun?", "What should the AI do with the picture?")}
              placeholder={t("z. B. Zeichne diese Skizze als Diagramm nach", "e.g. Recreate this sketch as a diagram")}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  ask().catch(reportError);
                }
              }}
            />
          )}
          {shot && (
            <div className="ai-picture-stage">
              <img ref={showShot} alt={alt} />
            </div>
          )}
          {failure}
          <div className="modal-actions">
            {step === "working" ? (
              <>
                <span className="ai-picture-status" role="status" aria-live="polite">
                  <CircleNotch size={16} aria-hidden />
                  {t("Die KI sieht sich das Bild an …", "The AI is looking at the picture …")}
                </span>
                <button type="button" className="button" onClick={stop}>
                  {t("Abbrechen", "Cancel")}
                </button>
              </>
            ) : (
              <>
                <button type="button" className="button" onClick={onClose}>
                  {t("Abbrechen", "Cancel")}
                </button>
                <button className="button primary" disabled={!ready}>
                  <Sparkle size={16} /> {mode === "text" ? t("Text erkennen", "Recognise text") : t("KI fragen", "Ask AI")}
                </button>
              </>
            )}
          </div>
          <AiProviderFooter />
        </form>
      )}
    </Modal>
  );
}
