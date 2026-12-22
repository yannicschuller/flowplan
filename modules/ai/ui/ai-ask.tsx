"use client";
// "KI fragen": questions about the workspace, answered with numbered sources
// (modules/ai/ask.ts). A panel docked on the right of the workspace (from 1100 px,
// modules/app-shell/ui/workspace-app.tsx puts it into the app shell's grid, so the page
// narrows instead of being covered; the page's layout follows the room it
// has left, app/globals.css "@container main"), lying over the page on
// narrower windows until it is pinned ("Anheften", modules/ai/ask-panel.ts), or a
// bottom sheet on phones that is swiped down to a small pill. It is no
// dialog: the page stays usable, the answer keeps streaming while the
// person scrolls, writes or opens other pages, and closing only hides it. The conversation is kept in this browser
// tab only (sessionStorage) – the server stores none of it.
// "Diese Seite" (#135): with a page open, the chip above the question is on
// and the page goes along in full (the server checks that the person and the
// AI may read it). Under such an answer, people who may edit the page can
// put it in as suggested changes ("Als Änderungsvorschlag einfügen",
// modules/ai/page-edit.ts) – accepted or rejected one by one in the document.
// The layout ("Chat mit Vorschlägen"): a quiet header, before the first
// question a greeting with a few questions that fit what is open
// (modules/ai/ask-suggestions.ts), the conversation as chat, and at the bottom
// one composer box with the question, where to look, the model and send.
// Instructions (#462): an input that asks for changes ("Lege für jedes
// Projekt eine Seite an …") gets a plan instead of an answer – the AI reads
// (read-only), then proposes steps to check and run (modules/ai/ui/ai-plan.tsx,
// loaded only then). Plain questions go straight to the answer; the switch
// "Nur antworten" turns plans off.
import { copyToClipboard } from "@/modules/ui/ui/clipboard-fallback";
import { aiError } from "./ai-error";
import { AiQuotaNote } from "@/modules/admin/ui/ai-quota";
import { AiModelRadios } from "@/modules/ui/ui/ai-model-choice";
import { Fragment, lazy, Suspense, useCallback, useId, useRef, useState, type ReactNode, useMemo } from "react";
import { useDocumentListener } from "@/modules/ui/ui/browser-effects";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { ArrowClockwise, ArrowSquareOut, ArrowUp, CalendarCheck, CaretDown, ChatText, Check, Copy, FileText, Info, Lifebuoy, ListBullets, ListChecks, MagnifyingGlass, PencilLine, Plus, PushPin, PushPinSlash, Sparkle, Stop, Warning, X } from "@phosphor-icons/react";
import { tr } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { PageIcon, showNotice } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { AiActionsPanel, type AiActionsRequest } from "./ai-actions";
import { AiMarkdown } from "./ai-markdown";
import { SidebarResize } from "@/modules/ui/ui/sidebar-resize";
import { useSheetDrag } from "@/modules/ui/ui/sheet-drag";
import { SHEET_HANDLE } from "@/modules/ui/ui/sheet-drag-shared";
import { useMedia } from "@/modules/ui/ui/use-media";
import { PHONE_MEDIA } from "@/modules/ui/phone-media";
import { addBackCloser } from "@/modules/settings-kit/app-back";
import { ASK_DEFAULT, ASK_MIN, ASK_OVERLAY_MEDIA, askMax, clampAsk } from "@/modules/ai/ask-panel";
import { askAi, aiPageReadable, aiUsable, citationParts, helpSourceUrl, planAi, splitSources, suggestPageChanges, type AskScope, type AskSource } from "@/modules/ai/client";
import { plainQuestion, readItemText, type PlanReadItem } from "@/modules/ai/plan-shared";
import type { PlanState } from "./ai-plan";
import { AI_PROVIDER_NAMES, AI_PROVIDER_NAMES_EN, type AiStatus } from "@/modules/shared/features";
import { askSuggestions, firstName, modelDisplayName, recentAskPages, type AskSuggestion } from "@/modules/ai/ask-suggestions";
import type { Page, Space } from "@/modules/shared/types";
import { ASK_STORAGE_PREFIX } from "@/modules/shared/tab-storage";
import { cn } from "@/modules/ui/cn";
import { PROPOSAL_LOADING, THINKING } from "./ai-parts";

// The panel's parts (Tailwind unit U4+; the rules of app/globals.css they
// replace are in .claude/skills/sync-upstream/rewrites.json). The panel's own
// box (.ask-panel: the app shell's third column, over the page on narrower
// windows, the bottom sheet on phones) keeps the old CSS, as the app shell's
// rules place it.
// A small round button of the header and under an answer (copy, suggest, actions).
const HEAD_BUTTON = "icon-button h-7 w-7 p-0 rounded-control text-muted-foreground hover:text-foreground max-phone:h-10 max-phone:w-10";
const TOOL_BUTTON = "icon-button h-7 w-7 p-0 rounded-control text-muted-foreground enabled:hover:text-foreground";
// A quiet pill of the composer's bottom row: where to look, the model.
const PILL =
  "gap-1 h-7 py-0 px-2 border-0 border-none border-current rounded-control bg-transparent bg-position-[0_0] text-secondary-text text-sm-plus font-medium whitespace-nowrap hover:bg-hover hover:text-foreground";
const PILL_FOCUS = "focus-visible:[outline:none] focus-visible:shadow-[0_0_0_0.125rem_var(--blue)]";
// The round send (stop) button of the composer.
const SEND =
  "flex-none w-8 h-8 ml-auto p-0 rounded-[50%] [background:var(--blue)] text-primary-foreground [transition:background-color_var(--motion-fast,0.15s)_ease,color_var(--motion-fast,0.15s)_ease] enabled:hover:bg-primary-hover disabled:[background:var(--hover)] disabled:text-muted-foreground disabled:opacity-100 disabled:cursor-default";
// The model's details: a term and its value.
const FACT_TERM = "text-muted-foreground";
const FACT = "min-w-0 m-0 text-foreground wrap-anywhere";
// A source's page or workspace under its title.
const SOURCE_SMALL = "overflow-hidden text-ellipsis text-muted-foreground text-xs-plus";

type Message = {
  role: "user" | "assistant";
  content: string;
  sources?: AskSource[];
  error?: boolean;
  streaming?: boolean;
  // "Diese Seite": the page that went along with the question (cut to fit: truncated).
  page?: { id: string; title: string; truncated?: boolean };
  // "Als Änderungsvorschlag einfügen": running, or what came of it.
  suggest?: { busy?: boolean; text?: string; error?: boolean };
  // An instruction (#462): what the AI reads while planning, then the plan.
  reading?: PlanReadItem[];
  planning?: boolean;
  plan?: PlanState;
};
// The plan card, loaded with the first plan.
const AiPlanCard = lazy(() => import("./ai-plan").then((m) => ({ default: m.AiPlanCard })));
// The open page as the panel knows it.
export type AskCurrentPage = { id: string; title: string; kind?: string; editable?: boolean; encrypted?: boolean; hasDate?: boolean };
type Stored = { messages: Message[]; scope: string; across?: boolean; onlyAnswer?: boolean };
const storageKey = (workspaceId: string) => `${ASK_STORAGE_PREFIX}${workspaceId}`;
const MAX_TURNS = 20;

// Up to this width the panel is a bottom sheet (the phone layout of
// app/globals.css). Its width on wider screens: modules/ai/ask-panel.ts.
export const ASK_SHEET_MEDIA = PHONE_MEDIA;
// A request to open: `n` changes with every request, `question` fills the
// field when it is not empty.
export type AskRequest = { question: string; n: number };

function load(workspaceId: string): Stored {
  const empty = { messages: [], scope: "workspace", across: false };
  try {
    const raw = JSON.parse(sessionStorage.getItem(storageKey(workspaceId)) || "null");
    if (raw && Array.isArray(raw.messages))
      return {
        // A plan interrupted while running shows as not run (the server has the truth).
        messages: raw.messages.filter((m: Message) => !m.streaming).map((m: Message) => (m.plan && (m.plan.phase === "running" || m.plan.phase === "undoing") ? { ...m, plan: { ...m.plan, phase: m.plan.phase === "running" ? "preview" : "done" } } : m)),
        scope: String(raw.scope || "workspace"),
        across: !!raw.across,
        onlyAnswer: !!raw.onlyAnswer,
      };
  } catch {
    return empty;
  }
  return empty;
}
function save(workspaceId: string, stored: Stored) {
  try {
    const key = storageKey(workspaceId);
    if (!stored.messages.length) sessionStorage.removeItem(key);
    sessionStorage.setItem(key, JSON.stringify(stored));
  } catch {
    if (stored.messages.length) showNotice(tr("Nicht gespeichert", "Not saved"));
  }
}

// The window's width (0 before the first measurement), for the panel's
// limits: at most 45 % of it.
function useViewportWidth() {
  // The panel mounts in the browser only (with the first opening).
  const [width, setWidth] = useState(() => (globalThis.window === undefined ? 0 : document.documentElement.clientWidth || window.innerWidth));
  useSubscription(() => {
    const update = () => setWidth(document.documentElement.clientWidth || window.innerWidth);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return width;
}

export { useMedia };

type AskPanelProps = {
  // Shown: the person opened it and has not closed it.
  open: boolean;
  // Out of sight for a while (focus mode); the conversation goes on.
  hidden?: boolean;
  request: AskRequest | null;
  onClose: () => void;
  workspaceId: string;
  ai: AiStatus | undefined;
  spaces: Space[];
  currentPage: AskCurrentPage | null;
  onOpenSource: (pageId: string, rowId?: string) => void;
  // The dragged width (null: the default); shown within the limits of the
  // window (modules/ai/ask-panel.ts).
  width: number | null;
  onWidth: (width: number | null) => void;
  // Narrow windows: docked beside the page instead of over it.
  pinned: boolean;
  onPinned: (pinned: boolean) => void;
  // For the greeting and the suggestions before the first question.
  userName?: string;
  pages?: Page[];
  recentVisits?: { pageId: string; seenAt: number }[];
};

export function AskPanel(props: AskPanelProps) {
  const { workspaceId, request } = props;
  const [drafts, setDrafts] = useState(() => new Map<string, string>());
  const question = drafts.get(workspaceId) || "";
  const setQuestion = (value: string) => setDrafts((previous) => {
    const next = new Map(previous);
    if (value) next.set(workspaceId, value);
    else next.delete(workspaceId);
    return next;
  });
  const [minimised, setMinimised] = useState(false);
  const [lastRequest, setLastRequest] = useState<number>();
  if (lastRequest !== request?.n) {
    setLastRequest(request?.n);
    if (request) {
      setMinimised(false);
      if (request.question) setQuestion(request.question);
    }
  }
  return <Conversation key={workspaceId} {...props} question={question} setQuestion={setQuestion} minimised={minimised} setMinimised={setMinimised} />;
}

function Conversation({
  open,
  hidden = false,
  request,
  onClose,
  workspaceId,
  ai,
  spaces,
  currentPage,
  onOpenSource,
  width,
  onWidth,
  pinned,
  onPinned,
  userName = "",
  pages = [],
  recentVisits = [],
  question,
  setQuestion,
  minimised,
  setMinimised,
}: AskPanelProps & {
  question: string;
  setQuestion: (value: string) => void;
  minimised: boolean;
  setMinimised: (value: boolean) => void;
}) {
  const t = useT();
  const headingId = useId();
  const [stored] = useState(() => load(workspaceId));
  const [messages, setMessages] = useState(stored.messages);
  const [scope, setScope] = useState(stored.scope);
  const [busy, setBusy] = useState(false);
  // "Alle Arbeitsbereiche": the question goes to every workspace of the person.
  const [across, setAcross] = useState(!!stored.across);
  // "Nur antworten": no plans, every input is answered as a question.
  const [onlyAnswer, setOnlyAnswer] = useState(!!stored.onlyAnswer);
  const [actions, setActions] = useState<AiActionsRequest | null>(null);
  const [copy, setCopy] = useState<{ message: Message; ok: boolean } | null>(null);
  // "Diese Seite": on whenever a page is opened.
  const [withPage, setWithPage] = useState(true);
  const [pageId, setPageId] = useState(currentPage?.id);
  if (pageId !== currentPage?.id) {
    setPageId(currentPage?.id);
    setWithPage(true);
  }
  if (scope.startsWith("page:") && scope !== `page:${currentPage?.id}`) setScope("workspace");
  const sheet = useMedia(ASK_SHEET_MEDIA);
  // Narrow windows: over the page unless pinned – the pin is offered there.
  const narrowWindow = useMedia(ASK_OVERLAY_MEDIA);
  const viewport = useViewportWidth();
  const shown = open && !hidden;
  const visible = shown && !(sheet && minimised);
  const controller = useRef<AbortController | null>(null);
  const panel = useRef<HTMLElement | null>(null);
  const [panelElement, setPanelElement] = useState<HTMLElement | null>(null);
  const panelRef = useCallback((node: HTMLElement | null) => {
    panel.current = node;
    setPanelElement(node);
    if (node) return () => {
      panel.current = null;
      controller.current?.abort();
      controller.current = null;
    };
  }, []);
  const log = useRef<HTMLDivElement | null>(null);
  const field = useRef<HTMLTextAreaElement | null>(null);
  // Follows the newest text unless the person scrolled up to read.
  const stick = useRef(true);
  // Where focus was before the panel took it, for when it closes.
  const returnTo = useRef<HTMLElement | null>(null);

  useLayoutSync(() => {
    if (!panel.current?.isConnected) return;
    const complete = messages.filter((m) => !m.streaming).map((m) => m.suggest?.busy ? { ...m, suggest: undefined } : m);
    save(workspaceId, { messages: complete, scope, across, onlyAnswer });
  }, [messages, scope, across, onlyAnswer, workspaceId]);
  useLayoutSync(() => {
    const el = log.current;
    // Before the first question the greeting is read from the top.
    if (el && visible && stick.current) el.scrollTop = messages.length ? el.scrollHeight : 0;
  }, [messages, visible]);
  // Every request to open: the sheet comes up, the question (if any) is in
  // the field and focus moves into the panel.
  useSubscription(() => {
    let frame: number | undefined;
    if (request?.n !== undefined) {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active !== document.body && !panel.current?.contains(active)) returnTo.current = active;
      frame = requestAnimationFrame(() => field.current?.focus({ preventScroll: true }));
    }
    return () => { if (frame !== undefined) cancelAnimationFrame(frame); };
  }, [request?.n]);
  // Closed or hidden with focus inside: focus goes back where it came from.
  useLayoutSync(() => {
    if (visible || !panel.current) return;
    const active = document.activeElement;
    if (!(active === document.body || panel.current.contains(active))) return;
    const back = returnTo.current;
    returnTo.current = null;
    if (back?.isConnected && back.getClientRects().length) back.focus({ preventScroll: true });
    else document.getElementById("main-content")?.focus({ preventScroll: true });
  }, [visible]);
  // Phones: the sheet follows the finger down and becomes the pill; "back"
  // does the same.
  useSheetDrag(panelElement, sheet && visible, { onDismiss: () => setMinimised(true), media: ASK_SHEET_MEDIA });
  useSubscription(() => {
    const remove = sheet && visible ? addBackCloser(() => setMinimised(true)) : undefined;
    return () => remove?.();
  }, [sheet, visible, setMinimised]);
  // Phones: the sheet fills what the on-screen keyboard leaves visible, so
  // the question field stays right above the keyboard.
  useSubscription(() => {
    const vv = sheet && visible ? window.visualViewport : null;
    const root = document.documentElement;
    let tallest = vv?.height ?? 0;
    const update = () => {
      if (!vv) return;
      tallest = Math.max(tallest, vv.height);
      root.style.setProperty("--ask-vv-top", `${vv.offsetTop}px`);
      root.style.setProperty("--ask-vv-height", `${vv.height}px`);
      root.classList.toggle("ask-keyboard", vv.height < tallest * 0.8);
    };
    update();
    vv?.addEventListener("resize", update);
    vv?.addEventListener("scroll", update);
    return () => {
      if (!vv) return;
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      root.style.removeProperty("--ask-vv-top");
      root.style.removeProperty("--ask-vv-height");
      root.classList.remove("ask-keyboard");
    };
  }, [sheet, visible]);
  useSubscription(() => {
    const timer = copy ? setTimeout(() => setCopy(null), 1600) : undefined;
    return () => clearTimeout(timer);
  }, [copy]);

  // Where to look and whether the open page goes along – the state, or what
  // a suggestion asks for (it sets both before it sends).
  type Target = { scope: string; across: boolean; withPage: boolean };
  const scopeOf = ({ scope, across }: Target): AskScope =>
    across
      ? { kind: "all" }
      : scope === "help"
        ? { kind: "help" }
        : scope.startsWith("page:") ? { kind: "page", pageId: scope.slice(5) } : scope.startsWith("space:") ? { kind: "space", spaceId: scope.slice(6) } : { kind: "workspace" };

  // The open page can go along: a document or database the AI may read,
  // not in an end-to-end encrypted space, not for help-only or every workspace.
  const pageReadable = !!currentPage && !currentPage.encrypted && ["document", "database", undefined].includes(currentPage.kind) && aiPageReadable(ai, currentPage.id);
  const offeredFor = (target: Target) => pageReadable && !target.across && target.scope !== "help";
  const pageOffered = offeredFor({ scope, across, withPage });

  // `before`: the conversation to continue (a retry leaves out the failed turn).
  async function send(textArg?: string, beforeArg?: Message[], targetArg?: Target) {
    const text = textArg === undefined ? question.trim() : textArg;
    const before = beforeArg === undefined ? messages : beforeArg;
    const target = targetArg === undefined ? { scope, across, withPage } : targetArg;
    if (!text || busy || controller.current) return;
    const going = offeredFor(target) && target.withPage ? currentPage : null;
    const page = going ? { id: going.id, title: going.title } : undefined;
    const history = before.filter((m) => !m.error && !m.streaming).map((m) => ({ role: m.role, content: m.content }));
    if (text === question.trim()) setQuestion("");
    setBusy(true);
    stick.current = true;
    const abort = new AbortController();
    controller.current = abort;
    setMessages([...before.slice(-(MAX_TURNS * 2 - 2)), { role: "user", content: text }, { role: "assistant", content: "", streaming: true, ...(!!page && { page }) }]);
    const update = (patch: Partial<Message>) => {
      if (controller.current !== abort) return;
      setMessages((list) => {
        const next = [...list];
        next[next.length - 1] = { ...next[next.length - 1], ...patch };
        return next;
      });
    };
    const work = async () => {
      try {
        // An instruction gets a plan (#462): unless plans are off, the input is
        // plainly a question, or the panel looks beyond this workspace.
        const plans = !onlyAnswer && aiUsable(ai, "actions") && !target.across && target.scope !== "help";
        if (plans && !plainQuestion(text)) {
          update({ planning: true });
          const outcome = await planAi({
            workspaceId,
            instruction: text,
            history,
            pageId: going?.id || null,
            signal: abort.signal,
            onEvent: (event) => {
              if (!abort.signal.aborted && event.type === "reading") update({ reading: event.items });
            },
          });
          abort.signal.throwIfAborted();
          if (outcome.kind === "plan") {
            const content = outcome.summary || (outcome.steps.length === 1 ? t("Plan mit 1 Schritt.", "Plan with 1 step.") : t(`Plan mit ${outcome.steps.length} Schritten.`, `Plan with ${outcome.steps.length} steps.`));
            update({
              streaming: false,
              planning: false,
              reading: undefined,
              content,
              plan: {
                summary: outcome.summary,
                steps: outcome.steps,
                read: outcome.read,
                tokens: outcome.tokens,
                ...(!!outcome.stopped && { stopped: outcome.stopped }),
                ...(outcome.quotaLow && { quotaLow: true }),
                chosen: outcome.steps.filter((s) => s.ok).map((s) => s.index),
                phase: "preview",
              },
            });
            return;
          }
          // The AI found it is a question after all: answered as one.
          update({ planning: false, reading: undefined });
        }
        const result = await askAi({
          workspaceId,
          question: text,
          history,
          scope: scopeOf(target),
          ...(!!page && { page: { pageId: page.id } }),
          signal: abort.signal,
          onSources: (sources) => !abort.signal.aborted && update({ sources }),
          onText: (_piece, all) => !abort.signal.aborted && update({ content: all }),
        });
        abort.signal.throwIfAborted();
        update({ content: result.text, sources: result.sources, streaming: false, ...(!!page && { page: { ...page, truncated: result.page === "truncated" } }) });
      } catch (error) {
        if (abort.signal.aborted || (error instanceof Error && error.name === "AbortError")) update({ streaming: false, planning: false, reading: undefined, content: t("Abgebrochen.", "Stopped."), error: true });
        else update({ streaming: false, planning: false, reading: undefined, content: aiError(error), error: true });
      }
    };
    await work().finally(() => {
      if (controller.current === abort) {
        setBusy(false);
        controller.current = null;
      }
    });
  }
  // The conversation up to answer `i` as suggested changes in its page.
  async function suggest(i: number) {
    const answer = messages[i];
    if (!answer?.page || answer.suggest?.busy) return;
    const pending = { busy: true };
    setMessages((list) => list.map((m) => m === answer ? { ...m, suggest: pending } : m));
    const patch = (value: Message["suggest"]) => setMessages((list) => list.map((m) => m.suggest === pending ? { ...m, suggest: value } : m));
    try {
      const history = messages
        .slice(0, i + 1)
        .filter((m) => !m.error && !m.streaming && m.content.trim())
        .map((m) => ({ role: m.role, content: m.content }));
      const result = await suggestPageChanges({ workspaceId, pageId: answer.page.id, history });
      const notApplied = result.failed
        ? result.failed === 1
          ? t(" 1 Änderung ließ sich nicht anwenden.", " 1 change could not be applied.")
          : t(` ${result.failed} Änderungen ließen sich nicht anwenden.`, ` ${result.failed} changes could not be applied.`)
        : "";
      const text = !result.proposed
        ? t("Die KI hat keine Änderung an dieser Seite vorgeschlagen.", "The AI did not propose any change to this page.")
        : !result.applied
          ? t(
              "Die Änderungen ließen sich nicht anwenden – die Seite hat sich inzwischen geändert oder die Stellen gibt es nicht mehr. Bitte erneut versuchen.",
              "The changes could not be applied – the page has changed in the meantime or those parts no longer exist. Please try again.",
            )
          : (result.applied === 1
              ? t("1 Änderungsvorschlag ist in der Seite – dort annehmen oder ablehnen.", "1 suggested change is in the page – accept or reject it there.")
              : t(`${result.applied} Änderungsvorschläge sind in der Seite – dort einzeln annehmen oder ablehnen.`, `${result.applied} suggested changes are in the page – accept or reject each there.`)) + notApplied;
      patch({ text, error: !result.applied });
    } catch (error) {
      patch({ text: aiError(error), error: true });
    }
  }
  // The last question once more, without the failed answer.
  const retry = () => {
    const asked = messages[messages.length - 2];
    if (busy || asked?.role !== "user") return;
    return send(asked.content, messages.slice(0, -2));
  };

  // Before the first question: a few that fit what is open and what the
  // person looked at last (no request, modules/ai/ask-suggestions.ts).
  const recent = useMemo(() => messages.length ? [] : recentAskPages(pages, recentVisits, { exclude: currentPage?.id, readable: (id) => aiPageReadable(ai, id) }), [messages.length, pages, recentVisits, currentPage?.id, ai]);
  const suggestions = messages.length
    ? []
    : askSuggestions({
        page: pageReadable && currentPage ? { id: currentPage.id, title: currentPage.title, kind: currentPage.kind, hasDate: currentPage.hasDate } : null,
        recent,
        help: true,
      });
  const suggestionText = (s: AskSuggestion) =>
    s.kind === "summarize"
      ? t(`Fasse „${s.title}“ zusammen`, `Summarise “${s.title}”`)
      : s.kind === "due"
        ? t("Was ist diese Woche fällig?", "What is due this week?")
        : s.kind === "recent"
          ? t(`Was steht in „${s.title}“?`, `What is in “${s.title}”?`)
          : t("Wie teile ich eine Seite öffentlich?", "How do I share a page publicly?");
  // A suggestion is sent right away, looking where it belongs: the open page
  // (and it goes along) for summaries and due dates, the help for the help
  // question, the whole workspace for a page looked at recently.
  const sendSuggestion = (s: AskSuggestion) => {
    const target: Target =
      s.kind === "help"
        ? { scope: "help", across: false, withPage }
        : s.kind === "recent"
          ? { scope: "workspace", across: false, withPage: false }
          : { scope: `page:${s.pageId}`, across: false, withPage: true };
    setScope(target.scope);
    setAcross(false);
    setWithPage(target.withPage);
    field.current?.focus({ preventScroll: true });
    return send(suggestionText(s), messages, target);
  };

  // The question field grows with its text up to a limit (CSS), then scrolls.
  useLayoutSync(() => {
    const el = field.current;
    if (!el || !visible) return;
    el.style.removeProperty("--ask-field-height");
    if (!question) return;
    el.style.setProperty("--ask-field-height", `${el.scrollHeight}px`);
  }, [question, visible]);

  // Pages and records open in the main area – the panel stays (on phones the
  // sheet makes room); help sections on docs.flowplan.org.
  const openPage = (pageId: string, rowId?: string) => {
    if (sheet) setMinimised(true);
    onOpenSource(pageId, rowId);
  };
  const openSource = (s: AskSource) => {
    const url = helpSourceUrl(s);
    if (url) window.open(url, "_blank", "noopener,noreferrer");
    else if (s.pageId) openPage(s.pageId, s.rowId);
  };
  const provider = ai?.provider;
  const last = messages[messages.length - 1];
  const name = firstName(userName);
  return (
    <>
      <aside
        ref={panelRef}
        className="ai-ask ask-panel flex flex-col"
        aria-labelledby={headingId}
        hidden={!visible}
        onKeyDown={(e) => {
          // Escape closes – only for keys pressed in the panel itself (not in
          // a dialog it opened, whose events also come through React).
          if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing || !(e.target instanceof Node) || !e.currentTarget.contains(e.target)) return;
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }}
      >
        <div className={SHEET_HANDLE} aria-hidden />
        <SidebarResize
          edge="start"
          width={clampAsk(width, viewport)}
          onWidth={onWidth}
          min={ASK_MIN}
          max={askMax(viewport)}
          fallback={ASK_DEFAULT}
          label={t("Breite von „KI fragen“", "Width of “Ask AI”")}
          hint={t("Ziehen zum Ändern, Doppelklick setzt zurück", "Drag to resize, double-click to reset")}
        />
        <header className="flex items-center gap-2 h-14.25 min-h-14.25 mr-[calc(-1rem-var(--safe-right,0rem))] -ml-4 py-0 pr-[calc(0.625rem+var(--safe-right,0rem))] pl-4 border-b border-b-border max-phone:h-12.5 max-phone:min-h-12.5 max-phone:mr-[calc(-0.875rem-var(--safe-right))] max-phone:ml-[calc(-0.875rem-var(--safe-left))] max-phone:pr-[calc(0.375rem+var(--safe-right))] max-phone:pl-[calc(0.875rem+var(--safe-left))]">
          <Sparkle size={16} weight="fill" aria-hidden="true" className="flex-none text-primary" />
          <h2 id={headingId} className="flex-1 min-w-0 m-0 text-base font-semibold tracking-[-0.005em]">{t("KI fragen", "Ask AI")}</h2>
          {!!messages.length && (
            <button
              type="button"
              className="flex-none gap-1 h-7 mr-0.5 py-0 pr-2.5 pl-2 border border-border rounded-control text-secondary-text text-sm-plus font-medium hover:enabled:text-foreground"
              aria-label={t("Neues Gespräch", "New conversation")}
              title={t("Neues Gespräch", "New conversation")}
              disabled={busy}
              onClick={() => {
                setMessages([]);
                setCopy(null);
                setQuestion("");
                field.current?.focus();
              }}
            >
              <Plus size={14} weight="bold" aria-hidden="true" />
              <span>{t("Neu", "New")}</span>
            </button>
          )}
          {narrowWindow && (
            <button
              type="button"
              className={cn(HEAD_BUTTON, pinned && "active bg-blue-light text-accent-strong")}
              aria-label={t("Anheften", "Pin")}
              aria-pressed={pinned}
              title={
                pinned
                  ? t("Lösen – wieder über der Seite zeigen", "Unpin – show over the page again")
                  : t("Anheften – neben der Seite zeigen", "Pin – show beside the page")
              }
              onClick={() => onPinned(!pinned)}
            >
              {pinned ? <PushPinSlash size={16} /> : <PushPin size={16} />}
            </button>
          )}
          {sheet && (
            <button type="button" className={HEAD_BUTTON} aria-label={t("Verkleinern", "Minimise")} title={t("Verkleinern – die Antwort läuft weiter", "Minimise – the answer keeps going")} onClick={() => setMinimised(true)}>
              <CaretDown size={17} />
            </button>
          )}
          <button type="button" className={HEAD_BUTTON} aria-label={t("„KI fragen“ schließen", "Close “Ask AI”")} title={t("Schließen", "Close")} onClick={onClose}>
            <X size={17} />
          </button>
        </header>
        {provider?.source === "instance" && <AiQuotaNote />}
        <div
          className="ai-ask-log flex flex-auto flex-col gap-5 min-h-0 overflow-y-auto overscroll-contain -mx-4 pt-6 px-4 pb-4 max-phone:mr-[calc(-0.875rem-var(--safe-right))] max-phone:ml-[calc(-0.875rem-var(--safe-left))] max-phone:pt-5 max-phone:pr-[calc(0.875rem+var(--safe-right))] max-phone:pb-3 max-phone:pl-[calc(0.875rem+var(--safe-left))]"
          aria-live="polite"
          aria-busy={busy}
          ref={log}
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
          }}
        >
          {!messages.length && (
            <div className="flex flex-col my-auto mx-0 pt-2 px-1 pb-4 max-w-120">
              <h3 className="m-0 text-foreground font-display font-display-face text-[2.125rem] leading-[1.1] [font-feature-settings:normal] tracking-[-0.01em] max-phone:text-[1.875rem]">{name ? t(`Hallo ${name}`, `Hi ${name}`) : t("Hallo", "Hi")}</h3>
              <p className="mt-1.5 mx-0 mb-0 text-secondary-text text-lg leading-body">{t("Was möchtest du wissen?", "What would you like to know?")}</p>
              <p className="mt-3 mx-0 mb-0 text-muted-foreground text-md leading-prose max-phone:hidden">
                {t(
                  "Frag nach Inhalten deiner Seiten und Datenbanken – oder wie etwas in K-Note geht. Antworten nennen ihre Quellen.",
                  "Ask about the content of your pages and databases – or how something works in K-Note. Answers name their sources.",
                )}
              </p>
              {!!suggestions.length && (
                <ul className="display-grid gap-2 mt-6 mx-0 mb-0 p-0 list-none max-phone:mt-5" aria-label={t("Vorschläge", "Suggestions")}>
                  {suggestions.map((s) => (
                    <li key={`${s.kind}:${"pageId" in s ? s.pageId : ""}`}>
                      <button type="button" className="group justify-start gap-3 w-full min-h-11 py-2 pr-3 pl-2 border border-border rounded-control [background:var(--bg)] text-foreground text-md-plus leading-[1.35] text-left [transition:border-color_var(--motion-fast,0.15s)_ease,background-color_var(--motion-fast,0.15s)_ease] hover:enabled:border-blue-edge-30 hover:enabled:bg-blue-tint-4 hover:disabled:bg-hover" disabled={busy} onClick={() => sendSuggestion(s)}>
                        <span className="inline-flex flex-none items-center justify-center size-7 rounded-[0.5rem] bg-surface text-muted-foreground [transition:color_var(--motion-fast,0.15s)_ease] group-enabled:group-hover:text-primary" aria-hidden="true">
                          {s.kind === "summarize" ? <ListBullets size={15} /> : s.kind === "due" ? <CalendarCheck size={15} /> : s.kind === "recent" ? <FileText size={15} /> : <Lifebuoy size={15} />}
                        </span>
                        <span className="line-clamp-2 [line-clamp:2] min-w-0 wrap-anywhere">{suggestionText(s)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {messages.map((m, i) =>
            m.role === "user" ? (
              <div key={i} className="ai-ask-question self-end max-w-[85%] py-2 px-3.5 rounded-[1.125rem_1.125rem_0.375rem_1.125rem] bg-blue-tint-9 text-foreground text-base leading-[1.5] whitespace-pre-wrap wrap-anywhere dark:bg-blue-tint-16 [.ai-ask-answer+&]:mt-2">
                {m.content}
              </div>
            ) : (
              <div key={i} className={cn("ai-ask-answer max-w-full text-base leading-[1.6] wrap-anywhere", m.streaming && "streaming", m.error && "failed")}>
                {m.streaming && !m.content ? (
                  <p className={THINKING}>
                    {m.planning
                      ? m.reading?.length
                        ? t(`Liest ${readingText(m.reading, t)} …`, `Reading ${readingText(m.reading, t)} …`)
                        : t("Prüft die Anweisung …", "Looking at the instruction …")
                      : t("Sucht im Arbeitsbereich …", "Searching the workspace …")}
                  </p>
                ) : m.plan ? (
                  <>
                    <p className="mt-0 mx-0 mb-2">{m.content}</p>
                    <Suspense fallback={<div className={PROPOSAL_LOADING} aria-hidden />}>
                      <AiPlanCard
                        workspaceId={workspaceId}
                        plan={m.plan}
                        onChange={(plan) => setMessages((list) => list.map((x) => x.plan?.steps === plan.steps ? { ...x, plan } : x))}
                        onOpen={openPage}
                      />
                    </Suspense>
                  </>
                ) : m.error ? (
                  <div className="flex flex-wrap items-start gap-x-2.5 gap-y-2 p-3 border border-signal-edge-30 rounded-[0.75rem] bg-signal-tint-6 text-md-plus leading-[1.5] ai-ask-error" role="alert">
                    <Warning size={16} aria-hidden="true" className="flex-none mt-0.5 text-signal" />
                    <p className="flex-[1_1_10rem] min-w-0 m-0">{m.content}</p>
                    {i === messages.length - 1 && !busy && (
                      <button type="button" className="button compact ml-auto" onClick={retry}>
                        <ArrowClockwise size={14} aria-hidden="true" /> {t("Erneut versuchen", "Try again")}
                      </button>
                    )}
                  </div>
                ) : (
                  <AnswerText text={m.content} sources={m.sources || []} onOpen={openSource} streaming={!!m.streaming} />
                )}
                {!!m.sources?.length && !m.error && (
                  <SourceList text={m.content} sources={m.sources} workspaceId={workspaceId} onOpen={openSource} />
                )}
                {!m.streaming && !m.error && m.page?.truncated && (
                  <p className="muted mt-1.5 mx-0 mb-0 text-sm">
                    {t(`„${m.page.title}“ war zu lang für die KI – nur der Anfang ging mit.`, `“${m.page.title}” was too long for the AI – only its beginning went along.`)}
                  </p>
                )}
                {!m.streaming && !m.error && !!m.content && !m.plan && (
                  <div className="flex gap-0.5 mt-2 mr-0 mb-0 -ml-1.5">
                    <button
                      type="button"
                      className={TOOL_BUTTON}
                      aria-label={copy?.message === m && copy.ok ? t("Kopiert", "Copied") : t("Kopieren", "Copy")}
                      title={copy?.message === m && copy.ok ? t("Kopiert", "Copied") : t("Kopieren", "Copy")}
                      onClick={async () => setCopy({ message: m, ok: await copyToClipboard(m.content) })}
                    >
                      {copy?.message === m && copy.ok ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                    </button>
                    {copy?.message === m && !copy.ok && <span role="alert">{t("Kopieren nicht möglich.", "Copying failed.")}</span>}
                    {m.page && currentPage?.id === m.page.id && currentPage.editable && (
                      <button
                        type="button"
                        className={TOOL_BUTTON}
                        disabled={!!m.suggest?.busy}
                        aria-label={m.suggest?.busy ? t("Schlägt vor …", "Suggesting …") : t("Als Änderungsvorschlag einfügen", "Suggest as changes")}
                        title={t("Die Antwort als Änderungsvorschläge in die Seite einfügen – nichts wird überschrieben.", "Put the answer into the page as suggested changes – nothing is overwritten.")}
                        onClick={() => suggest(i)}
                      >
                        <PencilLine size={15} aria-hidden="true" />
                      </button>
                    )}
                    {aiUsable(ai, "actions") && (
                      <button
                        type="button"
                        className={TOOL_BUTTON}
                        aria-label={t("Aktionen vorschlagen", "Propose actions")}
                        title={t("Aktionen vorschlagen – Aufgaben, Termine oder Seiten aus der Antwort", "Propose actions – tasks, events or pages from the answer")}
                        onClick={() =>
                          setActions({
                            instruction: messages[i - 1]?.content || t("Was lässt sich aus dieser Antwort erstellen?", "What can be created from this answer?"),
                            context: m.content,
                            pageId: currentPage?.id || null,
                            sources: (m.sources || []).filter((s) => s.pageId && (!s.workspaceId || s.workspaceId === workspaceId)).map((s) => ({ pageId: s.pageId, rowId: s.rowId || null })),
                          })
                        }
                      >
                        <ListChecks size={15} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                )}
                {m.suggest?.busy && (
                  <p className="ai-ask-suggest-result flex items-start gap-1.5 mt-2 mx-0 mb-0 text-sm-plus text-muted-foreground" role="status">
                    <PencilLine size={13} aria-hidden="true" className="flex-none mt-0.5 text-accent-strong" /> {t("Schlägt Änderungen vor …", "Suggesting changes …")}
                  </p>
                )}
                {m.suggest?.text && !m.suggest.busy && (
                  <p className={cn("ai-ask-suggest-result flex items-start gap-1.5 mt-2 mx-0 mb-0 text-sm-plus text-muted-foreground", m.suggest.error && "error")} role="status">
                    {m.suggest.error ? <X size={13} aria-hidden="true" className="flex-none mt-0.5 text-signal" /> : <Check size={13} aria-hidden="true" className="flex-none mt-0.5 text-accent-strong" />} {m.suggest.text}
                  </p>
                )}
              </div>
            ),
          )}
        </div>
        <form
          className="flex-none pt-2"
          onSubmit={(e) => {
            e.preventDefault();
            return send();
          }}
        >
          <div className="ai-ask-box relative flex flex-col gap-2 pt-3 pr-2 pb-2 pl-3.5 border border-border rounded-[1rem] bg-background shadow-ask-box cursor-text [transition:border-color_var(--motion-fast,0.15s)_ease,box-shadow_var(--motion-fast,0.15s)_ease] focus-within:border-blue-edge-50 focus-within:shadow-ask-box-focus dark:bg-surface" onClick={(e) => e.target === e.currentTarget && field.current?.focus()}>
            {pageOffered && currentPage && (
              <button
                type="button"
                className={cn(
                  "group inline-flex self-start items-center gap-1.25 max-w-full h-6 -ml-1 py-0 px-2 border rounded-control text-sm font-medium cursor-pointer",
                  withPage
                    ? "border-solid border-blue-clear-20 bg-ask-chip-on text-accent-strong hover:enabled:bg-blue-tint-13"
                    : "border-dashed border-border bg-transparent text-muted-foreground hover:bg-hover hover:enabled:text-foreground",
                )}
                aria-pressed={withPage}
                aria-label={t("Diese Seite", "This page")}
                disabled={busy}
                title={
                  withPage
                    ? t(`„${currentPage.title}“ geht vollständig mit an die KI. Klicken, um die Seite nicht mitzuschicken.`, `“${currentPage.title}” goes to the AI in full. Click to leave the page out.`)
                    : t(`„${currentPage.title}“ mitschicken`, `Include “${currentPage.title}”`)
                }
                onClick={() => setWithPage((on) => !on)}
              >
                {withPage ? <FileText size={13} weight="fill" aria-hidden="true" className="flex-none" /> : <Plus size={12} weight="bold" aria-hidden="true" className="flex-none" />}
                <span className="no-select flex-none">{t("Diese Seite", "This page")}</span>
                {withPage && <span className="no-select min-w-0 truncate text-secondary-text font-normal before:content-['·'] before:mr-1.25 before:text-muted-foreground">{currentPage.title}</span>}
                {withPage && <X size={11} weight="bold" aria-hidden="true" className="no-select flex-none ml-px opacity-60 group-hover:opacity-100" />}
              </button>
            )}
            <textarea
              ref={field}
              className="block w-full h-(--ask-field-height,auto) min-h-6 max-h-[min(12.5rem,30dvh)] m-0 py-0 pr-1.5 pl-0 border-0 border-none border-current rounded-none bg-transparent bg-position-[0_0] text-foreground text-base leading-[1.5] resize-none overflow-y-auto focus:shadow-off placeholder:text-muted-foreground max-phone:text-[1rem]"
              rows={1}
              maxLength={2000}
              aria-label={t("Deine Frage", "Your question")}
              placeholder={!onlyAnswer && aiUsable(ai, "actions") ? t("Frag etwas oder sag, was zu tun ist …", "Ask something or say what to do …") : t("Frag etwas …", "Ask something …")}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  return send();
                }
              }}
            />
            <div className="flex items-center gap-0.5 min-w-0 -ml-1.5">
              <span className="relative inline-flex flex-initial items-center min-w-0" title={t("Wo soll gesucht werden?", "Where to look?")}>
                <MagnifyingGlass size={13} aria-hidden="true" className="absolute left-2.25 z-1 text-muted-foreground pointer-events-none" />
                <Select
                  className={cn(PILL, "max-w-full pl-6.5 focus-within:[outline:none] focus-within:shadow-[0_0_0_0.125rem_var(--blue)] [&_.fp-select-caret]:flex-none [&_.fp-select-caret]:text-muted-foreground")}
                  aria-label={t("Wo soll gesucht werden?", "Where to look?")}
                  value={across ? "all" : scope}
                  onChange={(e) => {
                    const value = e.target.value;
                    setAcross(value === "all");
                    if (value !== "all") setScope(value);
                  }}
                  disabled={busy}
                >
                  <option value="workspace">{t("Ganzer Arbeitsbereich", "Whole workspace")}</option>
                  {currentPage && <option value={`page:${currentPage.id}`}>{t(`„${currentPage.title}“ und Unterseiten`, `“${currentPage.title}” and sub-pages`)}</option>}
                  {spaces.map((s) => (
                    <option key={s.id} value={`space:${s.id}`}>
                      {t(`Bereich: ${s.name}`, `Space: ${s.name}`)}
                    </option>
                  ))}
                  <option value="all">{t("Alle meine Arbeitsbereiche", "All my workspaces")}</option>
                  <option value="help">{t("Nur K-Note-Hilfe", "Only the K-Note help")}</option>
                </Select>
              </span>
              {aiUsable(ai, "actions") && (
                <button
                  type="button"
                  className={cn(
                    "inline-flex flex-none items-center gap-1 h-7 py-0 px-2 border-0 border-none rounded-control text-sm-plus font-medium whitespace-nowrap cursor-pointer",
                    PILL_FOCUS,
                    onlyAnswer ? "bg-blue-tint-10 text-accent-strong hover:enabled:bg-hover" : "bg-transparent text-secondary-text hover:bg-hover",
                  )}
                  aria-pressed={onlyAnswer}
                  aria-label={t("Nur antworten", "Only answer")}
                  disabled={busy}
                  title={
                    onlyAnswer
                      ? t("Nur antworten: Die KI beantwortet alles als Frage und schlägt keine Änderungen vor.", "Only answer: the AI answers everything as a question and proposes no changes.")
                      : t("Anweisungen wie „Erstelle …“ bekommen einen Plan zum Bestätigen. Klicken, um nur zu antworten.", "Instructions like “Create …” get a plan to confirm. Click to only answer.")
                  }
                  onClick={() => setOnlyAnswer((on) => !on)}
                >
                  <ChatText size={13} aria-hidden="true" />
                  <span className="ask-narrow:hidden">{t("Nur antworten", "Only answer")}</span>
                </button>
              )}
              {provider && (
                <Disclosure
                  className="flex-none"
                  buttonClassName={cn(PILL, PILL_FOCUS, "[&>svg]:flex-none [&>svg]:text-muted-foreground")}
                  openButtonClassName="[background:var(--hover)] text-foreground"
                  label={
                    <>
                      {provider.local && <span className="size-1.5 rounded-[50%] bg-primary" aria-hidden="true" />}
                      <span>{modelDisplayName(provider.model) || t(AI_PROVIDER_NAMES[provider.kind], AI_PROVIDER_NAMES_EN[provider.kind])}</span>
                      <CaretDown size={11} aria-hidden="true" />
                    </>
                  }
                  buttonLabel={
                    provider.choice
                      ? t(`Modell: ${modelDisplayName(provider.model) || provider.kind} – ändern`, `Model: ${modelDisplayName(provider.model) || provider.kind} – change`)
                      : t(`Modell: ${modelDisplayName(provider.model) || provider.kind}`, `Model: ${modelDisplayName(provider.model) || provider.kind}`)
                  }
                >
                  {provider.choice && <AiModelRadios current={provider.model} choice={provider.choice} />}
                  <dl className="display-grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 mt-0 mx-0 mb-2">
                    <dt className={FACT_TERM}>{t("Anbieter", "Provider")}</dt>
                    <dd className={FACT}>{t(AI_PROVIDER_NAMES[provider.kind], AI_PROVIDER_NAMES_EN[provider.kind])}</dd>
                    {!!provider.model && (
                      <>
                        <dt className={FACT_TERM}>{t("Modell", "Model")}</dt>
                        <dd className={FACT}>
                          <code className="[font-family:var(--font-mono,ui-monospace,monospace)] text-sm">{provider.model}</code>
                        </dd>
                      </>
                    )}
                    {!!provider.host && (
                      <>
                        <dt className={FACT_TERM}>{t("Adresse", "Address")}</dt>
                        <dd className={FACT}>{provider.host}</dd>
                      </>
                    )}
                  </dl>
                  <p className="pt-2 border-t border-t-border">
                    {provider.local ? t("Texte bleiben auf diesem Server.", "Text stays on this server.") : t("Texte gehen an diesen Anbieter.", "Text goes to this provider.")}{" "}
                    {provider.source === "user" ? t("Dein eigener Anbieter (Einstellungen → KI).", "Your own provider (Settings → AI).") : t("Von der Administration eingerichtet.", "Set up by the administration.")}
                  </p>
                </Disclosure>
              )}
              {busy ? (
                <button type="button" className={cn(SEND, "[background:var(--text)] text-background")} aria-label={t("Stopp", "Stop")} title={t("Stopp", "Stop")} onClick={() => controller.current?.abort()}>
                  <Stop size={14} weight="fill" aria-hidden="true" />
                </button>
              ) : (
                <button className={SEND} aria-label={t("Fragen", "Ask")} title={t("Fragen (Enter) – neue Zeile mit Umschalt+Enter", "Ask (Enter) – new line with Shift+Enter")} disabled={!question.trim()}>
                  <ArrowUp size={16} weight="bold" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </form>
        <Disclosure
          className="ai-ask-note relative flex flex-none justify-center mt-2 max-phone:in-[.ask-keyboard]:hidden"
          buttonClassName="gap-1.25 max-w-full py-0.5 px-1.5 rounded-control bg-position-[0_0] text-muted-foreground text-xs-plus hover:bg-transparent hover:text-secondary-text"
          label={
            <>
              <Info size={13} aria-hidden="true" className="flex-none" />
              <span className="min-w-0 truncate">{t("Liest nur, was du lesen darfst · bleibt in diesem Tab", "Reads only what you may read · stays in this tab")}</span>
            </>
          }
          buttonLabel={t("Datenschutz: Liest nur, was du lesen darfst · bleibt in diesem Tab", "Privacy: Reads only what you may read · stays in this tab")}
        >
          <p>
            {t(
              "Die KI liest nur, was du lesen darfst und für die KI freigegeben ist. Das Gespräch bleibt nur in diesem Browser-Tab und wird nicht auf dem Server gespeichert.",
              "The AI only reads what you may read and what is open to the AI. The conversation stays in this browser tab only and is not stored on the server.",
            )}
          </p>
        </Disclosure>
        <AiActionsPanel
          workspaceId={workspaceId}
          request={actions}
          onClose={() => setActions(null)}
          onOpen={(pageId, rowId) => {
            setActions(null);
            openPage(pageId, rowId);
          }}
        />
      </aside>
      {shown && sheet && minimised && (
        <button
          type="button"
          className="ask-panel-pill hidden max-phone:position-fixed max-phone:left-[calc(0.875rem+var(--safe-left))] max-phone:bottom-[calc(var(--tab-bar-space,0rem)+3.75rem)] max-phone:z-40 max-phone:inline-flex max-phone:items-center max-phone:gap-2 max-phone:min-h-11 max-phone:py-0 max-phone:px-4 max-phone:border max-phone:border-border max-phone:rounded-control max-phone:bg-background max-phone:text-foreground max-phone:shadow-raised max-phone:text-base max-phone:font-semibold max-phone:animate-ask-pill-in motion-reduce:animate-none"
          onClick={() => setMinimised(false)} aria-label={busy ? t("„KI fragen“ öffnen – die Antwort läuft", "Open “Ask AI” – the answer is coming in") : t("„KI fragen“ öffnen", "Open “Ask AI”")}>
          <Sparkle size={16} aria-hidden="true" className={cn("max-phone:text-accent-strong", busy && "max-phone:animate-ask-pill-pulse motion-reduce:animate-none")} />
          <span>{busy ? t("KI antwortet …", "AI is answering …") : last?.role === "assistant" && !last.error ? t("Antwort da", "Answer ready") : t("KI fragen", "Ask AI")}</span>
        </button>
      )}
    </>
  );
}

// A small button that shows more above it (the model's details, the full
// privacy note): a disclosure – aria-expanded and aria-controls – that closes
// with Escape (without closing the panel), a click elsewhere or a second click.
function Disclosure({
  className,
  buttonClassName,
  openButtonClassName,
  label,
  buttonLabel,
  children,
}: {
  className: string;
  buttonClassName: string;
  // The button while what it shows is open.
  openButtonClassName?: string;
  label: ReactNode;
  buttonLabel: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const wrap = useRef<HTMLDivElement | null>(null);
  useDocumentListener("pointerdown", (e) => {
    if (open && (!(e.target instanceof Node) || !wrap.current?.contains(e.target))) setOpen(false);
  });
  return (
    <div
      ref={wrap}
      className={className}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        wrap.current?.querySelector("button")?.focus();
      }}
    >
      <button type="button" className={cn(buttonClassName, open && openButtonClassName)} aria-expanded={open} aria-controls={id} aria-label={buttonLabel} onClick={() => setOpen((v) => !v)}>
        {label}
      </button>
      <div
        id={id}
        className="ask-disclosure-body absolute z-30 bottom-[calc(100%+0.5rem)] left-0 right-0 py-3 px-3.5 border border-border rounded-[0.75rem] bg-background shadow-raised text-secondary-text text-sm-plus leading-[1.5] text-left animate-ask-menu-in dark:bg-surface [&[hidden]]:hidden [&_p]:m-0"
        hidden={!open}
      >
        {children}
      </div>
    </div>
  );
}

// The sources under an answer: the ones the answer cites as chips, the
// others behind a toggle so a long list doesn't push the answer out of the
// panel (#180, modules/ai/client.ts splitSources). Expanded, all of them in
// their [n] order. A citation in the text opens its source directly either way.
function SourceList({ text, sources, workspaceId, onOpen }: { text: string; sources: AskSource[]; workspaceId: string; onOpen: (source: AskSource) => void }) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const { shown, hidden } = splitSources(text, sources);
  const list = expanded ? sources : shown;
  return (
    <div>
      <ol id={listId} className="ai-ask-sources display-grid gap-1.5 mt-3 mx-0 mb-0 p-0 list-none" aria-label={t("Quellen", "Sources")}>
        {list.map((s, n) => (
          // Revealed chips stagger from the toggle on; the others as before.
          <li key={s.n} className="min-w-0 animate-ai-pop-in motion-reduce:animate-none" style={{ animationDelay: `${(hidden.includes(s) ? hidden.indexOf(s) : n) * 40}ms` }}>
            <button
              type="button"
              className={cn(
                "ai-source-chip group justify-start gap-2 w-full min-h-10 py-1.5 pr-2.5 pl-2 border border-border rounded-control [background:var(--bg)] text-md leading-[1.3] text-left hover:bg-surface",
                s.kind === "help" && "help",
              )}
              onClick={() => onOpen(s)} title={s.pageTitle ? t(`Eintrag in ${s.pageTitle}`, `Record in ${s.pageTitle}`) : s.kind === "help" ? t("In der K-Note-Hilfe öffnen", "Open in the K-Note help") : undefined}>
              <span className="ai-cite-number inline-flex items-center justify-center min-w-4.5 h-4.5 rounded-control bg-blue-light text-accent-strong text-xs font-semibold">{s.n}</span>
              <span className="inline-flex flex-none text-muted-foreground" aria-hidden="true">
                {s.kind === "help" ? <Lifebuoy size={14} /> : <PageIcon name={s.kind === "row" ? "file" : s.kind === "database" ? "table" : "file"} size={14} />}
              </span>
              <span className="flex flex-1 flex-col gap-px min-w-0">
                <span className="truncate text-foreground font-medium">{s.title}</span>
                {(s.pageTitle || (s.workspaceName && s.workspaceId !== workspaceId) || s.kind === "help" || s.kind === "page") && (
                  <span className="flex gap-1.5 min-w-0 overflow-hidden whitespace-nowrap">
                    {s.pageTitle && <small className={SOURCE_SMALL}>{s.pageTitle}</small>}
                    {s.workspaceName && s.workspaceId !== workspaceId && <small className={cn(SOURCE_SMALL, "flex-none")}>{s.workspaceName}</small>}
                    {s.kind === "help" && <small className={cn(SOURCE_SMALL, "flex-none")}>{t("K-Note-Hilfe", "K-Note help")}</small>}
                    {s.kind === "page" && <small className={cn(SOURCE_SMALL, "flex-none")}>{t("Diese Seite", "This page")}</small>}
                  </span>
                )}
              </span>
              <ArrowSquareOut size={13} className="flex-none text-muted-foreground opacity-60 group-hover:opacity-100" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>
      {hidden.length > 0 && (
        <button
          type="button"
          className="ai-ask-sources-toggle inline-flex items-center gap-1.5 mt-1.5 py-0.75 px-2.25 rounded-control text-muted-foreground text-sm-plus hover-any:bg-hover hover-any:text-foreground focus-visible:bg-hover focus-visible:text-foreground"
          aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded((v) => !v)}>
          {expanded
            ? t("Weniger Quellen", "Fewer sources")
            : hidden.length === 1
              ? t("1 weitere Quelle", "1 more source")
              : t(`${hidden.length} weitere Quellen`, `${hidden.length} more sources`)}
          <CaretDown size={12} aria-hidden="true" className="[transition:transform_var(--motion-base)_var(--ease-out)] [[aria-expanded=true]>&]:[transform:rotate(180deg)] motion-reduce:[transition:none]" />
        </button>
      )}
    </div>
  );
}

// The answer as Markdown, with [n] as clickable chips (only for sources
// that exist).
function AnswerText({ text, sources, onOpen, streaming }: { text: string; sources: AskSource[]; onOpen: (source: AskSource) => void; streaming: boolean }) {
  const t = useT();
  const withCitations = (part: string, key: string) =>
    citationParts(part, sources).map((piece, j) => {
      if ("text" in piece) return <Fragment key={`${key}:${j}`}>{piece.text}</Fragment>;
      const source = sources.find((s) => s.n === piece.cite)!;
      return (
        <button
          key={`${key}:${j}`}
          type="button"
          className="ai-cite inline-flex min-w-4.5 h-4.5 py-0 px-1.25 mx-px my-0 rounded-control [background:var(--blue-light)] text-accent-strong text-xs font-semibold align-[0.125rem] leading-none hover-any:bg-primary hover-any:text-primary-foreground focus-visible:bg-primary focus-visible:text-primary-foreground"
          title={source.title} aria-label={t(`Quelle ${piece.cite}: ${source.title}`, `Source ${piece.cite}: ${source.title}`)} onClick={() => onOpen(source)}>
          {piece.cite}
        </button>
      );
    });
  return (
    <div className="ai-ask-text">
      <AiMarkdown text={text} renderText={withCitations} after={streaming ? <span className="inline-block w-1.75 h-[1.05em] ml-0.5 align-[-0.125rem] rounded-[0.0625rem] bg-primary animate-ai-caret motion-reduce:animate-none" aria-hidden /> : null} />
    </div>
  );
}

// What the AI reads while planning, for the progress line.
function readingText(items: PlanReadItem[], t: (de: string, en: string) => string) {
  const names = items.map((item) => readItemText(item, t));
  return names.slice(0, 3).join(", ") + (names.length > 3 ? " …" : "");
}
