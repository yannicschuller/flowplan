"use client";
// The feature assistant (#838, epic #835): "Was brauchst du?" – the
// questions of modules/feature-modules/feature-assistant/questions.ts as large answer tiles
// (those about chat, calls and guests skipped for "Allein"),
// one question at a time with progress dots, then the proposal as the
// feature cards (modules/feature-modules/ui/feature-cards.tsx) with a reason per card
// ("Weil du „Lernen“ gewählt hast: Lernkarten an"), the switches to adjust
// it, "6 von 20 Funktionen für dich" and "Übernehmen".
//
//   person    the person's own account only: blocks are hidden
//             (profile.modules), never switched off for anyone else; blocks
//             the instance or the workspace switched off show greyed with
//             the reason and keep their value (modules/feature-modules/feature-assistant/
//             apply.ts personChange). Hiding something with content asks
//             first ("Du hast 3 Stapel – …").
//   instance  an administrator: the two admin questions as well, then
//             "Nur für neue Konten ausblenden" (modulesDefault) or "Für alle
//             abschalten" (modulesOff), and the protective settings the
//             admin answers propose as a checklist – only ticked lines
//             change (admin.settings, audited as every change there).
// With AI for the person (instance AI, the AI feature "assistant", "KI" not
// hidden) a free text "KI-Vorschlag aus deiner Beschreibung" – said plainly:
// the AI proposes, it is not the person's own words (#1374) – asks the AI
// (POST /api/ai/features, modules/ai/feature-suggest.ts); its proposal fills
// the same cards, its reasons marked "Vorschlag der KI". Nothing is ever
// applied without "Übernehmen".
//
// A setup link (#839, modules/feature-modules/feature-assistant/setup-link.ts,
// modules/admin/ui/setup-link-dialog.tsx) opens the administrator's assistant at
// the proposal, pre-filled from the link (`preset`): the cards, "Wie
// übernehmen?" and the protective settings as unticked checklist lines,
// under a banner "Vorschlag aus einem Link – prüfe ihn …". The proposal of
// the administrator's assistant goes out the same way: "Als Link kopieren"
// and "Als Einstellungsdatei herunterladen" (modules/admin-console/settings-file.ts format).
//
// Where it shows: the introduction (modules/onboarding/ui/onboarding.tsx, steps
// "features" and "instanceFeatures", whose footer drives it through
// useFeatureAssistant), Settings → Funktionen and Administration → Instanz
// ("Assistent öffnen", FeatureAssistantDialog). No inline styles (strict
// CSP): app/feature-assistant.css.
import { useCallback, useId, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { z } from "zod";
import type { setOwnSettingsLevel } from "@/modules/settings-kit/settings-level-client";
import { errorMessage } from "@/modules/platform/error-message";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import {
  ArrowCounterClockwise,
  ArrowSquareOut,
  ChatCircleSlash,
  ChatsCircle,
  PhoneCall,
  PhoneSlash,
  UserCirclePlus,
  VideoCamera,
  DownloadSimple,
  LinkSimple,
  Briefcase,
  CalendarBlank,
  CheckCircle,
  CheckSquare,
  Circle,
  Coffee,
  EnvelopeSimple,
  FilePdf,
  FlowArrow,
  Globe,
  GraduationCap,
  Hand,
  Kanban,
  Keyboard,
  Lightning,
  PenNib,
  Prohibit,
  Sparkle,
  Timer,
  TreeStructure,
  User,
  Users,
  UsersThree,
  type Icon,
} from "@phosphor-icons/react";
import { FEATURE_BLOCKS, featureBlock, requirementsOf, type BlockId } from "@/modules/feature-modules/feature-blocks";
import { cardState, resolveLevels, type ResolvedLevels } from "@/modules/feature-modules/feature-levels";
import { FEATURE_MODULES, hiddenModulesOf, type FeatureModule } from "@/modules/instance/feature-modules";
import {
  QUESTIONS,
  TOTAL_BLOCKS,
  askedQuestions,
  confirmedSettings,
  exportedConfig,
  instanceChange,
  instanceNewlyOff,
  linkStart,
  mergeAiBlocks,
  onCount,
  personChange,
  proposalOff,
  proposeFeatures,
  protectiveChecklist,
  reasonText,
  type AiBlock,
  type AssistantMode,
  type InstanceTarget,
  type Proposal,
  type ProposedSetting,
  type ProtectiveItem,
  type Question,
  type QuestionId,
} from "@/modules/feature-modules/feature-assistant";
import { saveFeatureModules, setFeatureModulesOff, setFeatureModulesStandard, useFeatureModules } from "@/modules/feature-modules/feature-modules-client";
import { suggestFeaturesAi } from "./feature-suggest-client";
import { serverMessage } from "@/modules/i18n/server-message";
import type { SetupConfig, SetupNote } from "@/modules/feature-modules/feature-assistant/setup-link";
import { copyToClipboard } from "@/modules/ui/ui/clipboard-fallback";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { aiLocale } from "@/modules/i18n/i18n";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { FeatureCards, blockLabel, contentPhrase, contentWarning, useFeatureCounts, type CardNote } from "./feature-cards";
import { Modal } from "@/modules/ui/ui/ui";

type Mutate = Parameters<typeof setOwnSettingsLevel>[0];
type Answers = Partial<Record<QuestionId, string[]>>;
type T = (de: string, en: string) => string;
type InstanceState = { modulesOff: FeatureModule[]; modulesDefault: FeatureModule[]; allowSignup: boolean; publicMinAgeDays: number; publicDailyLimit: number };

const ANSWER_ICONS = new Map(Object.entries({
  "purpose.personal": User,
  "purpose.work": Briefcase,
  "purpose.study": GraduationCap,
  "purpose.club": UsersThree,
  "team.alone": User,
  "team.small": Users,
  "team.team": UsersThree,
  "talk.flowplan": ChatsCircle,
  "talk.other": ArrowSquareOut,
  "talk.none": ChatCircleSlash,
  "video.often": VideoCamera,
  "video.sometimes": PhoneCall,
  "video.never": PhoneSlash,
  "guests.yes": UserCirclePlus,
  "guests.no": Prohibit,
  "writing.typing": Keyboard,
  "writing.pen": PenNib,
  "writing.diagrams": TreeStructure,
  "writing.pdfs": FilePdf,
  "planning.little": Coffee,
  "planning.tasks": CheckSquare,
  "planning.projects": Kanban,
  "planning.dates": CalendarBlank,
  "planning.hours": Timer,
  "mail.yes": EnvelopeSimple,
  "mail.no": Prohibit,
  "automation.none": Hand,
  "automation.some": FlowArrow,
  "automation.lots": Lightning,
  "ai.yes": Sparkle,
  "ai.no": Prohibit,
  "signup.invited": EnvelopeSimple,
  "signup.open": Globe,
  "users.few": User,
  "users.some": Users,
  "users.many": UsersThree,
} satisfies Record<string, Icon>));

type InstanceSettings = {
  modulesOff?: unknown;
  modulesDefault?: unknown;
  allowSignup?: unknown;
  publicMinAgeDays?: unknown;
  publicDailyLimit?: unknown;
};
function instanceStateOf(settings: InstanceSettings | null | undefined): InstanceState | null {
  if (!settings) return null;
  return {
    modulesOff: hiddenModulesOf(settings.modulesOff),
    modulesDefault: hiddenModulesOf(settings.modulesDefault),
    allowSignup: settings.allowSignup === true,
    publicMinAgeDays: Number(settings.publicMinAgeDays) || 0,
    publicDailyLimit: Number(settings.publicDailyLimit) || 0,
  };
}

type Proposed = { off: FeatureModule[]; notes: Partial<Record<BlockId, CardNote[]>>; settings: ProposedSetting[]; ai: boolean; link?: boolean };

// A setup link's proposal (#839) as the cards' start (modules/feature-modules/feature-assistant/
// apply.ts linkStart): a card says why – the reason from the link's answers
// where they agree with the link, else "Im Link ausgeschaltet" / "Im Link
// eingeschaltet".
function linkProposal(t: T, config: SetupConfig): Proposed & { target: InstanceTarget } {
  const start = linkStart(config);
  const notes: Partial<Record<BlockId, CardNote[]>> = {};
  for (const m of FEATURE_MODULES) {
    const reason = start.reasons[m];
    notes[m] = Array.isArray(reason)
      ? reason.map((r) => ({ text: reasonText(t, m, r) }))
      : [{ text: reason.on ? t("Im Link eingeschaltet", "On in the link") : t("Im Link ausgeschaltet", "Off in the link") }];
  }
  return { off: start.off, notes, settings: start.settings, ai: false, link: true, target: start.target };
}

// The reasons of a proposal as the cards' notes (not for the fixed blocks:
// their card says "Immer an").
function notesOf(t: T, proposal: Proposal): Partial<Record<BlockId, CardNote[]>> {
  return Object.fromEntries(
    FEATURE_BLOCKS.map((b) => [b.id, proposal.reasons[b.id].filter((r) => r.kind !== "fixed").map((r) => ({ text: reasonText(t, b.id, r) }))]),
  );
}

export type FeatureAssistantOptions = {
  mode: AssistantMode;
  mutate: Mutate;
  // The free text with AI: offered when the instance's AI, its feature
  // "assistant" and the block "KI" are on for this person.
  ai: boolean;
  workspaceId?: string;
  // Loads what it needs (the counts, the instance's settings) only while
  // shown.
  active: boolean;
  onApplied?: () => void;
  // A setup link's proposal (#839): starts at the proposal, pre-filled.
  preset?: { config: SetupConfig; notes: SetupNote[] };
};

export function useFeatureAssistant({ mode, mutate, ai, workspaceId, active, onApplied, preset }: FeatureAssistantOptions) {
  const t = useT();
  const locale = useLocale();
  const [answers, setAnswers] = useState<Answers>(() => preset?.config.answers ?? {});
  // The questions asked with the answers so far: those about chat, calls
  // and guests are skipped for "Allein" (and their answers don't count).
  const forMode: readonly Question[] = QUESTIONS.filter((q) => mode === "instance" || q.audience === "everyone");
  const questions = useMemo(() => askedQuestions(forMode, answers), [forMode, answers]);
  // 0 … questions.length - 1: a question; questions.length: the proposal.
  // A setup link starts at its proposal; nothing is applied before
  // "Übernehmen" either way.
  const [start] = useState(() => (preset ? linkProposal(t, preset.config) : null));
  const [index, setIndex] = useState(start ? questions.length : 0);
  const [off, setOff] = useState<FeatureModule[]>(start?.off ?? []);
  const [proposed, setProposed] = useState<Proposed | null>(start);
  const [aiText, setAiText] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const [target, setTarget] = useState<InstanceTarget>(start?.target ?? "default");
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const [instance, setInstance] = useState<InstanceState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [applied, setApplied] = useState(false);
  const modules = useFeatureModules();
  const counts = useFeatureCounts(mutate, active ? { scope: mode === "instance" ? "instance" : "me" } : null);
  type AiSession = { active?: AbortController };
  const requests = useRef<AiSession | null>(null);
  useSubscription(() => {
    const session: AiSession = {};
    requests.current = session;
    return () => {
      requests.current = null;
      session.active?.abort();
    };
  }, []);

  // The instance's current switches and limits (Administration's data).
  const loadInstance = useCallback(async (signal: AbortSignal) => {
    if (mode !== "instance" || !active || instance) return;
    const response = await fetch("/api/admin", { cache: "no-store", signal });
    const data: { settings?: InstanceSettings; error?: string } = await response.json();
    if (!response.ok) throw new Error(serverMessage(data.error) || String(response.status));
    return instanceStateOf(data.settings);
  }, [mode, active, instance]);
  useAbortableTask(loadInstance, {
    onSuccess: (settings) => { if (settings) setInstance(settings); },
    onError: (e) => setError(e.message),
  });

  const inProposal = index >= questions.length;
  const toggleAnswer = useCallback((q: Question, answer: string) => {
    setAnswers((current) => {
      const list = current[q.id] ?? [];
      const next = q.multiple ? (list.includes(answer) ? list.filter((a) => a !== answer) : [...list, answer]) : [answer];
      return { ...current, [q.id]: next };
    });
  }, []);

  // The proposal from the answers – and the AI's blocks over it.
  const showProposal = (aiBlocks?: AiBlock[], given: Answers = answers) => {
    const proposal = proposeFeatures(given);
    const base = proposalOff(proposal);
    const notes = notesOf(t, proposal);
    let nextOff = base;
    if (aiBlocks?.length) {
      nextOff = mergeAiBlocks(base, aiBlocks);
      const named = new Set(aiBlocks.map((b) => b.id));
      for (const b of aiBlocks) notes[b.id] = [{ text: b.reason || (b.on ? t("Einschalten", "Switch on") : t("Ausblenden", "Hide")), ai: true }];
      // Blocks that came on because an AI choice needs them.
      for (const m of base)
        if (!nextOff.includes(m) && !named.has(m)) {
          const by = aiBlocks.find((b) => b.on && requirementsOf(b.id).includes(m));
          if (by) notes[m] = [{ text: reasonText(t, m, { kind: "needed", by: by.id }), ai: true }];
        }
    }
    setProposed({ off: nextOff, notes, settings: proposal.settings, ai: !!aiBlocks?.length });
    setOff(nextOff);
    setConfirmed([]);
    setApplied(false);
    setError("");
    setIndex(askedQuestions(forMode, given).length);
  };
  // Answers known already (the goal of the introduction, the admin step's
  // answers): taken where none was given; `toProposal` opens the proposal.
  const seed = (given: Answers, toProposal = false) => {
    const next = { ...given, ...Object.fromEntries(Object.entries(answers).filter(([, v]) => v?.length)) } satisfies Answers;
    setAnswers(next);
    if (toProposal) showProposal(undefined, next);
  };

  const askAi = async () => {
    const text = aiText.trim();
    const session = requests.current;
    if (text.length < 3 || aiBusy || !session) return;
    session.active?.abort();
    const controller = new AbortController();
    session.active = controller;
    setAiBusy(true);
    setAiError("");
    try {
      const { blocks } = await suggestFeaturesAi({ text, locale: aiLocale(locale), audience: mode, workspaceId }, controller.signal);
      if (!controller.signal.aborted) showProposal(blocks);
    } catch (e) {
      if (!controller.signal.aborted) setAiError(errorMessage(e) || t("Die KI-Anfrage ist fehlgeschlagen. Versuche es noch einmal.", "The AI request failed. Try again."));
    }
    if (requests.current === session && session.active === controller) setAiBusy(false);
  };

  // The levels as the cards show them.
  type LevelView = { level: "person" | "instance"; resolved: ResolvedLevels; count: number };
  const levelView = (): LevelView => {
    if (mode === "person") {
      const levels = { instanceOff: modules.off, workspaceOff: modules.workspaceOff, hidden: off };
      return { level: "person", resolved: resolveLevels(levels), count: onCount(levels) };
    }
    if (target === "off") return { level: "instance", resolved: resolveLevels({ instanceOff: off }), count: onCount({ instanceOff: off }) };
    const levels = { instanceOff: instance?.modulesOff ?? [], hidden: off };
    return { level: "person", resolved: resolveLevels(levels), count: onCount(levels) };
  };
  const checklist: ProtectiveItem[] = mode === "instance" && proposed && instance ? protectiveChecklist(proposed.settings, instance) : [];

  const apply = async (): Promise<boolean> => {
    if (busy) return false;
    setError("");
    const lines: string[] = [];
    const warn = (level: "person" | "instance", ids: FeatureModule[]) => {
      for (const m of ids) {
        const n = counts?.[m] ?? 0;
        const have = n > 0 ? contentPhrase(t, featureBlock(m), n) : null;
        if (have) lines.push(contentWarning(t, level, have, blockLabel(t, m)));
      }
    };
    if (mode === "person") {
      const change = personChange({ chosenOff: off, hidden: modules.hidden, instanceOff: modules.off, workspaceOff: modules.workspaceOff });
      warn("person", change.newlyHidden);
      if (lines.length && !(await confirmDanger(lines.join(" "), t("Ausblenden", "Hide")))) return false;
      setBusy(true);
      const work = async () => {
        try {
          await saveFeatureModules(mutate, change.hidden);
        } catch (e) {
          setError(errorMessage(e) ?? "");
          return false;
        }
        return true;
      };
      if (!(await work().finally(() => {
        setBusy(false);
      }))) return false;
    } else {
      if (!instance) return false;
      const input = { chosenOff: off, target, modulesOff: instance.modulesOff, modulesDefault: instance.modulesDefault };
      const change = instanceChange(input);
      if (target === "off") {
        const newly = instanceNewlyOff(input);
        if (newly.length) {
          lines.push(
            t(
              `${newly.length} Funktionen für die ganze Instanz ausschalten? Niemand kann sie dann nutzen oder Neues erstellen, auch nicht über API und MCP. Vorhandenes bleibt erhalten und lässt sich lesen, exportieren und löschen.`,
              `Switch ${newly.length} features off for the whole instance? Nobody can use them or create anything new then, also not through the API and MCP. What exists is kept and can be read, exported and deleted.`,
            ),
          );
          warn("instance", newly);
        }
      }
      if (lines.length && !(await confirmDanger(lines.join(" "), t("Ausschalten", "Switch off")))) return false;
      const settings = { ...change, ...confirmedSettings(checklist, confirmed) };
      setBusy(true);
      const work = async () => {
        try {
          const saved = await mutate({ action: "admin.settings", settings });
          if ("modulesOff" in change) setFeatureModulesOff(change.modulesOff);
          else setFeatureModulesStandard(change.modulesDefault);
          setInstance(instanceStateOf(z.util.isObject(saved) && "modulesOff" in saved ? saved : { ...instance, ...settings }));
        } catch (e) {
          setError(errorMessage(e) ?? "");
          return false;
        }
        return true;
      };
      if (!(await work().finally(() => {
        setBusy(false);
      }))) return false;
    }
    setApplied(true);
    onApplied?.();
    return true;
  };

  // The proposal as a setup link or settings file (#839): the blocks as the
  // cards show them, the protective settings the instance would have – the
  // ticked lines and those already in effect here (no line) – and the
  // answers.
  const exportConfig = (): SetupConfig => exportedConfig({ off, target, settings: proposed?.settings ?? [], checklist, confirmed, answers });

  const back = index > 0 ? () => setIndex((i) => i - 1) : null;
  const primary: { label: string; run: () => void | Promise<boolean>; disabled: boolean } = inProposal
    ? { label: t("Übernehmen", "Apply"), run: apply, disabled: busy || (mode === "instance" && !instance) }
    : index === questions.length - 1
      ? { label: t("Vorschlag ansehen", "Show proposal"), run: () => showProposal(), disabled: aiBusy }
      : { label: t("Nächste Frage", "Next question"), run: () => setIndex((i) => i + 1), disabled: aiBusy };
  return {
    mode,
    questions,
    index,
    setIndex,
    inProposal,
    answers,
    toggleAnswer,
    seed,
    off,
    setOff,
    proposed,
    counts,
    ai,
    aiText,
    setAiText,
    aiBusy,
    aiError,
    askAi,
    target,
    setTarget,
    checklist,
    exportConfig,
    confirmed,
    setConfirmed,
    instance,
    levelView,
    busy,
    error,
    applied,
    apply,
    back,
    primary,
  };
}
export type FeatureAssistantState = ReturnType<typeof useFeatureAssistant>;

// ---- The view

function Progress({ a }: { a: FeatureAssistantState }) {
  const t = useT();
  const total = a.questions.length;
  return (
    <div className="assistant-progress flex items-center gap-fixed-12">
      <ol className="assistant-dots flex gap-fixed-6 m-[0] p-[0] [list-style:none]" aria-label={t("Fortschritt", "Progress")}>
        {a.questions.map((q, i) => (
          <li key={q.id} aria-current={i === a.index ? "step" : undefined} data-done={(a.answers[q.id]?.length ?? 0) > 0 || undefined}>
            <span className="sr-only">
              {t(`Frage ${i + 1} von ${total}`, `Question ${i + 1} of ${total}`)}
              {(a.answers[q.id]?.length ?? 0) > 0 ? t(" (beantwortet)", " (answered)") : ""}
            </span>
          </li>
        ))}
        <li aria-current={a.inProposal ? "step" : undefined} className="assistant-dot-proposal">
          <span className="sr-only">{t("Vorschlag", "Proposal")}</span>
        </li>
      </ol>
      <span className="assistant-count text-secondary-text [font-size:var(--text-sm-plus)]" aria-hidden>
        {a.inProposal ? t("Vorschlag", "Proposal") : t(`Frage ${a.index + 1} von ${total}`, `Question ${a.index + 1} of ${total}`)}
      </span>
    </div>
  );
}

function QuestionTiles({ a, q, heading }: { a: FeatureAssistantState; q: Question; heading: Ref<HTMLHeadingElement> }) {
  const t = useT();
  const name = useId();
  const hint = useId();
  const chosen = a.answers[q.id] ?? [];
  return (
    <fieldset className="assistant-question" aria-describedby={hint}>
      <legend>
        <h3 tabIndex={-1} ref={heading}>
          {t(q.label.de, q.label.en)}
        </h3>
      </legend>
      <p id={hint} className="assistant-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
        {q.multiple ? t("Mehrere Antworten möglich – oder keine.", "Choose several – or none.") : t("Eine Antwort – oder keine.", "One answer – or none.")}
      </p>
      <div className="assistant-tiles display-grid gap-fixed-10" data-count={q.answers.length}>
        {q.answers.map((answer) => {
          const on = chosen.includes(answer.id);
          const Glyph = ANSWER_ICONS.get(`${q.id}.${answer.id}`) ?? Circle;
          return (
            <label key={answer.id} className="assistant-tile relative gap-fixed-10" data-checked={on || undefined}>
              <input type={q.multiple ? "checkbox" : "radio"} name={name} value={answer.id} checked={on} onChange={() => a.toggleAnswer(q, answer.id)} />
              <Glyph size={26} weight={on ? "fill" : "duotone"} aria-hidden />
              <span>{t(answer.label.de, answer.label.en)}</span>
              <span className="assistant-tile-check flex" aria-hidden>
                {on ? <CheckCircle size={20} weight="fill" /> : <Circle size={20} />}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function AiFreeText({ a }: { a: FeatureAssistantState }) {
  const t = useT();
  const field = useId();
  const note = useId();
  const title = useId();
  return (
    <aside className="assistant-ai p-fixed-14 [background:var(--surface)]" aria-labelledby={title}>
      <h3 id={title}>
        <Sparkle size={16} weight="duotone" aria-hidden /> {t("KI-Vorschlag aus deiner Beschreibung", "AI suggestion from your description")}
      </h3>
      <label htmlFor={field}>
        {a.mode === "instance" ? t("Beschreib kurz, wofür eure Instanz da ist", "Describe briefly what your instance is for") : t("Beschreib kurz, wofür du K-Note nutzt", "Describe briefly what you use K-Note for")}
      </label>
      <textarea
        id={field}
        rows={4}
        maxLength={1000}
        value={a.aiText}
        aria-describedby={note}
        placeholder={a.mode === "instance" ? t("z. B. Verein mit 40 Mitgliedern, Termine und Protokolle", "e.g. a club with 40 members, dates and minutes") : t("z. B. Studium: Vorlesungen mitschreiben und für Prüfungen lernen", "e.g. university: taking lecture notes and studying for exams")}
        onChange={(e) => a.setAiText(e.target.value)}
      />
      <p id={note} className="assistant-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
        {t("Die KI schlägt nur vor – du entscheidest mit den Schaltern. Deine Antworten auf die Fragen zählen mit.", "The AI only proposes – you decide with the switches. Your answers to the questions count as well.")}
      </p>
      <button type="button" className="button" disabled={a.aiBusy || a.aiText.trim().length < 3} onClick={a.askAi}>
        <Sparkle size={15} aria-hidden /> {a.aiBusy ? t("KI überlegt …", "AI is thinking …") : t("Mit KI vorschlagen", "Suggest with AI")}
      </button>
      {a.aiError && (
        <p role="alert" className="error">
          {a.aiError}
        </p>
      )}
    </aside>
  );
}

function TargetChoice({ a }: { a: FeatureAssistantState }) {
  const t = useT();
  const name = useId();
  const options: [InstanceTarget, string, string][] = [
    [
      "default",
      t("Nur für neue Konten ausblenden", "Hide for new accounts only"),
      t("Neue Konten sehen nur die gewählten Funktionen; jede Person kann sie unter Einstellungen → Funktionen wieder einblenden.", "New accounts see only the chosen features; everyone can show them again under Settings → Features."),
    ],
    [
      "off",
      t("Für alle abschalten", "Switch off for everyone"),
      t("Ausgeschaltetes ist für alle aus, auch über API und MCP. Vorhandenes bleibt erhalten und lässt sich lesen und exportieren.", "What is switched off is off for everyone, also through the API and MCP. What exists is kept and can be read and exported."),
    ],
  ];
  return (
    <fieldset className="assistant-target">
      <legend>{t("Wie übernehmen?", "How to apply?")}</legend>
      <div className="assistant-tiles display-grid gap-fixed-10" data-count={2}>
        {options.map(([value, label, text]) => (
          <label key={value} className="assistant-tile relative gap-fixed-10 wide" data-checked={a.target === value || undefined}>
            <input type="radio" name={name} value={value} checked={a.target === value} onChange={() => a.setTarget(value)} />
            <span>
              <strong>{label}</strong>
              <small>{text}</small>
            </span>
            <span className="assistant-tile-check flex" aria-hidden>
              {a.target === value ? <CheckCircle size={20} weight="fill" /> : <Circle size={20} />}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function protectiveText(t: T, item: ProtectiveItem) {
  const days = (n: number) => (n === 1 ? t("1 Tag", "1 day") : t(`${n} Tage`, `${n} days`));
  switch (item.key) {
    case "allowSignup":
      return item.value
        ? { label: t("Registrierung für alle öffnen", "Open sign-up to everyone"), before: t("bisher: nur mit Einladung", "until now: by invitation only") }
        : { label: t("Registrierung schließen – nur mit Einladung", "Close sign-up – by invitation only"), before: t("bisher: offen für alle", "until now: open to everyone") };
    case "publicMinAgeDays":
      return {
        label: t(`Veröffentlichen erst ${days(Number(item.value))} nach der Registrierung`, `Publishing only ${days(Number(item.value))} after signing up`),
        before: Number(item.current) ? t(`bisher: ${days(Number(item.current))}`, `until now: ${days(Number(item.current))}`) : t("bisher: sofort", "until now: right away"),
      };
    case "publicDailyLimit":
      return {
        label: t(`Höchstens ${item.value} öffentliche Links pro Tag und Konto`, `At most ${item.value} public links per day and account`),
        before: Number(item.current) ? t(`bisher: ${item.current}`, `until now: ${item.current}`) : t("bisher: ohne Grenze", "until now: no limit"),
      };
  }
}

function Checklist({ a }: { a: FeatureAssistantState }) {
  const t = useT();
  const title = useId();
  if (!a.checklist.length) return null;
  return (
    <fieldset className="assistant-checklist [background:var(--surface)]" aria-describedby={title}>
      <legend>{t("Schutz-Einstellungen", "Protective settings")}</legend>
      <p id={title} className="assistant-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
        {a.proposed?.link
          ? t("Der Link schlägt diese Einstellungen vor. Nur was du anhakst, wird geändert.", "The link proposes these settings. Only what you tick is changed.")
          : t("Deine Antworten schlagen diese Einstellungen vor. Nur was du anhakst, wird geändert.", "Your answers propose these settings. Only what you tick is changed.")}
      </p>
      <ul>
        {a.checklist.map((item) => {
          const text = protectiveText(t, item);
          const on = a.confirmed.includes(item.key);
          return (
            <li key={item.key}>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={on}
                  onChange={(e) => a.setConfirmed((list) => (e.target.checked ? [...list, item.key] : list.filter((k) => k !== item.key)))}
                />
                <span>
                  {text.label}
                  <small>{text.before}</small>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

function ProposalView({ a }: { a: FeatureAssistantState }) {
  const t = useT();
  const view = a.levelView();
  const proposed = a.proposed;
  // A card's note: the proposal's reason – "Von dir umgestellt" once its
  // switch differs; none on a card a level above locked.
  const notes: Partial<Record<BlockId, CardNote[]>> = {};
  if (proposed) {
    const proposedView =
      view.level === "instance"
        ? resolveLevels({ instanceOff: proposed.off })
        : resolveLevels({ instanceOff: view.resolved.instance, workspaceOff: view.resolved.workspace, hidden: proposed.off });
    for (const b of FEATURE_BLOCKS) {
      if (b.fixed) continue;
      const now = cardState(view.level, view.resolved, b.id);
      if (now.lockedBy) continue;
      const before = cardState(view.level, proposedView, b.id);
      notes[b.id] = now.on !== before.on ? [{ text: t("Von dir umgestellt", "Changed by you") }] : (proposed.notes[b.id] ?? []);
    }
  }
  const summary =
    a.mode === "person"
      ? t(`${view.count} von ${TOTAL_BLOCKS} Funktionen für dich`, `${view.count} of ${TOTAL_BLOCKS} features for you`)
      : a.target === "off"
        ? t(`${view.count} von ${TOTAL_BLOCKS} Funktionen auf dieser Instanz`, `${view.count} of ${TOTAL_BLOCKS} features on this instance`)
        : t(`${view.count} von ${TOTAL_BLOCKS} Funktionen für neue Konten`, `${view.count} of ${TOTAL_BLOCKS} features for new accounts`);
  return (
    <div className="assistant-proposal display-grid gap-fixed-14">
      <div className="assistant-summary-row flex flex-wrap items-center gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-14)]">
        <p className="assistant-summary m-[0] [font-size:var(--text-lg)]" role="status" aria-live="polite" aria-atomic="true">
          <strong>{summary}</strong>
        </p>
        {proposed?.ai && (
          <span className="feature-card-ai inline-flex items-center gap-fixed-4 mr-fixed-6 p-[theme(--spacing-fixed-1)_theme(--spacing-fixed-7)] rounded-control [background:color-mix(in_srgb,_var(--blue)_14%,_transparent)] text-primary [font-size:var(--text-sm)] [font-weight:600] whitespace-nowrap">
            <Sparkle size={13} aria-hidden /> {t("Mit Vorschlag der KI", "With the AI’s suggestion")}
          </span>
        )}
        <button type="button" className="text-button" onClick={() => a.setIndex(0)}>
          <ArrowCounterClockwise size={14} aria-hidden /> {t("Antworten ändern", "Change answers")}
        </button>
      </div>
      {a.mode === "instance" && <TargetChoice a={a} />}
      <FeatureCards level={view.level} off={a.off} resolved={view.resolved} onChange={a.setOff} notes={notes} disabled={a.busy || (a.mode === "instance" && !a.instance)} />
      {a.mode === "instance" && <Checklist a={a} />}
      {a.mode === "instance" && <ProposalExport a={a} />}
    </div>
  );
}

// "Als Link kopieren" / "Als Einstellungsdatei herunterladen" (#839): the
// administrator's proposal for another instance, a colleague or version
// control. The link is shown as well (selected when copying did not work);
// the codec loads on demand (it brings zod).
const codec = () => import("@/modules/feature-modules/feature-assistant/setup-link");
function ProposalExport({ a }: { a: FeatureAssistantState }) {
  const t = useT();
  const field = useId();
  const input = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState("");
  const [status, setStatus] = useState("");
  // Loaded once the proposal shows, so copying stays within the click.
  useAbortableTask(codec, { onError: () => {} });
  const copy = async () => {
    const { encodeSetupConfig, setupHash } = await codec();
    const next = `${location.origin}/${setupHash(encodeSetupConfig(a.exportConfig()))}`;
    setLink(next);
    const copied = await copyToClipboard(next);
    setStatus(
      copied
        ? t("Link kopiert – wer ihn als Admin öffnet, sieht diesen Vorschlag zum Prüfen.", "Link copied – an administrator who opens it sees this proposal to check.")
        : t("Kopieren ging nicht – der Link ist markiert, kopiere ihn selbst.", "Copying did not work – the link is selected, copy it yourself."),
    );
    if (!copied) requestAnimationFrame(() => input.current?.select());
  };
  const download = async () => {
    const { setupSettingsFile } = await codec();
    const json = JSON.stringify(setupSettingsFile(a.exportConfig()), null, 2);
    const url = URL.createObjectURL(new Blob([json + "\n"], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `flowplan-settings-features-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(
      t(
        "Einstellungsdatei gespeichert – importiere sie unter Administration → Instanz → Einstellungen exportieren / importieren.",
        "Settings file saved – import it under Administration → Instance → Export / import settings.",
      ),
    );
  };
  return (
    <div className="assistant-export display-grid gap-fixed-6 pt-fixed-12 [border-top:theme(--spacing-fixed-1)_solid_var(--border)]">
      <div className="assistant-export-buttons flex flex-wrap gap-fixed-8">
        <button type="button" className="button compact" onClick={copy}>
          <LinkSimple size={15} aria-hidden /> {t("Als Link kopieren", "Copy as link")}
        </button>
        <button type="button" className="button compact" onClick={download}>
          <DownloadSimple size={15} aria-hidden /> {t("Als Einstellungsdatei herunterladen", "Download as settings file")}
        </button>
      </div>
      <p className="assistant-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
        {t(
          "Zum Weitergeben: Link und Datei enthalten nur diesen Vorschlag, keine Geheimnisse. Geändert wird damit erst etwas, wenn eine Admin-Person ihn prüft und übernimmt.",
          "To pass on: the link and the file hold only this proposal, no secrets. Nothing changes until an administrator checks and applies it.",
        )}
      </p>
      {link && (
        <>
          <label className="sr-only" htmlFor={field}>
            {t("Einrichtungslink", "Setup link")}
          </label>
          <input id={field} ref={input} className="assistant-export-link w-full [font-family:var(--font-mono)]" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
        </>
      )}
      <p className="assistant-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45] assistant-export-status" role="status" aria-live="polite">
        {status}
      </p>
    </div>
  );
}

// The banner over a setup link's proposal (#839): where it came from and
// what was left out.
export function setupNoteText(t: T, note: SetupNote): string {
  switch (note.kind) {
    case "unknownBlock":
      return t(`Unbekannte Funktion „${note.id}“ – ausgelassen`, `Unknown feature “${note.id}” – left out`);
    case "fixedBlock":
      return t(`${blockLabel(t, note.id)} ist immer an – ausgelassen`, `${blockLabel(t, note.id)} is always on – left out`);
    case "unknownSetting":
      return t(`Unbekannte Einstellung „${note.key}“ – ausgelassen`, `Unknown setting “${note.key}” – left out`);
    case "unknownQuestion":
      return t(`Unbekannte Frage „${note.id}“ – ausgelassen`, `Unknown question “${note.id}” – left out`);
    case "unknownAnswer":
      return t(`Unbekannte Antwort „${note.id}“ – ausgelassen`, `Unknown answer “${note.id}” – left out`);
  }
}
export function setupSourceText(t: T, source: SetupConfig["source"]): string | null {
  switch (source) {
    case "website":
      return t("Quelle: flowplan.org-Konfigurator", "Source: flowplan.org configurator");
    case "mcp":
      return t("Quelle: ein KI-Assistent über MCP", "Source: an AI assistant through MCP");
    case "app":
      return t("Quelle: der Funktionsassistent einer K-Note-Instanz", "Source: the feature assistant of a K-Note instance");
    default:
      return null;
  }
}
export function SetupLinkBanner({ config, notes }: { config: SetupConfig; notes: SetupNote[] }) {
  const t = useT();
  const source = setupSourceText(t, config.source);
  return (
    <div className="setup-link-banner display-grid grid-cols-[auto_minmax(0,_1fr)] gap-fixed-10 m-[0_0_theme(--spacing-fixed-14)] p-[theme(--spacing-fixed-12)_theme(--spacing-fixed-14)] [background:color-mix(in_srgb,_var(--warn)_10%,_var(--bg))] [line-height:1.45]" role="note">
      <LinkSimple size={18} aria-hidden />
      <div>
        <p>
          <strong>{t("Vorschlag aus einem Link – prüfe ihn, bevor du ihn übernimmst.", "Proposal from a link – check it before you apply it.")}</strong>
        </p>
        {source && <p>{source}</p>}
        <p>{t("Geändert wird erst mit „Übernehmen“, Schutz-Einstellungen nur, wenn du sie anhakst.", "Nothing changes until “Apply”, protective settings only when you tick them.")}</p>
        {notes.length > 0 && (
          <ul className="setup-link-notes m-[theme(--spacing-fixed-6)_0_0] pl-fixed-18 text-secondary-text [font-size:var(--text-sm-plus)]">
            {notes.slice(0, 8).map((note, i) => (
              <li key={i}>{setupNoteText(t, note)}</li>
            ))}
            {notes.length > 8 && <li>{t(`… und ${notes.length - 8} weitere`, `… and ${notes.length - 8} more`)}</li>}
          </ul>
        )}
      </div>
    </div>
  );
}

export function FeatureAssistantView({ a }: { a: FeatureAssistantState }) {
  const q = a.questions[a.index];
  // Whether a question was shown before: then the next one takes the focus.
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef(q?.id);
  useLayoutSync(() => {
    if (previous.current !== q?.id) heading.current?.focus({ preventScroll: false });
    previous.current = q?.id;
  }, [q?.id]);
  return (
    <div className="feature-assistant" data-phase={a.inProposal ? "proposal" : "questions"}>
      <Progress a={a} />
      {a.inProposal ? (
        <ProposalView a={a} />
      ) : (
        <div className="assistant-layout display-grid gap-fixed-16" data-ai={a.ai || undefined}>
          <QuestionTiles key={q.id} a={a} q={q} heading={heading} />
          {a.ai && <AiFreeText a={a} />}
        </div>
      )}
      {a.error && (
        <p role="alert" className="error">
          {a.error}
        </p>
      )}
    </div>
  );
}

// The buttons below the assistant (sticky on phones): `leading` the way
// out ("Abbrechen", "Schritt überspringen"); `onBackOut` for "Zurück" on
// the first question (the introduction's previous step).
export function FeatureAssistantActions({ a, leading, onBackOut, className = "" }: { a: FeatureAssistantState; leading?: ReactNode; onBackOut?: () => void; className?: string }) {
  const t = useT();
  const back = a.back ?? onBackOut;
  return (
    <div className={`modal-actions assistant-actions ${className}`}>
      {leading}
      {back && (
        <button type="button" className="button" disabled={a.busy} onClick={back}>
          {t("Zurück", "Back")}
        </button>
      )}
      <button type="button" className="button primary" disabled={a.primary.disabled} onClick={a.primary.run}>
        {a.primary.label}
      </button>
    </div>
  );
}

// "Assistent öffnen" in Settings → Funktionen (person) and Administration →
// Instanz (instance).
export function FeatureAssistantDialog({ mode, mutate, ai, workspaceId, onClose, onApplied, preset }: Omit<FeatureAssistantOptions, "active"> & { onClose: () => void }) {
  const t = useT();
  const a = useFeatureAssistant({
    mode,
    mutate,
    ai,
    workspaceId,
    active: true,
    preset,
    onApplied: () => {
      onApplied?.();
      onClose();
    },
  });
  return (
    <Modal sheet
      open
      wide
      className="feature-assistant-dialog"
      title={mode === "instance" ? t("Was braucht deine Instanz?", "What does your instance need?") : t("Was brauchst du?", "What do you need?")}
      onClose={onClose}
    >
      {preset ? (
        <SetupLinkBanner config={preset.config} notes={preset.notes} />
      ) : (
      <p className="assistant-intro m-[0_0_theme(--spacing-fixed-14)] text-secondary-text [line-height:1.5]">
        {mode === "instance"
          ? t(
              "Ein paar Fragen, dann ein Vorschlag, welche Funktionen diese Instanz anbietet – mit dem Grund für jede. Du passt ihn mit den Schaltern an; geändert wird erst mit „Übernehmen“.",
              "A few questions, then a proposal of which features this instance offers – with the reason for each. Adjust it with the switches; nothing changes until “Apply”.",
            )
          : t(
              "Ein paar Fragen, dann ein Vorschlag, welche Funktionen du siehst – mit dem Grund für jede. Ausgeblendetes bleibt erhalten und ist einen Klick entfernt; geändert wird erst mit „Übernehmen“.",
              "A few questions, then a proposal of which features you see – with the reason for each. Hidden things are kept and one click away; nothing changes until “Apply”.",
            )}
      </p>
      )}
      <FeatureAssistantView a={a} />
      <FeatureAssistantActions
        a={a}
        className="sticky"
        leading={
          <button type="button" className="text-button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
        }
      />
    </Modal>
  );
}
