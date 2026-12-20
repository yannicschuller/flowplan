"use client";
// "Arbeitsbereich erstellen" as a configurator: a name is enough ("Erstellen"
// creates right away, exactly as the small dialog did before); "Weiter
// einrichten" goes through five steps –
//
//   1 Name      the name; Enter creates
//   2 Zweck     Team, Projekt, Wissensbasis, Privat or Leer (the default):
//               each pre-fills the steps after it (modules/feature-modules/workspace-presets.ts)
//   3 Funktionen  the building blocks as the compact cards of Settings →
//               Arbeitsbereich → Funktionen (modules/feature-modules/ui/feature-cards.tsx),
//               with the feature assistant's free text "Beschreib kurz …"
//               where AI is on (modules/ai/feature-suggest.ts)
//   4 Bereiche & Mitglieder  the starter spaces, invitations by e-mail and
//               an invitation link, each with a role
//   5 Aussehen  symbol or logo, accent colour, the workspace as a library
//               and the sidebar places it does without
//
// – on the step dialog (modules/ui/ui/step-dialog.tsx: step bar, focus on the
// step's heading, "Zurück", "Weiter", "Jetzt erstellen", phones full
// screen, Escape asking when something was changed), with a live preview
// of the new workspace's sidebar as its aside. Nothing is made before
// "Erstellen" / "Jetzt erstellen": then workspace.create with the settings
// (modules/feature-modules/workspace-setup.ts) makes everything in one transaction – a failure
// leaves nothing behind and says why – and the new workspace opens. An
// invitation link is shown once more to copy. No inline styles (strict
// CSP): the preview's accent is a custom property set from script,
// app/workspace-wizard.css.
import { errorMessage } from "@/modules/platform/error-message";
import { useId, useRef, useState, type RefObject } from "react";
import {
  BookOpen,
  Books,
  CalendarCheck,
  Cards,
  ChatsCircle,
  CheckCircle,
  CheckSquare,
  Circle,
  Copy,
  EnvelopeSimple,
  Folder,
  Graph,
  House,
  Kanban,
  LinkSimple,
  Plus,
  Sparkle,
  Square,
  Tray,
  User,
  UsersThree,
  X,
  type Icon,
} from "@phosphor-icons/react";
import type { Bootstrap } from "@/modules/shared/types";
import { aiUsable, suggestFeaturesAi } from "@/modules/ai/client";
import { mergeAiBlocks } from "@/modules/feature-modules/feature-assistant/apply";
import { resolveLevels } from "@/modules/feature-modules/feature-levels";
import type { FeatureModule } from "@/modules/instance/feature-modules";
import { useFeatureModules } from "@/modules/feature-modules/feature-modules-client";
import { WORKSPACE_PLACES, type WorkspacePlace } from "@/modules/workspaces/workspace-navigation";
import { blockLabel } from "@/modules/feature-modules/feature-block-texts";
import {
  DEFAULT_PURPOSE,
  WORKSPACE_PRESETS,
  isPlainDraft,
  presetDraft,
  shownModules,
  workspacePreset,
  type Purpose,
  type WorkspaceDraft,
} from "@/modules/feature-modules/workspace-presets";
import { MAX_SETUP_INVITES, MAX_SETUP_SPACES, type WorkspaceSetup } from "@/modules/feature-modules/workspace-setup";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { aiLocale } from "@/modules/i18n/i18n";
import { StepDialog, type StepDialogStep } from "@/modules/ui/ui/step-dialog";
import { Select } from "@/modules/ui/ui/select";
import { Switch } from "@/modules/ui/ui/form-primitives";
import { showToast } from "@/modules/ui/ui/toast";
import { FeatureCards, type CardNote } from "@/modules/feature-modules/ui/feature-cards";
import { WorkspaceIcon, WorkspaceIconPicker } from "@/modules/workspaces/ui/workspace-icon";
import { AccentPicker } from "./user/look-pickers";
import { placeTexts } from "./user/workspace-library";

type T = (de: string, en: string) => string;
type Act = (body: { action: "workspace.create"; name: string; setup?: WorkspaceSetup }) => Promise<{ id?: string; inviteLink?: string } | null>;
const STEPS = ["name", "purpose", "features", "spaces", "look"] as const;
type Step = (typeof STEPS)[number];
const PURPOSE_ICONS = new Map<string, Icon>(Object.entries({ UsersThree, Kanban, Books, User, Square }));

function stepTitle(t: T, step: Step) {
  return step === "name"
    ? t("Name", "Name")
    : step === "purpose"
      ? t("Zweck", "Purpose")
      : step === "features"
        ? t("Funktionen", "Features")
        : step === "spaces"
          ? t("Bereiche & Mitglieder", "Spaces & members")
          : t("Aussehen", "Look");
}

// What workspace.create gets: no setup at all while the draft is what a
// name alone creates.
export function setupOf(draft: WorkspaceDraft, t: T): WorkspaceSetup | null {
  if (isPlainDraft(draft, t)) return null;
  const spaces = draft.spaces.map((s) => s.trim()).filter(Boolean);
  return {
    purpose: draft.purpose,
    ...(!!spaces.length && { spaces }),
    modulesOff: draft.off,
    ...(!!draft.icon && { icon: draft.icon }),
    ...(!!draft.accent && { accent: draft.accent }),
    library: draft.library,
    hidden: draft.hidden,
    ...(!!draft.inviteLink && { inviteLink: draft.inviteLink }),
    ...(!!draft.invites.length && { invites: draft.invites }),
  };
}

export function WorkspaceWizard({
  boot,
  act,
  onCreated,
  onClose,
}: {
  boot: Bootstrap;
  // The app's command runner: shows a failure in the open dialog and
  // answers null.
  act: Act;
  // Opens the new workspace (the app's switchWorkspace).
  onCreated: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  const t = useT();
  const modules = useFeatureModules();
  const instanceOff = modules.off ?? [];
  const [initial] = useState(() => presetDraft(DEFAULT_PURPOSE, t, instanceOff));
  const [draft, setDraft] = useState<WorkspaceDraft>(initial);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [created, setCreated] = useState<{ id: string; link: string } | null>(null);
  const [notes, setNotes] = useState<Partial<Record<string, CardNote[]>>>({});
  const nameField = useRef<HTMLInputElement>(null);
  // Changed anything: closing asks first.
  const dirty = !!draft.name.trim() || JSON.stringify({ ...draft, name: "" }) !== JSON.stringify({ ...initial, name: "" });
  // The person's own limit of workspaces (myLimits, 0: none).
  const limits = boot.myLimits;
  const full = !!limits && !limits.admin && limits.workspaces > 0 && (limits.ownedWorkspaces ?? 0) >= limits.workspaces;

  const change = (patch: Partial<WorkspaceDraft>) => {
    setFailed(false);
    setDraft((d) => ({ ...d, ...patch }));
  };
  const choosePurpose = (purpose: Purpose) => {
    setFailed(false);
    setNotes({});
    setDraft((d) => presetDraft(purpose, t, instanceOff, { name: d.name, invites: d.invites, inviteLink: d.inviteLink }));
  };
  const create = async () => {
    if (busy || full) return;
    const name = draft.name.trim();
    if (!name) {
      setStep(0);
      nameField.current?.focus();
      return;
    }
    setBusy(true);
    setFailed(false);
    const work = async () => {
      const setup = setupOf(draft, t);
      const result = await act({ action: "workspace.create", name, ...(!!setup && { setup }) });
      if (!result?.id) {
        setFailed(true);
        return;
      }
      // With an invitation link: the link first, the new workspace opens
      // with "Fertig" (or closing) – switching under the open dialog would
      // repaint the app behind it meanwhile.
      if (result.inviteLink) setCreated({ id: String(result.id), link: result.inviteLink });
      else {
        await onCreated(String(result.id));
        onClose();
      }
    };
    await work().finally(() => {
      setBusy(false);
    });
  };
  // After the link was shown: open the new workspace, then close.
  const finish = async () => {
    if (!created) return onClose();
    onClose();
    await onCreated(created.id);
  };
  const steps: StepDialogStep[] = [
    {
      id: "name",
      label: stepTitle(t, "name"),
      canContinue: !!draft.name.trim(),
      content: <NameStep draft={draft} change={change} field={nameField} full={full} limits={limits} busy={busy} />,
    },
    { id: "purpose", label: stepTitle(t, "purpose"), content: <PurposeStep draft={draft} onChoose={choosePurpose} /> },
    {
      id: "features",
      label: stepTitle(t, "features"),
      content: <FeaturesStep boot={boot} draft={draft} change={change} instanceOff={instanceOff} notes={notes} setNotes={setNotes} />,
    },
    { id: "spaces", label: stepTitle(t, "spaces"), content: <SpacesStep boot={boot} draft={draft} change={change} /> },
    { id: "look", label: stepTitle(t, "look"), content: <LookStep draft={draft} change={change} /> },
  ];
  return (
    <StepDialog
      title={t("Arbeitsbereich erstellen", "Create workspace")}
      className="workspace-wizard"
      steps={steps}
      step={step}
      onStepChange={setStep}
      firstFocus={nameField}
      quick={{ continueLabel: t("Weiter einrichten", "Continue setting up"), submitLabel: t("Erstellen", "Create") }}
      submitEverywhere
      submitLabel={t("Jetzt erstellen", "Create now")}
      busy={busy}
      busyLabel={t("Wird erstellt …", "Creating …")}
      submitDisabled={full}
      dirty={dirty}
      discardText={t("Den neuen Arbeitsbereich verwerfen? Was du eingestellt hast, geht verloren.", "Discard the new workspace? What you set up will be lost.")}
      discardLabel={t("Verwerfen", "Discard")}
      onSubmit={create}
      onClose={created ? finish : onClose}
      aside={step > 0 && <SidebarPreview draft={draft} instanceOff={instanceOff} />}
      note={
        failed && (
          <p className="step-dialog-failed m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--danger-soft)] text-danger [font-size:var(--text-sm-plus)]" role="status">
            {t(
              "Der Arbeitsbereich wurde nicht erstellt – nichts davon ist gespeichert. Prüfe die Angabe oben und versuch es noch einmal.",
              "The workspace was not created – none of it was saved. Check the message above and try again.",
            )}
          </p>
        )
      }
      done={created ? <CreatedView link={created.link} onDone={finish} /> : undefined}
    />
  );
}

type StepProps = { draft: WorkspaceDraft; change: (patch: Partial<WorkspaceDraft>) => void };

function NameStep({
  draft,
  change,
  field,
  full,
  limits,
  busy,
}: StepProps & { field: RefObject<HTMLInputElement | null>; full: boolean; limits: Bootstrap["myLimits"]; busy: boolean }) {
  const t = useT();
  return (
    <div className="wizard-name display-grid gap-fixed-10">
      <label>
        <span className="sr-only">{t("Name", "Name")}</span>
        <input
          ref={field}
          required
          autoFocus
          maxLength={200}
          value={draft.name}
          disabled={busy}
          onChange={(e) => change({ name: e.target.value })}
          placeholder={t("z. B. Design-Team", "e.g. Design team")}
        />
      </label>
      {full && limits && (
        <p className="wizard-limit m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--danger-soft)] text-danger [font-size:var(--text-sm-plus)]" role="status">
          {t(
            `Du hast schon ${limits.ownedWorkspaces ?? limits.workspaces} von ${limits.workspaces} eigenen Arbeitsbereichen – mehr sind mit deinem Konto nicht möglich.`,
            `You already own ${limits.ownedWorkspaces ?? limits.workspaces} of ${limits.workspaces} workspaces – your account allows no more.`,
          )}
          {limits.moreUrl && (
            <>
              {" "}
              <a href={limits.moreUrl} target="_blank" rel="noopener noreferrer">
                {t("Mehr erfahren", "Learn more")}
              </a>
            </>
          )}
        </p>
      )}
    </div>
  );
}

function PurposeStep({ draft, onChoose }: { draft: WorkspaceDraft; onChoose: (p: Purpose) => void }) {
  const t = useT();
  const name = useId();
  return (
    <fieldset className="wizard-purpose m-[0] p-[0] [border:0] display-grid gap-fixed-12">
      <legend className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
        {t("Wofür ist der Arbeitsbereich? Die Wahl füllt die nächsten Schritte vor – du kannst alles ändern.", "What is the workspace for? Your choice fills in the next steps – you can change everything.")}
      </legend>
      <div className="assistant-tiles display-grid gap-fixed-10 wizard-tiles">
        {WORKSPACE_PRESETS.map((p) => {
          const on = draft.purpose === p.id;
          const Glyph = PURPOSE_ICONS.get(p.tile) ?? Square;
          return (
            <label key={p.id} className="assistant-tile relative gap-fixed-10 wizard-tile" data-checked={on || undefined} data-purpose={p.id}>
              <input type="radio" name={name} value={p.id} checked={on} onChange={() => onChoose(p.id)} />
              <Glyph size={26} weight={on ? "fill" : "duotone"} aria-hidden />
              <span className="wizard-tile-text display-grid gap-fixed-2 min-w-[0]">
                <span>{t(p.label.de, p.label.en)}</span>
                <small>{t(p.description.de, p.description.en)}</small>
              </span>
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

function FeaturesStep({
  boot,
  draft,
  change,
  instanceOff,
  notes,
  setNotes,
}: StepProps & { boot: Bootstrap; instanceOff: FeatureModule[]; notes: Partial<Record<string, CardNote[]>>; setNotes: (n: Partial<Record<string, CardNote[]>>) => void }) {
  const t = useT();
  const locale = useLocale();
  const field = useId();
  const [text, setText] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const abort = useRef<AbortController | null>(null);
  const attachFeatures = () => () => abort.current?.abort();
  const resolved = resolveLevels({ instanceOff, workspaceOff: draft.off });
  const ai = aiUsable(boot.ai, "assistant") && !boot.user.demo && !instanceOff.includes("ai");
  const ask = async () => {
    if (text.trim().length < 3 || asking) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setAsking(true);
    setError("");
    const work = async () => {
      try {
        const { blocks } = await suggestFeaturesAi({ text: text.trim(), locale: aiLocale(locale), audience: "person", workspaceId: boot.workspace.id }, controller.signal);
        if (controller.signal.aborted) return;
        change({ off: mergeAiBlocks(draft.off, blocks) });
        setNotes(Object.fromEntries(blocks.map((b) => [b.id, [{ text: b.reason || (b.on ? t("Einschalten", "Switch on") : t("Ausschalten", "Switch off")), ai: true }]])));
      } catch (e) {
        if (!controller.signal.aborted) setError(errorMessage(e) || t("Die KI-Anfrage ist fehlgeschlagen. Versuche es noch einmal.", "The AI request failed. Try again."));
      }
    };
    await work().finally(() => {
      if (abort.current === controller) setAsking(false);
    });
  };
  return (
    <div ref={attachFeatures} className="wizard-features display-grid gap-fixed-12">
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
        {t(
          "Ausgeschaltet kann niemand in diesem Arbeitsbereich etwas davon erstellen. Du kannst das jederzeit unter Einstellungen → Arbeitsbereich → Funktionen ändern.",
          "Switched off, nobody in this workspace can create anything of it. You can change this at any time under Settings → Workspace → Features.",
        )}
      </p>
      {ai && (
        <div className="assistant-ai p-fixed-14 [background:var(--surface)] wizard-ai justify-items-start">
          <label htmlFor={field}>
            <Sparkle size={15} weight="duotone" aria-hidden /> {t("Beschreib kurz, wofür du den Arbeitsbereich nutzt", "Describe briefly what you use the workspace for")}
          </label>
          <textarea
            id={field}
            rows={2}
            maxLength={1000}
            value={text}
            placeholder={t("z. B. Verein mit 40 Mitgliedern, Termine und Protokolle", "e.g. a club with 40 members, dates and minutes")}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="button" className="button compact" disabled={asking || text.trim().length < 3} onClick={ask}>
            <Sparkle size={14} aria-hidden /> {asking ? t("KI überlegt …", "AI is thinking …") : t("Mit KI vorschlagen", "Suggest with AI")}
          </button>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
        </div>
      )}
      <FeatureCards level="workspace" off={draft.off} resolved={resolved} notes={notes} onChange={(off) => change({ off })} />
    </div>
  );
}

function SpacesStep({ boot, draft, change }: StepProps & { boot: Bootstrap }) {
  const t = useT();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"editor" | "viewer">("editor");
  const preset = workspacePreset(draft.purpose);
  const roleName = (r: string) => (r === "editor" ? t("Bearbeiten", "Edit") : t("Ansehen", "View||role"));
  const addInvite = () => {
    const address = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return;
    change({ invites: [...draft.invites.filter((i) => i.email !== address), { email: address, role }].slice(0, MAX_SETUP_INVITES) });
    setEmail("");
  };
  const linksOn = boot.instance?.inviteLinks !== false;
  const spaces = (
    <section className="wizard-section display-grid gap-fixed-8 justify-items-start" aria-labelledby="wizard-spaces">
      <h4 id="wizard-spaces">{t("Bereiche", "Spaces")}</h4>
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">{t("Bereiche gliedern den Arbeitsbereich, z. B. nach Team oder Thema. Der erste bekommt eine Willkommensseite.", "Spaces divide the workspace, e.g. by team or topic. The first one gets a welcome page.")}</p>
      <ul className="wizard-spaces">
        {draft.spaces.map((space, i) => (
          <li key={i}>
            <Folder size={16} aria-hidden />
            <input
              value={space}
              maxLength={200}
              aria-label={t(`Name von Bereich ${i + 1}`, `Name of space ${i + 1}`)}
              onChange={(e) => change({ spaces: draft.spaces.map((s, j) => (j === i ? e.target.value : s)) })}
            />
            <button
              type="button"
              className="icon-button"
              disabled={draft.spaces.length <= 1}
              aria-label={t(`Bereich „${space || i + 1}“ entfernen`, `Remove space “${space || i + 1}”`)}
              onClick={() => change({ spaces: draft.spaces.filter((_, j) => j !== i) })}
            >
              <X size={16} />
            </button>
          </li>
        ))}
      </ul>
      {draft.spaces.length < MAX_SETUP_SPACES && (
        <button type="button" className="button compact" onClick={() => change({ spaces: [...draft.spaces, ""] })}>
          <Plus size={14} aria-hidden /> {t("Bereich hinzufügen", "Add space")}
        </button>
      )}
    </section>
  );
  const members = (
    <section className="wizard-section display-grid gap-fixed-8 justify-items-start" aria-labelledby="wizard-members">
      <h4 id="wizard-members">{t("Mitglieder", "Members")}</h4>
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
        {preset.members
          ? t("Lade Leute gleich mit ein – oder später unter Einstellungen → Mitglieder.", "Invite people right away – or later under Settings → Members.")
          : t("Für dich allein? Dann lass das leer. Einladen kannst du jederzeit unter Einstellungen → Mitglieder.", "Just for you? Then leave this empty. You can invite people at any time under Settings → Members.")}
      </p>
      <div className="wizard-invite display-grid gap-fixed-8 w-full items-center">
        <input
          type="email"
          autoComplete="off"
          value={email}
          aria-label={t("E-Mail-Adresse", "E-mail address")}
          placeholder={t("name@unternehmen.de", "name@company.com")}
          onChange={(e) => setEmail(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addInvite();
            }
          }}
        />
        <Select aria-label={t("Rolle", "Role")} value={role} onChange={(e) => {
          const value = e.target.value;
          if (value === "editor" || value === "viewer") setRole(value);
        }}>
          <option value="editor">{t("Bearbeiten", "Edit")}</option>
          <option value="viewer">{t("Ansehen", "View||role")}</option>
        </Select>
        <button type="button" className="button compact" disabled={!email.trim() || draft.invites.length >= MAX_SETUP_INVITES} onClick={addInvite}>
          <EnvelopeSimple size={14} aria-hidden /> {t("Einladen", "Invite")}
        </button>
      </div>
      {!!draft.invites.length && (
        <ul className="wizard-invites" aria-label={t("Einladungen", "Invitations")}>
          {draft.invites.map((i) => (
            <li key={i.email}>
              <span className="ws-break wrap-anywhere">{i.email}</span>
              <small>{roleName(i.role)}</small>
              <button type="button" className="icon-button" aria-label={t(`Einladung an ${i.email} entfernen`, `Remove the invitation to ${i.email}`)} onClick={() => change({ invites: draft.invites.filter((x) => x.email !== i.email) })}>
                <X size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!boot.instance?.mail && (
        <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
          {t(
            "Diese Instanz verschickt keine E-Mails: Den Link zu jeder Einladung kopierst du danach unter Einstellungen → Mitglieder – oder du nimmst gleich einen Einladungslink.",
            "This instance sends no e-mail: copy the link of each invitation afterwards under Settings → Members – or take an invite link right away.",
          )}
        </p>
      )}
      {linksOn && (
        <div className="wizard-link display-grid grid-cols-[minmax(0,_1fr)_auto] items-center gap-fixed-10 w-full">
          <label className="checkbox-label">
            <input type="checkbox" checked={!!draft.inviteLink} onChange={(e) => change({ inviteLink: e.target.checked ? { role } : null })} />
            <span>
              <span className="wizard-link-title inline-flex items-center gap-fixed-6">
                <LinkSimple size={14} aria-hidden /> {t("Einladungslink erstellen", "Create invite link")}
              </span>
              <small>{t("Ein Link für mehrere Personen, 7 Tage gültig. Du bekommst ihn nach dem Erstellen zum Kopieren.", "One link for several people, valid for 7 days. You get it to copy after creating.")}</small>
            </span>
          </label>
          {draft.inviteLink && (
            <Select aria-label={t("Rolle über den Link", "Role through the link")} value={draft.inviteLink.role} onChange={(e) => {
              const value = e.target.value;
              if (value === "editor" || value === "viewer") change({ inviteLink: { role: value } });
            }}>
              <option value="editor">{t("Bearbeiten", "Edit")}</option>
              <option value="viewer">{t("Ansehen", "View||role")}</option>
            </Select>
          )}
        </div>
      )}
    </section>
  );
  // A personal workspace keeps the people as an aside (data-members).
  return (
    <div className="wizard-spaces-step" data-members={preset.members || undefined}>
      {spaces}
      {members}
    </div>
  );
}

function LookStep({ draft, change }: StepProps) {
  const t = useT();
  const texts = placeTexts(t);
  return (
    <div className="wizard-look">
      <section className="wizard-section display-grid gap-fixed-8 justify-items-start" aria-labelledby="wizard-look-icon">
        <h4 id="wizard-look-icon">{t("Symbol oder Logo", "Icon or logo")}</h4>
        <WorkspaceIconPicker name={draft.name.trim() || "?"} icon={draft.icon} disabled={false} save={async (icon) => change({ icon: icon || null })} />
      </section>
      <section className="wizard-section display-grid gap-fixed-8 justify-items-start" aria-labelledby="wizard-look-accent">
        <h4 id="wizard-look-accent">{t("Akzentfarbe", "Accent colour")}</h4>
        <AccentPicker value={draft.accent} withDefault onChange={(accent) => change({ accent })} />
      </section>
      <section className="wizard-section display-grid gap-fixed-8 justify-items-start" aria-labelledby="wizard-look-library">
        <h4 id="wizard-look-library">{t("Bibliothek & Seitenleiste", "Library & sidebar")}</h4>
        <div className="wizard-switch-row display-grid grid-cols-[minmax(0,_1fr)_auto] items-center gap-fixed-12 w-full">
          <span>
            {t("Als Bibliothek anzeigen", "Show as library")}
            <small>{t("Jeder Bereich erscheint als Regal mit Büchern – gut für ein Handbuch.", "Every space appears as shelves of books – good for a handbook.")}</small>
          </span>
          <Switch checked={draft.library} label={t("Als Bibliothek anzeigen", "Show as library")} onChange={(library) => change({ library })} />
        </div>
        <fieldset className="wizard-places flex flex-wrap gap-[theme(--spacing-fixed-6)_theme(--spacing-fixed-16)] m-[theme(--spacing-fixed-4)_0_0] p-[0] [border:0]">
          <legend>{t("In der Seitenleiste ausblenden – für alle Mitglieder:", "Hide in the sidebar – for every member:")}</legend>
          {WORKSPACE_PLACES.map((place) => (
            <label key={place} className="checkbox-label">
              <input
                type="checkbox"
                checked={draft.hidden.includes(place)}
                onChange={(e) => change({ hidden: WORKSPACE_PLACES.filter((p) => (p === place ? e.target.checked : draft.hidden.includes(p))) })}
              />
              <span>{texts[place].label}</span>
            </label>
          ))}
        </fieldset>
      </section>
    </div>
  );
}

// The new workspace's sidebar as it will look: symbol and name, the places
// that show (by the blocks on and the places hidden), the spaces.
function SidebarPreview({ draft, instanceOff }: { draft: WorkspaceDraft; instanceOff: FeatureModule[] }) {
  const t = useT();
  const frame = (el: HTMLDivElement | null) => {
    if (!el) return;
    if (draft.accent) el.style.setProperty("--wizard-accent", draft.accent);
    else el.style.removeProperty("--wizard-accent");
  };
  const shown = new Set(shownModules(draft.off, instanceOff));
  const place = (p: WorkspacePlace) => !draft.hidden.includes(p);
  const items: { key: string; icon: Icon; label: string }[] = [
    { key: "home", icon: House, label: t("Startseite", "Home") },
    { key: "inbox", icon: Tray, label: t("Posteingang", "Inbox") },
    ...(place("tasks") ? [{ key: "tasks", icon: CheckSquare, label: t("Meine Aufgaben", "My tasks") }] : []),
    ...(shown.has("chat") ? [{ key: "chat", icon: ChatsCircle, label: blockLabel(t, "chat") }] : []),
    ...(shown.has("scheduling") ? [{ key: "meetings", icon: CalendarCheck, label: t("Meetings", "Meetings") }] : []),
    ...(shown.has("journal") && place("journal") ? [{ key: "journal", icon: BookOpen, label: t("Journal", "Journal") }] : []),
    ...(shown.has("flashcards") && place("study") ? [{ key: "study", icon: Cards, label: t("Lernen", "Study") }] : []),
    ...(place("graph") ? [{ key: "graph", icon: Graph, label: t("Graph", "Graph") }] : []),
    ...(draft.library ? [{ key: "library", icon: Books, label: t("Bibliothek", "Library") }] : []),
  ];
  const spaces = draft.spaces.map((s) => s.trim()).filter(Boolean);
  return (
    <aside className="wizard-preview display-grid gap-fixed-6" aria-label={t("Vorschau der Seitenleiste", "Preview of the sidebar")}>
      <p className="wizard-preview-caption m-[0] text-muted-foreground [font-size:var(--text-xs)] [font-weight:600] [letter-spacing:0.04em] uppercase" aria-hidden>
        {t("Vorschau", "Preview")}
      </p>
      <div className="wizard-preview-frame display-grid gap-fixed-2 p-[theme(--spacing-fixed-12)_theme(--spacing-fixed-10)] [background:var(--sidebar)] [font-size:var(--text-md)]" ref={frame} data-accent={draft.accent ? "" : undefined}>
        <div className="wizard-preview-head flex items-center gap-fixed-8 p-[theme(--spacing-fixed-2)_theme(--spacing-fixed-6)_theme(--spacing-fixed-10)] min-w-[0]">
          <WorkspaceIcon name={draft.name.trim() || "?"} icon={draft.icon} small />
          <strong>{draft.name.trim() || t("Neuer Arbeitsbereich", "New workspace")}</strong>
        </div>
        <ul className="wizard-preview-places">
          {items.map(({ key, icon: ItemIcon, label }, i) => (
            <li key={key} data-place={key} data-current={i === 0 || undefined}>
              <ItemIcon size={15} aria-hidden />
              {label}
            </li>
          ))}
        </ul>
        <p className="wizard-preview-section m-[theme(--spacing-fixed-10)_theme(--spacing-fixed-8)_theme(--spacing-fixed-2)] text-muted-foreground [font-size:var(--text-xs)] [font-weight:600]">{t("Bereiche", "Spaces")}</p>
        <ul className="wizard-preview-spaces">
          {spaces.map((s, i) => (
            <li key={`${i}-${s}`}>
              {draft.library ? <Books size={15} aria-hidden /> : <Folder size={15} aria-hidden />}
              {s}
            </li>
          ))}
        </ul>
        <p className="wizard-preview-blocks m-[theme(--spacing-fixed-10)_theme(--spacing-fixed-8)_0] pt-fixed-8 [border-top:theme(--spacing-fixed-1)_solid_var(--border)] text-muted-foreground [font-size:var(--text-xs)]">{t(`${shown.size} Funktionen an`, `${shown.size} features on`)}</p>
      </div>
    </aside>
  );
}

// After creating with an invitation link: the link once more to copy (it
// stays listed under Settings → Mitglieder → Einladungslinks).
function CreatedView({ link, onDone }: { link: string; onDone: () => void }) {
  const t = useT();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      showToast({ text: t("Einladungslink kopiert.", "Invitation link copied.") });
    } catch {
      /* the field stays selectable */
    }
  };
  return (
    <div className="wizard-created display-grid gap-fixed-12">
      <p>
        <CheckCircle size={20} weight="fill" aria-hidden /> {t("Der Arbeitsbereich ist da.", "The workspace is ready.")}
      </p>
      <label>
        {t("Einladungslink", "Invite link")}
        <input readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">{t("Wer den Link hat, kann beitreten, solange er gilt. Teile ihn nur mit Personen, die dazugehören sollen.", "Whoever has the link can join while it is valid. Share it only with people who should belong.")}</p>
      <div className="modal-actions">
        <button type="button" className="button" onClick={copy}>
          <Copy size={15} aria-hidden /> {t("Kopieren", "Copy")}
        </button>
        <button type="button" className="button primary" autoFocus onClick={onDone}>
          {t("Fertig", "Done")}
        </button>
      </div>
    </div>
  );
}
