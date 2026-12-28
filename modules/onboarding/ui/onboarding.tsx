"use client";
// The introduction after creating an account, about four screens: language
// and appearance with the theme (and "Ohne KI", #1374); where the person comes from, with
// the export guide and the import; one question about what they use Flowplan
// for; done. An administrator's first introduction has one more, what the
// instance really needs decided (modules/onboarding/ui/onboarding-admin.tsx). Shown
// once (users.onboarded_at); Settings → Appearance & language and the
// command palette open it again. Finishing or skipping starts the checklist
// "Erste Schritte" (modules/onboarding/getting-started.ts).
// A new account starts calm (CALM_START_HIDDEN, modules/instance/feature-modules.ts):
// the everyday building blocks only. The purpose adds the blocks that go
// with it (GOAL_MODULES) when going on and never takes any away; skipping
// keeps the calm start. Everything else stays in Settings → Features, with
// the assistant ("Was brauchst du?", #838); the instance's assistant is in
// Administration → Instance.
// "Ohne KI" switches AI off for this person – their AI settings
// (ai.settings, "user-off") and the block "KI" hidden (profile.modules).
// Nothing of the instance or the workspace changes.
// "Einführung überspringen" ends the whole introduction: after the first
// screen it asks first.
// Loaded only when shown (modules/app-shell/ui/workspace-app.tsx).
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import { useInFlowplanApp } from "@/modules/ui/native-app";
import { useRef, useState } from "react";
import { z } from "zod";
import { errorMessage } from "@/modules/platform/error-message";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import {
  BookOpen,
  Briefcase,
  CheckCircle,
  CheckSquare,
  Circle,
  CircleHalf,
  Compass,
  FileText,
  Flask,
  GraduationCap,
  HardDrives,
  Kanban,
  Moon,
  Notebook,
  PresentationChart,
  Prohibit,
  Sparkle,
  Sun,
  Table,
  Translate,
  User,
  UsersThree,
  type Icon,
} from "@phosphor-icons/react";
import { LANGUAGES, LOCALES, docsLanguage, isLocale, type Locale } from "@/modules/i18n/i18n";
import type { ThemeChoice } from "@/modules/appearance/theme";
import { type OnboardingGoal, type OnboardingSource } from "@/modules/settings-kit/getting-started-items";
import { GOAL_MODULES, STARTERS, starterCommand, startersFor, type StarterId } from "@/modules/onboarding/onboarding-goals";
import { migrationSource } from "@/modules/import-export/migration-sources";
import { clearLocale, setLocale, useLocale, useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { ImportPanel, SourcePicker, TermsTable } from "./onboarding-import";
import { AdminSetup } from "./onboarding-admin";
import { PurposeChoice } from "./onboarding-purpose";
import { readOfferAnswer, saveOfferAnswer } from "@/modules/offline/offline-offer";
import { importLimitOf, type ImportOutcome } from "@/modules/import-export/ui/import-client";
import { suggestedLevel, type SettingsLevel } from "@/modules/settings-kit/settings-level";
import { setOwnSettingsLevel } from "@/modules/settings-kit/settings-level-client";
import type { AiStatus } from "@/modules/shared/features";
import { switchBlock } from "@/modules/feature-modules/feature-block-graph";
import { blockLabel } from "@/modules/feature-modules/feature-block-texts";
import type { FeatureModule } from "@/modules/instance/feature-modules";
import { featureModules, saveFeatureModules, useFeatureModules } from "@/modules/feature-modules/feature-modules-client";
import { resolveLevels } from "@/modules/feature-modules/feature-levels";
import { confirmAsk } from "@/modules/ui/ui/confirm-dialog";
import { BUILTIN_THEMES, BUILTIN_THEME_IDS, DEFAULT_THEME_ID, FLOWPLAN_THEME, themeFileSchema, type ThemeEntry } from "@/modules/appearance/ui-theme";
import type { BootTheme } from "@/modules/shared/boot-theme";
import { ThemeSwatch, useThemeName } from "@/modules/appearance/ui/theme-swatch";

export type OnboardingBoot = {
  user: { id: string; name: string; isAdmin?: boolean; demo?: boolean };
  workspace: { id: string; name: string; role: string; guest?: number | boolean };
  spaces: { id: string; name: string; deleted_at?: string | null }[];
  pages?: { id: string; title: string }[];
  language?: Locale | null;
  sampleSpace?: { spaceId: string; name: string; pages: number; trashed: boolean } | null;
  settingsLevel?: { level: string; own: boolean };
  // The largest import (#855): a larger file is refused before uploading.
  myLimits?: import("@/modules/admin/limits-summary").MyLimits | null;
  ai?: AiStatus | null;
  uiTheme?: BootTheme;
};

const STEPS = ["welcome", "setup", "source", "start", "done"] as const;
export type OnboardingStep = (typeof STEPS)[number];

export function Onboarding<RefreshResult>({
  boot,
  theme,
  chooseTheme,
  mutate,
  refresh,
  onOpenPage,
  onOpenHash,
  onClose,
  initialStep,
  firstRun = false,
}: {
  boot: OnboardingBoot;
  theme: ThemeChoice;
  chooseTheme: (choice: ThemeChoice) => void;
  mutate: Parameters<typeof setOwnSettingsLevel>[0];
  // Loads the workspace again (after an import, which is no command).
  refresh: () => Promise<RefreshResult>;
  onOpenPage: (pageId: string) => void;
  // An address in the app (#settings/instance/mail …), after the introduction closed.
  onOpenHash: (hash: string) => void;
  onClose: () => void;
  initialStep?: OnboardingStep;
  // A new account's first introduction (the bootstrap's `onboarding`): only
  // then an administrator passes "Instanz einrichten" on the way.
  firstRun?: boolean;
}) {
  const t = useT();
  const keyHints = useKeyboardHints();
  // Inside the apps "automatic" follows the device, not a browser.
  const inApp = useInFlowplanApp();
  const locale = useLocale();
  const canCreate = boot.workspace.role !== "viewer" && !boot.workspace.guest;
  const space = boot.spaces.find((s) => !s.deleted_at);
  const [goal, setGoal] = useState<OnboardingGoal | null>(null);
  const [starters, setStarters] = useState<StarterId[]>([]);
  const [source, setSource] = useState<OnboardingSource | null>(null);
  const [imported, setImported] = useState<(ImportOutcome & { source: OnboardingSource }) | null>(null);
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<{ id: string; title: string }[]>([]);
  // French and Chinese: the docs have a translated "first steps" page and
  // show the other pages in English with a note (#367).
  const docs = (slug: string) => `https://docs.flowplan.org/${docsLanguage(locale)}/${slug}`;
  const tool = source && source !== "fresh" ? migrationSource(source) : null;
  // "Instanz einrichten" from the command palette is that one screen.
  const setupOnly = initialStep === "setup" && !!boot.user.isAdmin;
  const steps: OnboardingStep[] = setupOnly
    ? ["setup"]
    : STEPS.filter((s) => (s !== "setup" || (firstRun && !!boot.user.isAdmin && !boot.user.demo)) && (s !== "start" || !boot.workspace.guest));
  const [step, setStep] = useState(() => Math.max(0, initialStep ? steps.indexOf(initialStep) : 0));
  const current = steps[step];
  const ownModules = useFeatureModules();
  // "Mit KI-Vorschlägen" / "Ohne KI" (#1374): offered where the instance has
  // AI and neither it nor the workspace switched the block "KI" off. It
  // starts as the person has it now; `aiChosen` once they chose here.
  const aiLocked = resolveLevels({ instanceOff: ownModules.off, workspaceOff: ownModules.workspaceOff }).workspace.includes("ai");
  // (A person who switched AI off has `enabled` false, but "user-off" says
  // the instance has it.)
  const aiUserOff = Object.values(boot.ai?.features ?? {}).some((f) => f.reason === "user-off");
  const aiOffered = (!!boot.ai?.enabled || aiUserOff) && !boot.user.demo && !boot.workspace.guest && !aiLocked;
  const [aiChosen, setAiChosen] = useState<"with" | "without" | null>(null);
  const withoutAi = aiChosen ? aiChosen === "without" : aiUserOff || ownModules.hidden.includes("ai");
  // What the purpose adds: only blocks this person has hidden, and none an
  // administrator or the workspace's owners switched off.
  const locked = resolveLevels({ instanceOff: ownModules.off, workspaceOff: ownModules.workspaceOff }).workspace;
  // Switched on here before (going back and choosing something else takes
  // exactly these away again).
  const [added, setAdded] = useState<FeatureModule[]>([]);
  const addsFor = (g: OnboardingGoal) => GOAL_MODULES[g].filter((m) => (ownModules.hidden.includes(m) || added.includes(m)) && !locked.includes(m));
  const adds = goal ? addsFor(goal) : [];
  // Each step starts at its heading, not at the Close button: screen readers
  // hear what the step is about first.
  const heading = useRef<HTMLHeadingElement>(null);
  const focusedStep = useRef<number | null>(null);
  useLayoutSync(() => {
    if (focusedStep.current !== step) heading.current?.focus({ preventScroll: true });
    focusedStep.current = step;
  }, [step]);
  const sample = boot.sampleSpace && !boot.sampleSpace.trashed ? boot.sampleSpace : null;

  const starterInfo = {
    tasks: { icon: CheckSquare, title: t("Aufgaben", "Tasks"), text: t("Eine Datenbank mit Status, Fälligkeit und Board-Ansicht.", "A database with status, due date and a board view.") },
    notes: { icon: FileText, title: t("Notizen", "Notes"), text: t("Eine Datenbank für Notizen und Dokumente, jede ein ganzer Text.", "A database for notes and documents, each a full text.") },
    journal: { icon: Notebook, title: "Journal", text: t("Ein Tagebuch mit einer Seite pro Tag.", "A diary with one page per day.") },
    whiteboard: { icon: PresentationChart, title: "Whiteboard", text: t("Eine freie Fläche für Skizzen und Ideen.", "An open canvas for sketches and ideas.") },
    todo: { icon: CheckSquare, title: t("Aufgabenliste", "Task list"), text: t("Persönliche Aufgaben mit Priorität, Fälligkeit, Board und Kalender.", "Personal tasks with priority, due date, board and calendar.") },
    habits: { icon: Sparkle, title: t("Gewohnheiten-Tracker", "Habit tracker"), text: t("Ein Eintrag pro Tag, Gewohnheiten abhaken und den Anteil sehen.", "One record per day: tick off habits and see the share.") },
    reading: { icon: BookOpen, title: t("Leseliste", "Reading list"), text: t("Bücher und Artikel mit Status, Bewertung und Notizen – als Galerie.", "Books and articles with status, rating and notes – as a gallery.") },
    wiki: { icon: BookOpen, title: t("Team-Wiki", "Team wiki"), text: t("Startseite für Wissen, Abläufe und Ansprechpersonen eines Teams.", "Home page for a team's knowledge, processes and contacts.") },
    meetingLog: { icon: UsersThree, title: t("Besprechungsprotokolle", "Meeting log"), text: t("Alle Besprechungen als Datenbank – mit Kalender und Protokoll je Termin.", "All meetings as a database – with a calendar and minutes per date.") },
    decisions: { icon: Table, title: t("Entscheidungsprotokoll", "Decision log"), text: t("Wichtige Entscheidungen mit Begründung, Status und Datum nachvollziehbar sammeln.", "Collect important decisions with reasons, status and date so they stay traceable.") },
    project: { icon: Briefcase, title: t("Projektplanung", "Project plan"), text: t("Aufgaben mit Status, Zeitraum, Aufwand und Timeline für ein Projekt.", "Tasks with status, period, effort and a timeline for one project.") },
    sprint: { icon: Kanban, title: t("Sprint-Board", "Sprint board"), text: t("Kanban für zweiwöchige Sprints mit Story Points und Verantwortlichen.", "Kanban for two-week sprints with story points and assignees.") },
    roadmap: { icon: Compass, title: t("Produkt-Roadmap", "Product roadmap"), text: t("Themen nach Quartal und Status, mit Board und Timeline für die Planung.", "Topics by quarter and status, with a board and a timeline for planning.") },
    brief: { icon: FileText, title: t("Projektsteckbrief", "Project brief"), text: t("Ziel, Umfang, Beteiligte und Risiken eines Projekts auf einer Seite.", "Goal, scope, people and risks of a project on one page.") },
  } satisfies Record<StarterId, { icon: Icon; title: string; text: string }>;
  const goals = {
    personal: { icon: User, title: t("Persönlich", "Personal"), text: t("Notizen, Aufgaben und ein Journal für dich.", "Notes, tasks and a journal for yourself.") },
    team: { icon: UsersThree, title: t("Team & Wissen", "Team & knowledge"), text: t("Wissen sammeln und Besprechungen festhalten.", "Collect knowledge and keep minutes of meetings.") },
    projects: { icon: Kanban, title: t("Projekte & Tickets", "Projects & tickets"), text: t("Aufgaben mit Status, Terminen und Überblick.", "Tasks with a status, dates and an overview.") },
    study: { icon: GraduationCap, title: t("Studium & Schreiben", "Study & writing"), text: t("Mitschreiben, lesen und lernen.", "Take notes, read and study.") },
    other: { icon: Circle, title: t("Etwas anderes", "Something else"), text: t("Erst einmal mit dem Wichtigsten anfangen.", "Start with the essentials for now.") },
  } satisfies Record<OnboardingGoal, { icon: Icon; title: string; text: string }>;
  const levelFor = (g: OnboardingGoal | null): SettingsLevel | null =>
    g && g !== "other" && !boot.user.demo && !boot.settingsLevel?.own && suggestedLevel(g) !== boot.settingsLevel?.level ? suggestedLevel(g) : null;
  const levelNames = {
    beginner: t("Einsteiger", "Beginner"),
    normal: t("Normal", "Normal"),
    expert: t("Experte", "Expert"),
  } satisfies Record<SettingsLevel, string>;
  const suggested = levelFor(goal);

  // Ends the introduction and starts "Erste Schritte" with the answers
  // (not when only the instance's setup was opened from the command palette).
  const finish = async () => {
    // Offline use is in "Erste Schritte" and the settings; its card
    // (modules/offline/ui/offline-offer.tsx) waits a week instead of following the
    // introduction right away.
    if (firstRun && !readOfferAnswer()) saveOfferAnswer("later");
    try {
      if (!boot.user.demo && !setupOnly) await mutate({ action: "gettingStarted.start", goal, source, imported: !!imported });
    } catch {}
    try {
      await mutate({ action: "profile.onboarded" });
    } catch {}
    onClose();
  };
  // "Einführung überspringen": on the first screen nothing is set up yet;
  // later it asks first, so it is never taken for "Weiter" (#1374).
  const skipAll = async () => {
    if (step > 0 && !(await confirmAsk(
      t(
        "Einführung beenden? Was du bisher eingestellt hast, bleibt. Du kannst sie jederzeit unter Einstellungen → Darstellung & Sprache → Einführung ansehen wieder starten.",
        "End the introduction? What you set so far is kept. You can start it again any time under Settings → Appearance & language → Show introduction.",
      ),
      t("Einführung beenden", "End introduction"),
      { dismiss: t("Weitermachen", "Keep going") },
    )))
      return;
    await finish();
  };
  // "Mit KI-Vorschlägen" / "Ohne KI": the person's AI settings and the
  // block "KI" follow at once (as the language does).
  const chooseAi = async (choice: "with" | "without") => {
    setAiChosen(choice);
    setError("");
    const hidden = ownModules.hidden.filter((m) => m !== "ai");
    try {
      await mutate({ action: "ai.settings", enabled: choice === "with" });
      if (choice === "without" ? !ownModules.hidden.includes("ai") : ownModules.hidden.includes("ai"))
        await saveFeatureModules(mutate, choice === "without" ? [...hidden, "ai"] : hidden);
    } catch (e) {
      setError(errorMessage(e) ?? "");
      return;
    }
    try {
      await refresh();
    } catch {
      return;
    }
  };
  // The theme of the whole interface: the built-in ones, and one of the
  // workspace's or the person's own when it applies as this opens. It
  // applies at once. What the workspace uses anyway is chosen as "like the
  // workspace" (null), so a later default of its owners still arrives.
  const themeNameOf = useThemeName();
  const [ownTheme] = useState<ThemeEntry | null>(() => {
    const now = boot.uiTheme;
    if (!now?.theme || BUILTIN_THEME_IDS.includes(now.id)) return null;
    const { data: theme } = themeFileSchema.safeParse(now.theme);
    return theme ? { id: now.id, scope: now.source === "workspace" ? "workspace" : "user", theme } : null;
  });
  const [themePick, setThemePick] = useState<string | null>(null);
  const activeTheme = themePick ?? boot.uiTheme?.id ?? DEFAULT_THEME_ID;
  const pickTheme = async (id: string) => {
    setThemePick(id);
    setError("");
    try {
      await mutate({ action: "theme.choose", themeId: id === (boot.uiTheme?.workspaceDefault ?? DEFAULT_THEME_ID) ? null : id });
    } catch (e) {
      setThemePick(null);
      setError(errorMessage(e) ?? "");
    }
  };
  const leaveTo = async (hash: string) => {
    await finish();
    onOpenHash(hash);
  };
  // Settings of a step are saved when going on, so skipping keeps what was set.
  const next = async () => {
    setBusy(true);
    setError("");
    try {
      if (current === "start") {
        if (goal) {
          const hidden = [...new Set([...featureModules().hidden, ...added])];
          const next = adds.reduce((off, m) => switchBlock(off, m, true).off, hidden);
          if (next.length !== featureModules().hidden.length || next.some((m) => !featureModules().hidden.includes(m))) await saveFeatureModules(mutate, next);
          setAdded(hidden.filter((m) => !next.includes(m)));
        }
        if (space && canCreate) {
          const made: { id: string; title: string }[] = [];
          for (const kind of starters) {
            const info = starterInfo[kind];
            const result = await mutate(starterCommand(kind, space.id, info.title));
            if (z.util.isObject(result) && result.id) made.push({ id: String(result.id), title: info.title });
          }
          setCreated((list) => [...list, ...made]);
          setStarters([]);
        }
        // The goal suggests a settings level (#294) – only for someone who
        // has none of their own yet; "Sonstiges" keeps the instance default.
        const level = levelFor(goal);
        if (level) await setOwnSettingsLevel(mutate, level);
      }
      if (current === "done" || setupOnly) {
        await finish();
        return;
      }
      setStep((s) => Math.min(steps.length - 1, s + 1));
    } catch (e) {
      setError(errorMessage(e) ?? "");
    } finally {
      setBusy(false);
    }
  };
  const toggleSample = async () => {
    setBusy(true);
    setError("");
    try {
      await mutate({ action: sample ? "sample.remove" : "sample.create" });
    } catch (e) {
      setError(errorMessage(e) ?? "");
    } finally {
      setBusy(false);
    }
  };
  const offered = startersFor(goal);
  const title = (id: string, fallback: string) => boot.pages?.find((p) => p.id === id)?.title || fallback;
  const importedPages = imported ? imported.rootIds.slice(0, 5).map((id) => ({ id, title: title(id, t("Importierte Seite", "Imported page")) })) : [];
  const stopped = busy || importing;
  return (
    <Modal sheet={false}
      open
      wide
      className="onboarding"
      title={setupOnly ? t("Instanz einrichten", "Set up the instance") : t("Willkommen bei K-Note", "Welcome to K-Note")}
      onClose={() => { if (!importing) return finish(); }}
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        heading.current?.focus({ preventScroll: true });
      }}
    >
      {!setupOnly && <ol className="onboarding-steps flex gap-fixed-6 m-[0_0_theme(--spacing-fixed-18)] p-[0] [list-style:none]" aria-label={t("Schritte", "Steps")}>
        {steps.map((s, index) => (
          <li key={s} aria-current={index === step ? "step" : undefined} data-done={index < step || undefined}>
            <span className="sr-only">{t(`Schritt ${index + 1} von ${steps.length}`, `Step ${index + 1} of ${steps.length}`)}</span>
          </li>
        ))}
      </ol>}
      <div className="onboarding-body">
        {current === "welcome" && (
          <section aria-labelledby="onboarding-welcome">
            <Sparkle size={30} weight="duotone" className="onboarding-mark" aria-hidden />
            <h2 id="onboarding-welcome" tabIndex={-1} ref={heading}>{t(`Hallo ${boot.user.name.split(" ")[0]}!`, `Hello ${boot.user.name.split(" ")[0]}!`)}</h2>
            <p>
              {t(
                "K-Note ist dein Ort für Dokumente, Datenbanken, Aufgaben und mehr. Ein paar kurze Fragen, dann geht es los; alles lässt sich später in den Einstellungen ändern.",
                "K-Note is your place for documents, databases, tasks and more. A few short questions, then you can start; everything can be changed later in the settings.",
              )}
            </p>
            <div className="onboarding-fields display-grid grid-cols-[minmax(0,_1fr)] gap-fixed-16 mt-fixed-20">
              <label>
                {t("Sprache", "Language")}
                <Select
                  aria-label={t("Sprache", "Language")}
                  value={boot.language ?? ""}
                  onChange={async (e) => {
                    const value = isLocale(e.target.value) ? e.target.value : null;
                    try {
                      await mutate({ action: "profile.language", language: value });
                      if (value) setLocale(value);
                      else clearLocale();
                    } catch (err) {
                      setError(errorMessage(err) ?? "");
                    }
                  }}
                >
                  <option value="">{`🌐 ${inApp ? t("Automatisch (folgt dem Gerät)", "Automatic (follows the device)") : t("Automatisch (folgt dem Browser)", "Automatic (follows the browser)")}`}</option>
                  {LOCALES.map((l) => (
                    <option key={l} value={l} lang={l}>{`${LANGUAGES[l].flag} ${LANGUAGES[l].name}`}</option>
                  ))}
                </Select>
              </label>
              <div>
                <span className="onboarding-label block mb-fixed-6 [font-size:var(--text-md)] text-secondary-text">{t("Erscheinungsbild", "Appearance")}</span>
                <div className="segmented flex-wrap max-w-full" role="radiogroup" aria-label={t("Erscheinungsbild", "Appearance")}>
                  {(
                    [
                      ["system", CircleHalf, t("Automatisch", "Automatic")],
                      ["light", Sun, t("Hell", "Light")],
                      ["dark", Moon, t("Dunkel", "Dark")],
                    ] as const
                  ).map(([value, Glyph, label]) => (
                    <label key={value} data-active={theme === value}>
                      <input type="radio" name="onboarding-theme" checked={theme === value} onChange={() => chooseTheme(value)} />
                      <Glyph size={15} aria-hidden /> {label}
                    </label>
                  ))}
                </div>
              </div>
              <div>
                <span className="onboarding-label block mb-fixed-6 [font-size:var(--text-md)] text-secondary-text" id="onboarding-themes-label">{t("Theme", "Theme")}</span>
                <div className="onboarding-theme-list display-grid grid-cols-[repeat(auto-fill,minmax(8.25rem,1fr))] gap-2" role="radiogroup" aria-labelledby="onboarding-themes-label" aria-describedby="onboarding-themes-hint">
                  {[...BUILTIN_THEMES, ...(ownTheme ? [ownTheme] : [])].map((entry) => (
                    <label
                      key={entry.id}
                      data-active={activeTheme === entry.id || undefined}
                      className="relative m-0 flex cursor-pointer flex-col items-center gap-2 rounded-(--radius-md) border border-border bg-background p-3 text-center text-md text-foreground wrap-anywhere hover:bg-hover data-active:border-primary data-active:bg-blue-light has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-primary"
                    >
                      {/* The radio covers its tile: a click anywhere chooses it. */}
                      <input
                        type="radio"
                        name="onboarding-ui-theme"
                        className="absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0"
                        checked={activeTheme === entry.id}
                        onChange={() => pickTheme(entry.id)}
                      />
                      <ThemeSwatch theme={entry.theme ?? FLOWPLAN_THEME} />
                      <span>{themeNameOf(entry)}</span>
                    </label>
                  ))}
                </div>
                <p id="onboarding-themes-hint" className="muted small m-0 mt-1.5 leading-body">
                  {t(
                    "Du kannst auch dein eigenes Theme zusammenstellen, mit eigenen Farben, Schriften und Größen: später unter Einstellungen → Darstellung & Sprache → Themes.",
                    "You can also put together your own theme, with your own colours, typefaces and sizes: later under Settings → Appearance & language → Themes.",
                  )}
                </p>
              </div>
              {aiOffered && (
                <div className="onboarding-ai">
                  <span className="onboarding-label block mb-fixed-6 [font-size:var(--text-md)] text-secondary-text" id="onboarding-ai-label">{t("KI", "AI")}</span>
                  <div className="segmented flex-wrap max-w-full" role="radiogroup" aria-labelledby="onboarding-ai-label" aria-describedby="onboarding-ai-hint">
                    {(
                      [
                        ["with", Sparkle, t("Mit KI-Vorschlägen", "With AI suggestions")],
                        ["without", Prohibit, t("Ohne KI", "Without AI")],
                      ] as const
                    ).map(([value, Glyph, label]) => (
                      <label key={value} data-active={(value === "without") === withoutAi}>
                        <input type="radio" name="onboarding-ai" checked={(value === "without") === withoutAi} onChange={() => chooseAi(value)} />
                        <Glyph size={15} aria-hidden /> {label}
                      </label>
                    ))}
                  </div>
                  <p id="onboarding-ai-hint" className="muted small">
                    {withoutAi
                      ? t(
                          "Alle KI-Funktionen sind für dich aus. Einschalten kannst du sie jederzeit unter Einstellungen → Funktionen.",
                          "All AI features are off for you. You can switch them on any time under Settings → Features.",
                        )
                      : t(
                          "KI hilft beim Schreiben, Suchen und Zusammenfassen. Sie schlägt nur vor; ausschalten geht jederzeit unter Einstellungen → Funktionen.",
                          "AI helps with writing, searching and summaries. It only suggests; you can switch it off any time under Settings → Features.",
                        )}
                  </p>
                </div>
              )}
            </div>
          </section>
        )}
        {current === "setup" && (
          <section aria-labelledby="onboarding-setup">
            <HardDrives size={28} weight="duotone" className="onboarding-mark" aria-hidden />
            <h2 id="onboarding-setup" tabIndex={-1} ref={heading}>{t("Instanz einrichten", "Set up the instance")}</h2>
            <AdminSetup short={!setupOnly} mutate={mutate} onOpenSection={(hash) => leaveTo(hash)} />
          </section>
        )}
        {current === "source" && (
          <section aria-labelledby="onboarding-source">
            <Translate size={28} weight="duotone" className="onboarding-mark" aria-hidden />
            <h2 id="onboarding-source" tabIndex={-1} ref={heading}>{t("Woher kommst du?", "Where are you coming from?")}</h2>
            <p>
              {t(
                "Wenn du schon Inhalte in einem anderen Werkzeug hast, nimm sie gleich mit: Wir zeigen dir, wo der Export steckt, und importieren ihn. Sonst fang einfach neu an.",
                "If you already have content in another tool, bring it along right away: we show you where the export is and import it. Otherwise just start fresh.",
              )}
            </p>
            <SourcePicker value={source} disabled={importing} onChange={setSource} />
            {tool && (
              <ImportPanel
                key={tool.id}
                source={tool}
                workspaceId={boot.workspace.id}
                space={space}
                canWrite={canCreate}
                imported={imported}
                importLimit={importLimitOf(boot.myLimits)}
                onBusy={setImporting}
                onImported={async (result) => {
                  setImported(result);
                  try {
                    await refresh();
                  } catch {
                    return;
                  }
                }}
              />
            )}
            {tool && (
              <details className="onboarding-more">
                <summary>{t(`Was du aus ${tool.name} kennst – und wie es in K-Note heißt.`, `What you know from ${tool.name} – and what it is called in K-Note.`)}</summary>
                <TermsTable source={tool.id} />
                <p className="muted small onboarding-terms-later">
                  {t(
                    "Du findest die Übersicht jederzeit unter Einstellungen → Über K-Note → Begriffe für Umsteiger.",
                    "You find the overview any time under Settings → About K-Note → Terms for switchers.",
                  )}{" "}
                  <a href={docs("migrate-glossary")} target="_blank" rel="noreferrer">
                    {t("In der Dokumentation", "In the documentation")}
                  </a>
                </p>
              </details>
            )}
          </section>
        )}
        {current === "start" && (
          <section aria-labelledby="onboarding-start">
            <h2 id="onboarding-start" tabIndex={-1} ref={heading}>{t("Wofür nutzt du K-Note vor allem?", "What do you mainly use K-Note for?")}</h2>
            <p>
              {t(
                "Wir schalten ein, was dazu passt. Alles andere findest du jederzeit unter Einstellungen → Funktionen.",
                "We switch on what goes with it. You find everything else any time under Settings → Features.",
              )}
            </p>
            <PurposeChoice
              value={goal}
              goals={goals}
              describe={(g) => {
                const more = addsFor(g);
                return more.length ? `${goals[g].text} ${t(`Dazu: ${more.map((m) => blockLabel(t, m)).join(", ")}.`, `Adds: ${more.map((m) => blockLabel(t, m)).join(", ")}.`)}` : goals[g].text;
              }}
              labelledBy="onboarding-start"
              onChange={(g) => {
                setGoal(g);
                // Choices that the new proposal still has stay chosen.
                setStarters((list) => list.filter((k) => startersFor(g).includes(k)));
              }}
            />
            {suggested && (
              <p className="muted onboarding-level-hint">
                {t(
                  `Die Einstellungen zeigen dir danach die Stufe „${levelNames[suggested]}“. Mehr Einstellungen bekommst du jederzeit oben in den Einstellungen.`,
                  `Settings then show you the level “${levelNames[suggested]}”. You can switch to more settings any time at the top of Settings.`,
                )}
              </p>
            )}
            {space && canCreate && (
              <details className="onboarding-more">
                <summary>{t("Gleich Seiten anlegen (optional)", "Create pages right away (optional)")}</summary>
                <p className="muted">
                  {t(`Wir erstellen die gewählten Seiten im Bereich „${space.name}“. Du kannst auch einfach leer anfangen.`, `We create the chosen pages in the space “${space.name}”. You can also simply start empty.`)}
                </p>
                <div className="onboarding-starters display-grid gap-fixed-10 mt-fixed-12" role="group" aria-label={t("Seiten zum Start", "Pages to start with")}>
                  {offered.map((kind) => {
                    const info = starterInfo[kind];
                    const on = starters.includes(kind);
                    return (
                      <button
                        key={kind}
                        type="button"
                        className="onboarding-card"
                        aria-pressed={on}
                        data-template={STARTERS[kind].template ? "" : undefined}
                        onClick={() => setStarters((list) => (on ? list.filter((k) => k !== kind) : [...list, kind]))}
                      >
                        <info.icon size={22} weight={on ? "fill" : "regular"} aria-hidden />
                        <strong>{info.title}</strong>
                        <small>{info.text}</small>
                        {/* The cards are a multiple choice: the corner says so
                            before the first click. */}
                        <span className="onboarding-check absolute top-fixed-10 right-fixed-10 inline-flex" aria-hidden>
                          {on ? <CheckCircle size={20} weight="fill" /> : <Circle size={20} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {!boot.user.demo && (
                  <div className="onboarding-sample display-grid gap-fixed-12 items-center mt-fixed-12 p-[theme(--spacing-fixed-12)_theme(--spacing-fixed-14)]">
                    <Flask size={22} weight="duotone" aria-hidden />
                    <span>
                      <strong>{sample ? t(`„${sample.name}“ ist erstellt`, `“${sample.name}” is ready`) : t("Erst einmal ausprobieren?", "Try things out first?")}</strong>
                      <small>
                        {sample
                          ? t("Ein privater Bereich mit Beispielseiten. Entfernen nimmt genau diese Seiten wieder heraus.", "A private space with sample pages. Removing takes out exactly these pages again.")
                          : t("Ein privater Beispielbereich mit Projekt, Wiki, Besprechungsnotiz und Whiteboard – mit einem Klick wieder entfernt.", "A private sample space with a project, a wiki, a meeting note and a whiteboard – removed again with one click.")}
                      </small>
                    </span>
                    <button type="button" className="button compact" disabled={busy} onClick={toggleSample}>
                      {sample ? t("Beispielbereich entfernen", "Remove sample space") : t("Beispielbereich erstellen", "Create sample space")}
                    </button>
                  </div>
                )}
              </details>
            )}
          </section>
        )}
        {current === "done" && (
          <section aria-labelledby="onboarding-done">
            <Sparkle size={30} weight="duotone" className="onboarding-mark" aria-hidden />
            <h2 id="onboarding-done" tabIndex={-1} ref={heading}>{t("Alles bereit!", "All set!")}</h2>
            {[...created, ...importedPages].length > 0 && (
              <p>
                {t("Erstellt:", "Created:")}{" "}
                {[...created, ...importedPages].map((page, index) => (
                  <span key={page.id}>
                    {index > 0 && ", "}
                    <button
                      type="button"
                      className="text-button"
                      onClick={async () => {
                        await finish();
                        onOpenPage(page.id);
                      }}
                    >
                      {title(page.id, page.title)}
                    </button>
                  </span>
                ))}
              </p>
            )}
            {!boot.user.demo && (
              <p className="onboarding-next flex gap-fixed-8 items-start p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] rounded-control [background:var(--blue-light)]">
                <CheckSquare size={18} aria-hidden />
                <span>
                  {t(
                    "In der Seitenleiste wartet die Liste „Erste Schritte“: Sie hakt sich selbst ab, wenn du etwas davon erledigt hast, und lässt sich ausblenden.",
                    "The “Getting started” list waits in the sidebar: it ticks itself off as you do things, and can be hidden.",
                  )}
                </span>
              </p>
            )}
            {/* Shortcuts only with a keyboard (modules/ui/keyboard-hints.ts); "/" is
                typed, but alone (a phone without a keyboard) it is no list. */}
            {(keyHints.action("search") || keyHints.action("capture")) && (
            <ul className="onboarding-keys display-grid gap-fixed-8 m-[theme(--spacing-fixed-16)_0] p-[0] [list-style:none]">
              {keyHints.action("search") && (
                <li>
                  <kbd>{keyHints.action("search")}</kbd> {t("Suchen und Befehle", "Search and commands")}
                </li>
              )}
              <li>
                <code>/</code> {t("Blöcke in einer Seite", "Blocks in a page")}
              </li>
              {keyHints.action("capture") && (
                <li>
                  <kbd>{keyHints.action("capture")}</kbd> {t("Schnell erfassen", "Quick capture")}
                </li>
              )}
            </ul>
            )}
            <p className="muted">
              {t(
                "Weitere Funktionen wie Notizbücher, Lernkarten oder Workflows schaltest du unter Einstellungen → Funktionen ein. Diese Einführung findest du wieder unter Darstellung & Sprache.",
                "You switch on more features such as notebooks, flashcards or workflows under Settings → Features. You find this introduction again under Appearance & language.",
              )}
            </p>
          </section>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </div>
      <div className="modal-actions onboarding-actions">
        {current !== "done" && !setupOnly && (
          <button type="button" className="text-button onboarding-skip-all" disabled={stopped} onClick={skipAll}>
            {t("Einführung überspringen", "Skip introduction")}
          </button>
        )}
        {step > 0 && (
          <button type="button" className="button" disabled={stopped} onClick={() => setStep((s) => s - 1)}>
            {t("Zurück", "Back")}
          </button>
        )}
        <button type="button" className="button primary" disabled={stopped} onClick={next}>
          {setupOnly
            ? t("Fertig", "Done")
            : current === "done"
              ? t("Los geht's", "Let's go")
              : current === "start" && starters.length
                ? t(`${starters.length} erstellen und weiter`, `Create ${starters.length} and continue`)
                : t("Weiter", "Continue")}
        </button>
      </div>
    </Modal>
  );
}
