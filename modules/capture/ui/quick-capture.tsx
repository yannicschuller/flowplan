"use client";
// Quick capture: one field for the title, one for the text, saved straight
// into the default capture database (an inbox). Works offline: the record
// waits on the device and is created once the connection is back.
// "Text verbessern" (#172, only online and where the writing assistant may
// run for the chosen database): title and text go to the writing assistant's
// "improve" action (modules/capture/capture-improve.ts) – on the server or on this
// device, as in the editor – and the answer is shown as a preview to take
// ("Übernehmen") or not ("Original behalten"). Nothing is saved by it.
// With `screen` the form is the start screen of a phone (modules/capture/ui/
// start-capture.tsx, modules/shared/start-screen.ts) instead of a sheet: no dialog
// around it, and the second button leaves for the app.
// #1119: on phones the text field is folded into "+ Text" under the title
// (modules/capture/capture-text-field.ts) – opened, it opens again next time on this
// device; empty, the same control folds it again.
import { useCallback, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { ArrowClockwise, Check, Minus, Plus, Sparkle, Stop, X } from "@phosphor-icons/react";
import { PHONE_MEDIA } from "@/modules/ui/phone-media";
import { captureTextShown, captureTextToggle, readCaptureTextOpen, writeCaptureTextOpen } from "@/modules/capture/capture-text-field";
import { useMedia } from "@/modules/ui/ui/use-media";
import { aiLocale } from "@/modules/i18n/i18n";
import { streamAiFrom } from "@/modules/ai/client";
import { DeviceAiError, deviceErrorText, runOnDevice, runRouted } from "@/modules/ai/device";
import { deviceWriteFits, deviceWritePrompt } from "@/modules/ai/device-prompts";
import { captureImprovable, captureImproveChanged, captureImproveSource, lostCaptureTokens, parseCaptureImprove, type CaptureText } from "@/modules/capture/capture-improve";
import { appCache } from "@/modules/shared/swr-cache";
import { cn } from "@/modules/ui/cn";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { confirmAsk } from "@/modules/ui/ui/confirm-dialog";
import { Modal, friendlyError, reportError } from "@/modules/ui/ui/ui";
import { AiProviderFooter, DeviceAiChip, useAiBlockedHint, useAiRoute } from "@/modules/ui/ui/ai-context";
import { CaptureTargetPicker, rememberCaptureTarget, useCaptureTargets } from "./capture-target";

type Improve = {
  phase: "running" | "done" | "error";
  // What was sent, and the answer as title and text.
  source: CaptureText;
  result: CaptureText;
  error: string;
  ranOn: "device" | "server" | null;
};

export type CaptureCommand = { action: "capture.record"; pageId: string; rowId: string; title: string; text: string };

type QuickCaptureProps = {
  workspaceId: string;
  // The start screen (modules/capture/ui/start-capture.tsx): no dialog; "Zur App"
  // instead of "Abbrechen" (onClose).
  screen?: boolean;
  // Offline the AI is not offered (capturing still works).
  online?: boolean;
  onClose: () => void;
  mutate: (b: CaptureCommand) => Promise<object | null | undefined>;
  onSaved: (pageId: string, rowId: string, offline: boolean) => void;
  onError: (error: Error) => void;
};

function focusButton(button: HTMLButtonElement | null) {
  button?.focus();
}

export function QuickCapture(props: QuickCaptureProps) {
  return <CaptureForm key={props.workspaceId} {...props} />;
}

function CaptureForm({ workspaceId, online = true, onClose, mutate, onSaved, onError, screen = false }: QuickCaptureProps) {
  const t = useT();
  const textLocaleNow = aiLocale(useLocale());
  const [targets, , unavailable] = useCaptureTargets(workspaceId);
  const [choice, setDatabase] = useState("");
  const [last] = useState(() => {
    try {
      return localStorage.getItem(`flowplan-capture:${workspaceId}`) || "";
    } catch {
      return "";
    }
  });
  // A successful empty list or a permissions error must never revive a stale target.
  const database = unavailable ? last : choice || targets?.default || targets?.databases[0]?.id || "";
  const [makeDefault, setMakeDefault] = useState(false);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  // #1119: the text field on phones – folded unless this device keeps it open.
  const phone = useMedia(PHONE_MEDIA);
  const [textOpen, setTextOpen] = useState(readCaptureTextOpen);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const textId = useId();
  const textState = { phone, open: textOpen, text };
  const textShown = captureTextShown(textState);
  const textToggle = captureTextToggle(textState);
  const [busy, setBusy] = useState(false);
  const improve = useImprove(database, online);
  const blockedHint = useAiBlockedHint();
  const titleField = useRef<HTMLInputElement>(null);
  const improveButton = useRef<HTMLButtonElement>(null);
  const { state: improving, reset: resetImprove } = improve;
  const saving = useRef<(() => boolean) | null>(null);
  const liveRef = useLiveRef(workspaceId);
  function close() {
    const sameAccount = saving.current;
    if (!sameAccount) return onClose();
    const warning = t("Das Schließen bricht den Speichervorgang nicht ab. Trotzdem schließen?", "Closing does not cancel the save. Close anyway?");
    confirmAsk(warning, t("Schließen", "Close"), { dismiss: t("Zurück", "Back") }).then((confirmed) => {
      if (confirmed && liveRef.current && saving.current === sameAccount && sameAccount()) onClose();
    }).catch(onError);
  }
  const save = async () => {
    if (saving.current || improving?.phase === "running" || !database || (!title.trim() && !text.trim())) return;
    const owner = appCache().owner();
    const sameAccount = () => appCache().owner() === owner;
    saving.current = sameAccount;
    setBusy(true);
    try {
      const rowId = crypto.randomUUID();
      const result = await mutate({ action: "capture.record", pageId: database, rowId, title, text });
      if (!liveRef.current || !sameAccount()) return;
      const offline = !!result && "offline" in result && result.offline === true;
      try {
        localStorage.setItem(`flowplan-capture:${workspaceId}`, database);
      } catch {
        // Private browsing may disallow storage. The record is already saved.
        console.warn("Could not remember the offline capture database.");
      }
      if (makeDefault && !offline) {
        await rememberCaptureTarget(workspaceId, database, targets).catch((error) => {
          if (liveRef.current && sameAccount()) reportError(error, { toast: true });
        });
      }
      if (liveRef.current && sameAccount()) onSaved(database, rowId, offline);
    } catch (error) {
      if (!sameAccount()) return;
      if (!liveRef.current) throw new Error(`${t("Erfassen", "Capture")} – ${t("Speichern fehlgeschlagen", "Saving failed")}`);
      throw error instanceof Error ? error : new Error(friendlyError(error));
    } finally {
      saving.current = null;
      setBusy(false);
    }
  };
  const offlineFallback = unavailable && database;
  const changed = !!improving && captureImproveChanged(improving.source, improving.result);
  // Shorthand and links the AI changed or dropped (#172): the same check as
  // the desktop capture window, shown before the text is taken.
  const lost = improving?.phase === "done" && changed ? lostCaptureTokens(captureImproveSource(improving.source), captureImproveSource(improving.result), { today: localDay(), locale: textLocaleNow }) : [];
  const textInput = (
    <textarea
      ref={textArea}
      id={textId}
      // On phones without its label: "+ Text" above it is its heading (#1119).
      aria-label={phone ? t("Text", "Text") : undefined}
      rows={5}
      readOnly={busy}
      value={text}
      maxLength={20000}
      onChange={(e) => { resetImprove(); setText(e.target.value); }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          save().catch(onError);
        }
      }}
      placeholder={t("Optional – Gedanken, Link, Notiz …", "Optional – thoughts, link, note …")}
    />
  );
  const form = (
      <form
        className={cn("quick-capture", screen && "display-grid gap-3 [&_:is(input,textarea,select,.fp-select)]:text-[1rem]")}
        onSubmit={(e) => {
          e.preventDefault();
          save().catch(onError);
        }}
      >
        <label>
          {t("Titel", "Title")}
          <input ref={titleField} readOnly={busy} autoFocus value={title} maxLength={300} onChange={(e) => { resetImprove(); setTitle(e.target.value); }} placeholder={t("Was willst du festhalten?", "What do you want to capture?")} />
        </label>
        {phone ? (
          // A field group, no label: a label would pass taps on the field to the button.
          <div className="field-group">
            <button
              type="button"
              // #1119: "+ Text" opens the field, "– Text" folds it while empty; with
              // text it is the field's heading (the sign keeps its place). 44 px to hit.
              className="inline-flex self-start items-center gap-1.25 min-h-11 -my-2.5 -ms-2 px-2 border-0 rounded-[0.375rem] bg-transparent text-primary font-inherit cursor-pointer disabled:text-inherit disabled:opacity-100 disabled:cursor-default disabled:[&_svg]:invisible focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2"
              aria-expanded={textShown}
              aria-controls={textShown ? textId : undefined}
              // A field with text stays open: then this is only its heading.
              disabled={!textToggle}
              onClick={() => {
                const open = textToggle === "open";
                // Shown at once, so it takes the focus now.
                flushSync(() => setTextOpen(open));
                writeCaptureTextOpen(open);
                if (open) textArea.current?.focus();
                else titleField.current?.focus();
              }}
            >
              {textShown ? <Minus size={14} aria-hidden /> : <Plus size={14} aria-hidden />}
              {t("Text", "Text")}
            </button>
            {textShown && textInput}
          </div>
        ) : (
          <label>
            {t("Text", "Text")}
            {textInput}
          </label>
        )}
        {improve.offered && !improving && (
          <div className="flex -mt-0.5">
            <button
              ref={improveButton}
              type="button"
              className="button compact [&_svg]:text-primary disabled:[&_svg]:text-inherit"
              disabled={busy || !improve.usable || !database || !captureImprovable({ title, text })}
              title={
                improve.usable
                  ? t("Rechtschreibung und Grammatik mit KI verbessern – gespeichert wird erst mit „Erfassen“", "Improve spelling and grammar with AI – nothing is saved until “Capture”")
                  : blockedHint
              }
              onClick={() => improve.run({ title, text }).catch(onError)}
            >
              <Sparkle size={14} weight="fill" aria-hidden /> {t("Text verbessern", "Improve text")}
            </button>
          </div>
        )}
        {improving && (
          <div className="flex flex-col gap-2 rounded-[0.75rem] bg-background p-2.5 shadow-swatch animate-ai-panel-in" role="region" aria-label={t("KI-Vorschlag", "AI suggestion")}>
            <p className="ai-writer-job">
              <Sparkle size={14} weight="fill" aria-hidden /> <span>{t("Text verbessern", "Improve text")}</span>
              {improving.ranOn === "device" && <DeviceAiChip />}
            </p>
            <div className={cn("ai-preview max-h-[min(34vh,20rem)]", improving.phase === "running" && "streaming")} aria-live="polite" aria-busy={improving.phase === "running"}>
              {improving.result.title || improving.result.text ? (
                <div>
                  {improving.result.title && <p className="quick-capture-preview-title mt-0 mb-[0.3em] font-semibold">{improving.result.title}</p>}
                  {improving.result.text && <p className="quick-capture-preview-text m-0 whitespace-pre-wrap">{improving.result.text}</p>}
                </div>
              ) : improving.phase === "running" ? (
                <p className="muted">{improving.ranOn === "device" ? t("Die KI auf diesem Gerät schreibt …", "The on-device AI is writing …") : t("Die KI schreibt …", "The AI is writing …")}</p>
              ) : null}
              {improving.phase === "done" && !changed && <p className="muted small">{t("Die KI hat nichts zu verbessern gefunden.", "The AI found nothing to improve.")}</p>}
              {lost.length > 0 && (
                <p className="mt-[0.5em] mb-0 text-[0.9em] text-secondary-text" role="alert">
                  {t(`Die KI hat Kurzschreibweisen oder Links verändert oder entfernt: ${lost.join(" ")}`, `The AI changed or removed shorthand or links: ${lost.join(" ")}`)}
                </p>
              )}
              {improving.error && (
                <p className="error" role="alert">
                  {improving.error}
                </p>
              )}
            </div>
            <div className="ai-writer-buttons flex flex-wrap gap-fixed-6">
              {improving.phase === "running" ? (
                <button type="button" className="button compact capture-narrow:min-h-10 capture-narrow:flex-[1_1_auto]" onClick={improve.stop}>
                  <Stop size={14} weight="fill" aria-hidden /> {t("Stopp", "Stop")}
                </button>
              ) : (
                <>
                  {improving.phase === "done" && changed && (
                    <button
                      ref={focusButton}
                      disabled={busy}
                      type="button"
                      className="button primary compact capture-narrow:min-h-10 capture-narrow:flex-[1_1_auto]"
                      onClick={() => {
                        const next = improving.result;
                        resetImprove();
                        setTitle(next.title);
                        setText(next.text);
                        titleField.current?.focus();
                      }}
                    >
                      <Check size={14} aria-hidden /> {t("Übernehmen", "Use")}
                    </button>
                  )}
                  {improving.phase === "error" && (
                    <button type="button" className="button compact capture-narrow:min-h-10 capture-narrow:flex-[1_1_auto]" disabled={busy || !improve.usable} onClick={() => improve.run(improving.source).catch(onError)}>
                      <ArrowClockwise size={14} aria-hidden /> {t("Erneut", "Retry")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="button compact capture-narrow:min-h-10 capture-narrow:flex-[1_1_auto]"
                    onClick={() => {
                      resetImprove();
                      requestAnimationFrame(() => improveButton.current?.focus());
                    }}
                  >
                    <X size={14} aria-hidden /> {t("Original behalten", "Keep original")}
                  </button>
                </>
              )}
            </div>
            <AiProviderFooter device={improving.ranOn ? improving.ranOn === "device" : improve.primary === "device"} />
          </div>
        )}
        {offlineFallback ? (
          <p className="muted small">{t("Offline: wird in die zuletzt gewählte Datenbank erfasst, sobald die Verbindung zurück ist.", "Offline: captured into the last chosen database once the connection is back.")}</p>
        ) : (
          <CaptureTargetPicker disabled={busy} targets={targets} value={database} onChange={(id) => { resetImprove(); setDatabase(id); }} makeDefault={makeDefault} onMakeDefault={setMakeDefault} />
        )}
        <div className="modal-actions">
          <button type="button" className={cn("button", screen && "min-h-11 flex-[1_1_0]")} onClick={close}>
            {screen ? t("Zur App", "To the app") : t("Abbrechen", "Cancel")}
          </button>
          <button className={cn("button primary", screen && "min-h-11 flex-[1_1_0]")} disabled={busy || improving?.phase === "running" || !database || (!title.trim() && !text.trim())}>
            {busy ? t("Wird gespeichert …", "Saving …") : t("Erfassen", "Capture")}
          </button>
        </div>
      </form>
  );
  if (screen) return form;
  return (
    <Modal open sheet onClose={close} title={t("Erfassen", "Capture")}>
      {form}
    </Modal>
  );
}

// The writing assistant's "improve" for the capture: where it runs (this
// device or the server, as for the editor's writing assistant), whether it
// is offered (online, the feature usable) and usable (the AI may read the
// target database), and the running request. The rate limits and quotas are
// the server's (POST /api/ai/write).
function useImprove(database: string, online: boolean) {
  const t = useT();
  const locale = aiLocale(useLocale());
  const route = useAiRoute("write", database || null);
  const controller = useRef<AbortController | null>(null);
  const [state, setState] = useState<Improve | null>(null);
  const reset = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setState(null);
  }, []);
  // Cancel on unmount or going offline, even if a stream has not yielded yet.
  useSubscription(() => {
    if (!online) reset();
    return () => controller.current?.abort();
  }, [online, reset]);
  const run = async (source: CaptureText) => {
    if (!online || route.availability !== "ok" || !database) return;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const text = captureImproveSource(source);
    const update = (next: Partial<Improve>) => {
      if (controller.current === abort) setState((current) => (current ? { ...current, ...next } : current));
    };
    setState({ phase: "running", source, result: { title: "", text: "" }, error: "", ranOn: null });
    const onText = (all: string) => update({ result: parseCaptureImprove(all, source) });
    try {
      const { result } = await runRouted(route, {
        device: async () => {
          update({ ranOn: "device" });
          const request = { action: "improve" as const, text, locale, capture: true };
          if (!deviceWriteFits(request)) throw new DeviceAiError("context-too-long");
          return String(await runOnDevice(deviceWritePrompt(request), { signal: abort.signal, onText }));
        },
        server: () => {
          update({ ranOn: "server", result: { title: "", text: "" } });
          return streamAiFrom("/api/ai/write", { pageId: database, action: "improve", text, locale, capture: true }, { signal: abort.signal, onText: (_piece, all) => onText(all) });
        },
      });
      if (controller.current !== abort) return;
      const improved = parseCaptureImprove(result, source);
      if (!improved.title && !improved.text) update({ phase: "error", result: improved, error: t("Die KI hat nichts geantwortet.", "The AI did not answer anything.") });
      else update({ phase: "done", result: improved });
    } catch (e) {
      if (controller.current !== abort) return;
      // Stopped: what came so far is not taken; back to the original.
      if (abort.signal.aborted || (e instanceof Error && e.name === "AbortError")) return reset();
      update({ phase: "error", error: e instanceof DeviceAiError ? deviceErrorText(e, t) : e instanceof Error ? e.message : friendlyError(e) });
    }
  };
  return {
    offered: online && route.availability !== "hidden",
    usable: route.availability === "ok",
    primary: route.primary,
    state,
    run,
    reset,
    stop: reset,
  };
}

// Today on this device, as YYYY-MM-DD (dates in the capture are relative to it).
function localDay() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
