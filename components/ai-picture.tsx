"use client";
// "Mit KI auswerten" (#1536, lib/ai/picture.ts): a picture – an image of a
// document (components/image-tools.tsx), a lasso selection
// (components/ink/ai-convert.tsx) or a whiteboard selection
// (components/whiteboard/ai-panel.tsx) – goes to the instance's AI, either
// for its text or with the person's own instruction. The answer comes back
// into the dialog to edit: text, or a Mermaid diagram that is drawn and
// checked first. Only a button of the place puts it into the content.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ClipboardText, Sparkle, Stop, Warning } from "@phosphor-icons/react";
import { askPictureAi } from "@/lib/ai/client";
import { PICTURE_LIMITS, type PictureAnswer, type PictureMode, type PicturePlace } from "@/lib/ai/picture-shared";
import { renderDiagram } from "@/lib/mermaid-render";
import { serverMessage } from "@/lib/server-message";
import { AiProviderFooter } from "./ai-context";
import { blobBase64 } from "./ink/ink-image";
import { useT } from "./i18n";
import { Modal } from "./ui";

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
  // Another way to read the text (handwriting: lib/ai/handwriting.ts).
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
  const [shot, setShot] = useState<{ mode: PictureMode; blob: Blob; url: string } | null>(null);
  const [step, setStep] = useState<Step>("ready");
  const [answer, setAnswer] = useState<PictureAnswer | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [placing, setPlacing] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  // The picture as it was when the dialog opened (or the mode was chosen).
  const makePicture = useRef(picture);
  makePicture.current = picture;
  useEffect(() => {
    let gone = false;
    const failed = () => {
      if (!gone) setError(t("Das Bild konnte nicht gelesen werden. Bilder anderer Webseiten musst du zuerst hochladen.", "The picture could not be read. Upload pictures of other websites first."));
    };
    makePicture
      .current(mode)
      .then((blob) => {
        if (gone) return;
        if (!blob) return failed();
        setShot({ mode, blob, url: URL.createObjectURL(blob) });
      })
      .catch(failed);
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);
  // The one before stays until the next is there: nothing jumps.
  useEffect(() => () => void (shot && URL.revokeObjectURL(shot.url)), [shot]);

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
    } catch (e) {
      if (controller.signal.aborted) return;
      setError((e as Error).message || t("Die KI-Anfrage ist fehlgeschlagen. Versuche es noch einmal.", "The AI request failed. Try again."));
      setStep("ready");
    }
  };
  const stop = () => {
    abort.current?.abort();
    setStep("ready");
  };

  // A diagram is drawn – as a picture, never as live SVG (lib/mermaid-render.ts)
  // – and only then offered for the content.
  const source = step === "done" && answer?.kind === "diagram" ? answer.source : null;
  const [diagram, setDiagram] = useState<{ source: string; url: string; problem: string } | null>(null);
  const checkRef = useRef(checkDiagram);
  checkRef.current = checkDiagram;
  useEffect(() => {
    if (source === null) return;
    let gone = false;
    const timer = setTimeout(async () => {
      let url = "",
        problem = "";
      try {
        url = await renderDiagram(source);
      } catch (e) {
        problem = serverMessage((e as Error).message);
      }
      // Where the place has its own reader, that one decides.
      if (checkRef.current) problem = checkRef.current(source) || "";
      if (!gone) setDiagram({ source, url, problem });
    }, 250);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [source]);
  const checked = source === null || diagram?.source === source;
  const problem = source !== null && checked ? diagram!.problem : "";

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
    } catch (e) {
      setError((e as Error).message);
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
  const modeText: Record<PictureMode, string> = { text: t("Text erkennen", "Recognise text"), prompt: t("Eigene Anweisung", "Own instruction") };
  return (
    <Modal sheet open onClose={onClose} title={title} className="ai-picture" onCloseAutoFocus={onCloseAutoFocus}>
      {step === "done" && answer ? (
        <div className="ai-picture-body">
          {answer.kind === "diagram" && diagram?.url && !problem && (
            <img className="ai-picture-preview is-diagram" src={diagram.url} alt={t("Vorschau des Diagramms", "Preview of the diagram")} />
          )}
          {problem && (
            <div className="ai-picture-error" role="alert">
              <Warning size={16} aria-hidden />
              <span>
                {t("Dieses Diagramm lässt sich nicht zeichnen. Versuche es noch einmal oder berichtige den Quelltext.", "This diagram cannot be drawn. Try again or correct the source.")}
                <small>{problem}</small>
              </span>
              <button type="button" className="button compact" onClick={() => void ask()}>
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
          <div className="modal-actions ai-picture-actions">
            <button type="button" className="button" disabled={placing} onClick={() => setStep("ready")}>
              <ArrowLeft size={16} /> {t("Zurück", "Back")}
            </button>
            <button type="button" className="button" onClick={() => void copy()}>
              <ClipboardText size={16} /> {copied ? t("Kopiert", "Copied") : t("Kopieren", "Copy")}
            </button>
            {actions(answer, mode).map((action) => (
              <button
                key={action.key}
                type="button"
                className={`button${action.primary ? " primary" : ""}`}
                disabled={placing || !contentOf(answer).trim() || !checked || !!problem}
                onClick={() => void run(action)}
              >
                {action.icon} {action.label}
              </button>
            ))}
          </div>
          <AiProviderFooter />
        </div>
      ) : (
        <form
          className="ai-picture-body"
          onSubmit={(e) => {
            e.preventDefault();
            void ask();
          }}
        >
          {shot && <img className="ai-picture-preview" src={shot.url} alt={alt} />}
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
            <label className="ai-picture-field">
              {t("Was soll die KI mit dem Bild tun?", "What should the AI do with the picture?")}
              <textarea
                rows={3}
                maxLength={PICTURE_LIMITS.prompt}
                value={prompt}
                disabled={step === "working"}
                placeholder={t("z. B. Zeichne diese Skizze als Diagramm nach", "e.g. Recreate this sketch as a diagram")}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void ask();
                  }
                }}
              />
            </label>
          )}
          <p className="muted small">
            {t(
              "Das Bild geht an das eingerichtete KI-Modell; es muss Bilder verstehen. Gespeichert wird erst, was du einfügst.",
              "The picture goes to the configured AI model; it must understand images. Nothing is saved until you insert it.",
            )}
          </p>
          {failure}
          {step === "working" ? (
            <div className="wb-ai-progress" role="status" aria-live="polite">
              <span className="wb-ai-spinner" aria-hidden />
              <span>{t("Die KI sieht sich das Bild an …", "The AI is looking at the picture …")}</span>
              <button type="button" className="button compact" onClick={stop}>
                <Stop size={14} weight="fill" /> {t("Abbrechen", "Cancel")}
              </button>
            </div>
          ) : (
            <div className="modal-actions">
              <button type="button" className="button" onClick={onClose}>
                {t("Abbrechen", "Cancel")}
              </button>
              <button className="button primary" disabled={!ready}>
                <Sparkle size={16} /> {mode === "text" ? t("Text erkennen", "Recognise text") : t("KI fragen", "Ask AI")}
              </button>
            </div>
          )}
          <AiProviderFooter />
        </form>
      )}
    </Modal>
  );
}
