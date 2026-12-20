"use client";
// "Titel mit KI vorschlagen" (#805): a small popover below a page's title.
// It asks for one to three titles from the page's content – the instance's
// AI (POST /api/ai/titles, modules/ai/titles.ts), or Apple's model in the apps
// on the prompt the server built – and lists them: pick one, change it in
// the field, "Übernehmen" renames the page like typing the title would.
// "Verwerfen" (or Escape) closes it; nothing changes without the click.
// Loaded only when opened (modules/documents/ui/page-chrome.tsx).
import { aiError } from "./ai-error";
import { useEffectEvent, useRef, useState } from "react";
import { useDocumentListener } from "@/modules/ui/ui/browser-effects";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { ArrowClockwise, Check, Sparkle, X } from "@phosphor-icons/react";
import { suggestTitlesAi } from "@/modules/ai/client";
import { DeviceAiError, deviceErrorText, runOnDevice, runRouted, type AiRoute } from "@/modules/ai/device";
import { cleanTitle, parseTitles, TITLE_LIMITS } from "@/modules/shared/title-shared";
import { flushOpenDocuments } from "@/modules/document-model/document-flush";
import { aiLocale } from "@/modules/i18n/i18n";
import { AiProviderFooter, DeviceAiChip } from "@/modules/ui/ui/ai-context";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { cn } from "@/modules/ui/cn";

// The popover (`ai-title-popover`: in a record, app/globals.css
// .record-title-suggest .ai-title-popover moved it up; the variant keeps that),
// a suggestion, the status line.
const POPOVER =
  "ai-title-popover absolute top-full left-0 z-30 mt-1 display-grid w-[min(27.5rem,100%)] gap-2.5 rounded-md border border-border bg-surface p-3 text-base shadow-raised focus:[outline:none] ai-title-narrow:w-full [.record-title-suggest_&]:top-0 [.record-title-suggest_&]:-mt-2";
const OPTION =
  "cursor-pointer rounded-control border border-border px-2.5 py-1.75 text-left text-foreground wrap-anywhere ai-title-narrow:min-h-10";
const STATUS = "m-0 display-grid justify-items-start gap-2 text-muted-foreground";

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
  onApply: (title: string) => void | Promise<void>;
  onClose: () => void;
}) {
  const t = useT();
  const locale = aiLocale(useLocale());
  const [phase, setPhase] = useState<Phase>({ step: "working" });
  const [value, setValue] = useState("");
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState("");
  const [ranOn, setRanOn] = useState<"device" | "server" | null>(null);
  const controller = useRef<AbortController | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);

  const run = (body: { pageId: string; rowId?: string; locale: string }) => {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setPhase({ step: "working" });
    setApplyError("");
    setApplying(false);
    setRanOn(null);
    runRouted(route, {
      device: async () => {
        setRanOn("device");
        const { device } = await suggestTitlesAi({ ...body, device: true }, abort.signal);
        if (!device) throw new DeviceAiError("error", "no prompt");
        return parseTitles(await runOnDevice(device, { signal: abort.signal }), title);
      },
      server: async () => {
        abort.signal.throwIfAborted();
        setRanOn("server");
        // The server reads the stored page: unsaved changes go first.
        await flushOpenDocuments();
        abort.signal.throwIfAborted();
        return parseTitles((await suggestTitlesAi(body, abort.signal)).titles || [], title);
      },
    }).then(({ result }) => {
      if (controller.current !== abort || abort.signal.aborted) return;
      if (!result.length) {
        throw new Error(t("Die KI hat keinen brauchbaren Titel geliefert. Bitte erneut versuchen.", "The AI did not return a usable title. Please try again."));
      }
      setPhase({ step: "done", titles: result });
      setValue(result[0]);
    }).catch((e) => {
      if (controller.current !== abort || abort.signal.aborted) return;
      setPhase({ step: "failed", message: e instanceof DeviceAiError ? deviceErrorText(e, t) : aiError(e) });
    });
  };
  const start = useEffectEvent(run);
  useSubscription(() => {
    start({ pageId, ...(rowId && { rowId }), locale });
    return () => controller.current?.abort();
  }, [pageId, rowId, locale]);
  const retry = () => run({ pageId, ...(rowId && { rowId }), locale });
  useDocumentListener("keydown", (event) => {
    if (event.key === "Escape") onClose();
  });
  useDocumentListener("pointerdown", (event) => {
    if (box.current && (!(event.target instanceof Node) || !box.current.contains(event.target))) onClose();
  });
  useLayoutSync(() => {
    if (phase.step !== "working") (phase.step === "done" ? field.current : box.current)?.focus();
  }, [phase.step]);

  const chosen = cleanTitle(value);
  const apply = async () => {
    const current = controller.current;
    if (!chosen || applying || !current || current.signal.aborted) return;
    setApplying(true);
    setApplyError("");
    try {
      await onApply(chosen);
      if (!current.signal.aborted) onClose();
    } catch (error) {
      if (!current.signal.aborted) setApplyError(aiError(error));
    } finally {
      if (!current.signal.aborted) setApplying(false);
    }
  };
  const label = t("Titel mit KI vorschlagen", "Suggest a title with AI");
  return (
    <div ref={box} className={POPOVER} role="dialog" aria-label={label} tabIndex={-1}>
      <div className="flex items-center gap-1.5">
        <Sparkle size={15} weight="fill" aria-hidden className="text-primary" />
        <strong>{label}</strong>
        {ranOn === "device" && phase.step === "done" && <DeviceAiChip />}
        <button type="button" className="icon-button ml-auto" aria-label={t("Verwerfen", "Dismiss||reject")} title={t("Verwerfen", "Dismiss||reject")} onClick={onClose}>
          <X size={15} />
        </button>
      </div>
      {phase.step === "working" && (
        <p className={STATUS} role="status">
          {t("Titel werden vorgeschlagen …", "Suggesting titles …")}
        </p>
      )}
      {phase.step === "failed" && (
        <div className={STATUS}>
          <p role="alert" className="m-0 text-foreground">{phase.message}</p>
          <button type="button" className="button compact" onClick={retry}>
            <ArrowClockwise size={14} />
            {t("Erneut versuchen", "Try again")}
          </button>
        </div>
      )}
      {phase.step === "done" && (
        <form
          className="display-grid gap-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            return apply();
          }}
        >
          <div className="display-grid gap-1" role="group" aria-label={t("Vorschläge", "Suggestions")}>
            {phase.titles.map((option) => (
              <button
                key={option}
                type="button"
                disabled={applying}
                aria-pressed={value === option}
                className={cn(OPTION, value === option ? "border-primary [background:var(--blue-light)]" : "hover-any:bg-hover")}
                onClick={() => setValue(option)}
              >
                {option}
              </button>
            ))}
          </div>
          <label className="display-grid gap-1 text-sm text-muted-foreground">
            <span>{t("Titel", "Title")}</span>
            <input disabled={applying} ref={field} className="min-h-8.5 w-full text-base ai-title-narrow:min-h-10" value={value} maxLength={TITLE_LIMITS.title + 40} onChange={(e) => setValue(e.target.value)} />
          </label>
          {applyError && <p role="alert">{applyError}</p>}
          <div className="no-select flex flex-wrap justify-end gap-1.5">
            <button type="button" className="button compact" disabled={applying} onClick={retry}>
              <ArrowClockwise size={14} />
              {t("Neue Vorschläge", "New suggestions")}
            </button>
            <button type="button" className="button compact" onClick={onClose}>
              {t("Verwerfen", "Dismiss||reject")}
            </button>
            <button type="submit" className="button compact primary" disabled={!chosen || applying}>
              <Check size={14} />
              {t("Übernehmen", "Apply")}
            </button>
          </div>
        </form>
      )}
      <AiProviderFooter device={ranOn ? ranOn === "device" : route.primary === "device"} />
    </div>
  );
}
