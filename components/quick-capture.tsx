"use client";
// Quick capture: one field for the title, one for the text, saved straight
// into the default capture database (an inbox). Works offline: the record
// waits on the device and is created once the connection is back.
// "Text verbessern" (#172, only online and where the writing assistant may
// run for the chosen database): title and text go to the writing assistant's
// "improve" action (lib/capture-improve.ts) – on the server or on this
// device, as in the editor – and the answer is shown as a preview to take
// ("Übernehmen") or not ("Original behalten"). Nothing is saved by it.
// With `screen` the form is the start screen of a phone (components/
// start-capture.tsx, lib/start-screen.ts) instead of a sheet: no dialog
// around it, and the second button leaves for the app.
// #1119: on phones the text field is folded into "+ Text" under the title
// (lib/capture-text-field.ts) – opened, it opens again next time on this
// device; empty, the same control folds it again.
// #1930: "In vorhandenen Eintrag …" appends to the text of a record instead
// of making one (components/capture-entry.tsx) – as a task, with the
// shorthand of quick capture, through POST /api/capture/save; only online.
// #1936: "+ Eigenschaft" sets properties of the new record
// (components/capture-properties.tsx); another database drops the values.
import { useEffect, useId, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowClockwise, Check, Minus, Plus, Sparkle, Stop, X } from "@phosphor-icons/react";
import { PHONE_MEDIA } from "@/lib/phone-media";
import { captureTextShown, captureTextToggle, readCaptureTextOpen, writeCaptureTextOpen } from "@/lib/capture-text-field";
import { useMedia } from "./use-media";
import { aiLocale } from "@/lib/i18n";
import { streamAiFrom } from "@/lib/ai/client";
import { DeviceAiError, deviceErrorText, runOnDevice, runRouted } from "@/lib/ai/device";
import { deviceWriteFits, deviceWritePrompt } from "@/lib/ai/device-prompts";
import { capturePropertyFields, type CaptureProperty, type CaptureTemplate } from "@/lib/capture-property-values";
import { captureImprovable, captureImproveChanged, captureImproveSource, lostCaptureTokens, parseCaptureImprove, type CaptureText } from "@/lib/capture-improve";
import { useLocale, useT } from "./i18n";
import { api, Modal } from "./ui";
import { AiProviderFooter, DeviceAiChip, useAiBlockedHint, useAiRoute } from "./ai-context";
import type { CaptureEntryHit } from "./capture-entry";
import { CaptureTargetPicker, rememberCaptureTarget, useCaptureTargets } from "./capture-target";
import { loadView } from "./load-view";
import { searchHoldsEscape } from "./move-target-picker";

// Loaded once they show, not with every page. Both ask the server: without a
// connection the sheet does without the properties, and says nothing.
const CaptureProperties = dynamic(() => loadView(() => import("./capture-properties").then((m) => m.CaptureProperties), { quiet: true }), { ssr: false });
const CaptureEntrySearch = dynamic(() => loadView(() => import("./capture-entry").then((m) => m.CaptureEntrySearch)), { ssr: false });
const CaptureEntryChosen = dynamic(() => loadView(() => import("./capture-entry").then((m) => m.CaptureEntryChosen)), { ssr: false });

type Improve = {
  phase: "running" | "done" | "error";
  // What was sent, and the answer as title and text.
  source: CaptureText;
  result: CaptureText;
  error: string;
  ranOn: "device" | "server" | null;
};

export function QuickCapture({
  workspaceId,
  online = true,
  onClose,
  mutate,
  onSaved,
  onError,
  screen = false,
}: {
  workspaceId: string;
  // The start screen (components/start-capture.tsx): no dialog; "Zur App"
  // instead of "Abbrechen" (onClose).
  screen?: boolean;
  // Offline the AI is not offered (capturing still works).
  online?: boolean;
  onClose: () => void;
  mutate: (b: Record<string, unknown>) => Promise<unknown>;
  // `skipped`: properties set here that the server did not take.
  onSaved: (pageId: string, rowId: string, offline: boolean, skipped?: string[]) => void;
  onError: (error: unknown) => void;
}) {
  const t = useT();
  const textLocaleNow = aiLocale(useLocale());
  const [targets] = useCaptureTargets(workspaceId);
  const [database, setDatabase] = useState("");
  const [makeDefault, setMakeDefault] = useState(false);
  const [properties, setProperties] = useState<CaptureProperty[]>([]);
  const [template, setTemplate] = useState<CaptureTemplate>(undefined);
  // #1930: an existing record; "search" while one is being looked for.
  const [entry, setEntry] = useState<CaptureEntryHit | "search" | null>(null);
  const [task, setTask] = useState(true);
  const chosen = entry && entry !== "search" ? entry : null;
  const entryButton = useRef<HTMLButtonElement>(null);
  const leaveEntry = () => {
    setEntry(null);
    requestAnimationFrame(() => entryButton.current?.focus());
  };
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  // #1119: the text field on phones – folded unless this device keeps it open.
  const phone = useMedia(PHONE_MEDIA);
  const [textOpen, setTextOpen] = useState(readCaptureTextOpen);
  const [focusText, setFocusText] = useState(false);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const textId = useId();
  const textState = { phone, open: textOpen, text };
  const textShown = captureTextShown(textState);
  const textToggle = captureTextToggle(textState);
  useEffect(() => {
    if (!focusText) return;
    setFocusText(false);
    textArea.current?.focus();
  }, [focusText]);
  const [busy, setBusy] = useState(false);
  const improve = useImprove(chosen?.pageId ?? database, online);
  const blockedHint = useAiBlockedHint();
  const titleField = useRef<HTMLInputElement>(null);
  const improveButton = useRef<HTMLButtonElement>(null);
  const useButton = useRef<HTMLButtonElement>(null);
  const { state: improving, reset: resetImprove } = improve;
  // Typing on after asking: the answer is for the old text, so it goes.
  useEffect(() => {
    if (improving && (improving.source.title !== title || improving.source.text !== text)) resetImprove();
  }, [improving, title, text, resetImprove]);
  // The answer is there: the focus on "Übernehmen".
  useEffect(() => {
    if (improving?.phase === "done") useButton.current?.focus();
  }, [improving?.phase]);
  useEffect(() => {
    if (targets) setDatabase((current) => current || targets.default || targets.databases[0]?.id || "");
  }, [targets]);
  // Offline the list of databases is not available: the last one is kept.
  useEffect(() => {
    if (!targets || targets.databases.length) return;
    try {
      const last = localStorage.getItem(`flowplan-capture:${workspaceId}`);
      if (last) setDatabase(last);
    } catch {}
  }, [targets, workspaceId]);
  const save = async () => {
    if (entry === "search" || !(chosen || database) || (!title.trim() && !text.trim())) return;
    setBusy(true);
    try {
      if (chosen) {
        await api("/api/capture/save", {
          targetId: chosen.pageId,
          rowId: chosen.rowId,
          text: [title.trim(), text.trim()].filter(Boolean).join("\n"),
          task,
          dueToday: false,
          today: localDay(),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          locale: textLocaleNow,
        });
        onSaved(chosen.pageId, chosen.rowId, false);
        return;
      }
      const rowId = crypto.randomUUID();
      const fields = capturePropertyFields(properties);
      const result = (await mutate({
        action: "capture.record",
        pageId: database,
        rowId,
        title,
        text,
        ...(Object.keys(fields).length ? { fields, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } : {}),
        ...(template !== undefined ? { templateId: template } : {}),
      })) as { offline?: boolean; skipped?: string[] } | null;
      try {
        localStorage.setItem(`flowplan-capture:${workspaceId}`, database);
      } catch {}
      if (makeDefault && !result?.offline) await rememberCaptureTarget(workspaceId, database, targets).catch(() => undefined);
      onSaved(database, rowId, !!result?.offline, result?.skipped);
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  const offlineFallback = targets && !targets.databases.length && database;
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
      value={text}
      maxLength={20000}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          void save();
        }
      }}
      placeholder={t("Optional – Gedanken, Link, Notiz …", "Optional – thoughts, link, note …")}
    />
  );
  const form = (
      <form
        className={screen ? "quick-capture start-capture-form" : "quick-capture"}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label>
          {t("Titel", "Title")}
          <input ref={titleField} autoFocus value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} placeholder={t("Was willst du festhalten?", "What do you want to capture?")} />
        </label>
        {phone ? (
          // A field group, no label: a label would pass taps on the field to the button.
          <div className="field-group quick-capture-text">
            <button
              type="button"
              className="quick-capture-text-toggle"
              aria-expanded={textShown}
              aria-controls={textShown ? textId : undefined}
              // A field with text stays open: then this is only its heading.
              disabled={!textToggle}
              onClick={() => {
                const open = textToggle === "open";
                setTextOpen(open);
                writeCaptureTextOpen(open);
                if (open) setFocusText(true);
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
          <div className="quick-capture-ai-row">
            <button
              ref={improveButton}
              type="button"
              className="button compact quick-capture-improve"
              disabled={!improve.usable || !(chosen || database) || !captureImprovable({ title, text })}
              title={
                improve.usable
                  ? t("Rechtschreibung und Grammatik mit KI verbessern – gespeichert wird erst mit „Erfassen“", "Improve spelling and grammar with AI – nothing is saved until “Capture”")
                  : blockedHint
              }
              onClick={() => improve.run({ title, text })}
            >
              <Sparkle size={14} weight="fill" aria-hidden /> {t("Text verbessern", "Improve text")}
            </button>
          </div>
        )}
        {improving && (
          <div className="quick-capture-ai" role="region" aria-label={t("KI-Vorschlag", "AI suggestion")}>
            <p className="ai-writer-job">
              <Sparkle size={14} weight="fill" aria-hidden /> <span>{t("Text verbessern", "Improve text")}</span>
              {improving.ranOn === "device" && <DeviceAiChip />}
            </p>
            <div className={`ai-preview quick-capture-preview${improving.phase === "running" ? " streaming" : ""}`} aria-live="polite" aria-busy={improving.phase === "running"}>
              {improving.result.title || improving.result.text ? (
                <div>
                  {improving.result.title && <p className="quick-capture-preview-title">{improving.result.title}</p>}
                  {improving.result.text && <p className="quick-capture-preview-text">{improving.result.text}</p>}
                </div>
              ) : improving.phase === "running" ? (
                <p className="muted">{improving.ranOn === "device" ? t("Die KI auf diesem Gerät schreibt …", "The on-device AI is writing …") : t("Die KI schreibt …", "The AI is writing …")}</p>
              ) : null}
              {improving.phase === "done" && !changed && <p className="muted small">{t("Die KI hat nichts zu verbessern gefunden.", "The AI found nothing to improve.")}</p>}
              {lost.length > 0 && (
                <p className="quick-capture-lost" role="alert">
                  {t(`Die KI hat Kurzschreibweisen oder Links verändert oder entfernt: ${lost.join(" ")}`, `The AI changed or removed shorthand or links: ${lost.join(" ")}`)}
                </p>
              )}
              {improving.error && (
                <p className="error" role="alert">
                  {improving.error}
                </p>
              )}
            </div>
            <div className="ai-writer-buttons">
              {improving.phase === "running" ? (
                <button type="button" className="button compact" onClick={improve.stop}>
                  <Stop size={14} weight="fill" aria-hidden /> {t("Stopp", "Stop")}
                </button>
              ) : (
                <>
                  {improving.phase === "done" && changed && (
                    <button
                      ref={useButton}
                      type="button"
                      className="button primary compact"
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
                    <button type="button" className="button compact" onClick={() => improve.run(improving.source)}>
                      <ArrowClockwise size={14} aria-hidden /> {t("Erneut versuchen", "Try again")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="button compact"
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
        {chosen ? (
          <CaptureEntryChosen entry={chosen} task={task} onTask={setTask} onRemove={leaveEntry} />
        ) : entry === "search" ? (
          <CaptureEntrySearch
            workspaceId={workspaceId}
            onChoose={(found) => {
              setEntry(found);
              titleField.current?.focus();
            }}
            onCancel={leaveEntry}
          />
        ) : offlineFallback ? (
          <p className="muted small">{t("Offline: wird in die zuletzt gewählte Datenbank erfasst, sobald die Verbindung zurück ist.", "Offline: captured into the last chosen database once the connection is back.")}</p>
        ) : (
          <>
            <CaptureTargetPicker targets={targets} value={database} onChange={(next) => {
                setDatabase(next);
                setProperties([]);
                setTemplate(undefined);
              }} makeDefault={makeDefault} onMakeDefault={setMakeDefault} />
            {!!targets?.databases.length && (online || properties.length > 0 || template !== undefined) && (
              <CaptureProperties database={database} properties={properties} onChange={setProperties} template={template} onTemplate={setTemplate} />
            )}
            {online && !!targets?.databases.length && (
              <button ref={entryButton} type="button" className="text-button capture-entry-open" onClick={() => setEntry("search")}>
                {t("In vorhandenen Eintrag …", "Into an existing record …")}
              </button>
            )}
          </>
        )}
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {screen ? t("Zur App", "To the app") : t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={busy || improving?.phase === "running" || entry === "search" || !(chosen || database) || (!title.trim() && !text.trim())}>
            {busy ? t("Wird gespeichert …", "Saving …") : t("Erfassen", "Capture")}
          </button>
        </div>
      </form>
  );
  if (screen) return form;
  return (
    <Modal open sheet onClose={onClose} dirty={!!(title.trim() || text.trim() || properties.length)} onEscapeKeyDown={searchHoldsEscape} title={t("Erfassen", "Capture")}>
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
  const routeRef = useRef(route);
  routeRef.current = route;
  const controller = useRef<AbortController | null>(null);
  const [state, setState] = useState<Improve | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const [reset] = useState(() => () => {
    controller.current?.abort();
    controller.current = null;
    setState(null);
  });
  // Going offline: stopped, the original stays.
  useEffect(() => {
    if (!online) reset();
  }, [online, reset]);
  const run = (source: CaptureText) => {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const text = captureImproveSource(source);
    const update = (next: Partial<Improve>) => {
      if (controller.current === abort) setState((current) => (current ? { ...current, ...next } : current));
    };
    setState({ phase: "running", source, result: { title: "", text: "" }, error: "", ranOn: null });
    const onText = (all: string) => update({ result: parseCaptureImprove(all, source) });
    void (async () => {
      try {
        const { result } = await runRouted(routeRef.current, {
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
        if ((e as Error).name === "AbortError") return reset();
        update({ phase: "error", error: e instanceof DeviceAiError ? deviceErrorText(e, t) : (e as Error).message });
      }
    })();
  };
  return {
    offered: online && route.availability !== "hidden",
    usable: route.availability === "ok",
    primary: route.primary,
    state,
    run,
    reset,
    stop: () => controller.current?.abort(),
  };
}

// Today on this device, as YYYY-MM-DD (dates in the capture are relative to it).
function localDay() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
