"use client";
// "Titel mit KI vorschlagen" (#805): a small popover below a page's title.
// It asks for one to three titles from the page's content – the instance's
// AI (POST /api/ai/titles, lib/ai/titles.ts), or Apple's model in the apps
// on the prompt the server built – and lists them: pick one, change it in
// the field, "Übernehmen" renames the page like typing the title would.
// "Verwerfen" (or Escape) closes it; nothing changes without the click.
// On phones it is a sheet with its buttons at the foot.
// Loaded only when opened (components/page-chrome.tsx).
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ArrowClockwise, Check, Sparkle, X } from "@phosphor-icons/react";
import { suggestTitlesAi } from "@/lib/ai/client";
import { DeviceAiError, deviceErrorText, runOnDevice, runRouted, type AiRoute } from "@/lib/ai/device";
import { cleanTitle, parseTitles, TITLE_LIMITS } from "@/lib/ai/title-shared";
import { flushOpenDocuments } from "@/lib/document-flush";
import { aiLocale } from "@/lib/i18n";
import { AiProviderFooter, DeviceAiChip } from "./ai-context";
import { useLocale, useT } from "./i18n";
import { Modal, SHEET_MEDIA } from "./ui";
import { useBackLayer } from "./use-back-layer";
import { useMedia } from "./use-media";

type Phase = { step: "working" } | { step: "done"; titles: string[] } | { step: "failed"; message: string };

export function AiTitleSuggest({
  pageId,
  rowId,
  title,
  route,
  onApply,
  onClose,
}: {
  pageId: string;
  rowId?: string;
  title: string;
  route: AiRoute;
  onApply: (title: string) => void | Promise<unknown>;
  onClose: () => void;
}) {
  const t = useT();
  const locale = aiLocale(useLocale());
  const [phase, setPhase] = useState<Phase>({ step: "working" });
  const [value, setValue] = useState("");
  const [ranOn, setRanOn] = useState<"device" | "server" | null>(null);
  const controller = useRef<AbortController | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const routeRef = useRef(route);
  routeRef.current = route;
  const tRef = useRef(t);
  tRef.current = t;
  const phone = useMedia(SHEET_MEDIA);
  const formId = useId();

  const run = useCallback(async () => {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setPhase({ step: "working" });
    setRanOn(null);
    const body = { pageId, ...(rowId ? { rowId } : {}), locale };
    try {
      const { result } = await runRouted(routeRef.current, {
        device: async () => {
          setRanOn("device");
          const { device } = await suggestTitlesAi({ ...body, device: true }, abort.signal);
          if (!device) throw new DeviceAiError("error", "no prompt");
          return parseTitles(await runOnDevice(device, { signal: abort.signal }), title);
        },
        server: async () => {
          setRanOn("server");
          // The server reads the stored page: unsaved changes go first.
          await flushOpenDocuments().catch(() => {});
          return parseTitles((await suggestTitlesAi(body, abort.signal)).titles || [], title);
        },
      });
      if (controller.current !== abort) return;
      if (!result.length) throw new Error(tRef.current("Die KI hat keinen brauchbaren Titel geliefert. Bitte erneut versuchen.", "The AI did not return a usable title. Please try again."));
      setPhase({ step: "done", titles: result });
      setValue(result[0]);
    } catch (e) {
      if (controller.current !== abort || (e as Error).name === "AbortError") return;
      setPhase({ step: "failed", message: e instanceof DeviceAiError ? deviceErrorText(e, tRef.current) : (e as Error).message });
    }
  }, [pageId, rowId, locale, title]);
  useEffect(() => {
    void run();
    return () => controller.current?.abort();
  }, [run]);
  useBackLayer(!phone, onClose);
  // Escape and a click outside close it (the sheet does so itself).
  useEffect(() => {
    if (phone) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const down = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", down);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", down);
    };
  }, [onClose, phone]);
  // On phones not into the field: the keyboard would cover the suggestions.
  useEffect(() => {
    if (phase.step !== "working") (phase.step === "done" && !phone ? field.current : box.current)?.focus();
  }, [phase.step, phone]);

  const chosen = cleanTitle(value);
  const apply = async () => {
    if (!chosen) return;
    await onApply(chosen);
    onClose();
  };
  const label = t("Titel mit KI vorschlagen", "Suggest a title with AI");
  const onDevice = ranOn === "device" && phase.step === "done" && <DeviceAiChip />;
  const button = phone ? "button" : "button compact";
  const buttons = phase.step === "done" && (
    <>
      <button type="button" className={button} onClick={() => void run()}>
        <ArrowClockwise size={14} />
        {t("Neue Vorschläge", "New suggestions")}
      </button>
      <button type="button" className={button} onClick={onClose}>
        {t("Verwerfen", "Dismiss||reject")}
      </button>
      <button type="submit" form={formId} className={`${button} primary`} disabled={!chosen}>
        <Check size={14} />
        {t("Übernehmen", "Apply")}
      </button>
    </>
  );
  const content = (
    <>
      {phase.step === "working" && (
        <p className="ai-title-status" role="status">
          {t("Titel werden vorgeschlagen …", "Suggesting titles …")}
        </p>
      )}
      {phase.step === "failed" && (
        <div className="ai-title-status">
          <p role="alert">{phase.message}</p>
          <button type="button" className="button compact" onClick={() => void run()}>
            <ArrowClockwise size={14} />
            {t("Erneut versuchen", "Try again")}
          </button>
        </div>
      )}
      {phase.step === "done" && (
        <form
          id={formId}
          onSubmit={(e) => {
            e.preventDefault();
            void apply();
          }}
        >
          <div className="ai-title-options" role="group" aria-label={t("Vorschläge", "Suggestions")}>
            {phase.titles.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={value === option}
                className={`ai-title-option${value === option ? " active" : ""}`}
                onClick={() => setValue(option)}
              >
                {option}
              </button>
            ))}
          </div>
          <label className="ai-title-field">
            <span>{t("Titel", "Title")}</span>
            <input ref={field} value={value} maxLength={TITLE_LIMITS.title + 40} onChange={(e) => setValue(e.target.value)} />
          </label>
          {!phone && <div className="ai-title-actions">{buttons}</div>}
        </form>
      )}
      <AiProviderFooter device={ranOn ? ranOn === "device" : route.primary === "device"} />
    </>
  );
  if (phone)
    return (
      <Modal open title={label} onClose={onClose} footer={buttons}>
        <div ref={box} className="ai-title-body" tabIndex={-1}>
          {onDevice}
          {content}
        </div>
      </Modal>
    );
  return (
    <div ref={box} className="ai-title-popover ai-title-body" role="dialog" aria-label={label} tabIndex={-1}>
      <div className="ai-title-head">
        <Sparkle size={15} weight="fill" aria-hidden />
        <strong>{label}</strong>
        {onDevice}
        <button type="button" className="icon-button" aria-label={t("Verwerfen", "Dismiss||reject")} title={t("Verwerfen", "Dismiss||reject")} onClick={onClose}>
          <X size={15} />
        </button>
      </div>
      {content}
    </div>
  );
}
