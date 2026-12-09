"use client";
// "Arbeitsbereich erstellen" as a configurator: a name is enough ("Erstellen"
// creates right away, exactly as the small dialog did before); "Weiter
// einrichten" goes through five steps –
//
//   1 Name      the name; Enter creates
//   2 Zweck     Team, Projekt, Wissensbasis, Privat or Leer (the default):
//               each pre-fills the steps after it (lib/workspace-presets.ts)
//   3 Funktionen  the building blocks as the compact cards of Settings →
//               Arbeitsbereich → Funktionen (components/feature-cards.tsx),
//               with the feature assistant's free text "Beschreib kurz …"
//               where AI is on (lib/ai/feature-suggest.ts)
//   4 Bereiche & Mitglieder  the starter spaces, invitations by e-mail and
//               an invitation link, each with a role
//   5 Aussehen  symbol or logo, accent colour, the workspace as a library
//               and the sidebar places it does without
//
// – with a step bar on top (a list, the current step aria-current; reached
// steps are buttons), a live preview of the new workspace's sidebar beside
// them (not on phones, where the dialog fills the screen) and "Zurück",
// "Überspringen" and "Jetzt erstellen" below. Nothing is made before
// "Erstellen" / "Jetzt erstellen": then workspace.create with the settings
// (lib/workspace-setup.ts) makes everything in one transaction – a failure
// leaves nothing behind and says why – and the new workspace opens. An
// invitation link is shown once more to copy. Escape or ✕ asks first when
// something was changed. No inline styles (strict CSP): the preview's
// accent is a custom property set from script, app/workspace-wizard.css.
import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from "react";
import {
  ArrowLeft,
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
import type { Bootstrap } from "@/lib/types";
import { aiUsable, suggestFeaturesAi } from "@/lib/ai/client";
import { mergeAiBlocks } from "@/lib/feature-assistant/apply";
import { resolveLevels } from "@/lib/feature-levels";
import type { FeatureModule } from "@/lib/feature-modules";
import { useFeatureModules } from "@/lib/feature-modules-client";
import { WORKSPACE_PLACES, type WorkspacePlace } from "@/lib/workspace-navigation";
import { blockLabel } from "@/lib/feature-block-texts";
import {
  DEFAULT_PURPOSE,
  WORKSPACE_PRESETS,
  isPlainDraft,
  presetDraft,
  shownModules,
  workspacePreset,
  type Purpose,
  type WorkspaceDraft,
} from "@/lib/workspace-presets";
import { MAX_SETUP_INVITES, MAX_SETUP_SPACES, type WorkspaceSetup } from "@/lib/workspace-setup";
import { useLocale, useT } from "./i18n";
import { Modal } from "./ui";
import { Select } from "./select";
import { Switch } from "./settings-ui";
import { confirmDanger } from "./confirm-dialog";
import { showToast } from "./toast";
import { FeatureCards, type CardNote } from "./feature-cards";
import { WorkspaceIcon, WorkspaceIconPicker } from "./workspace-icon";
import { AccentPicker } from "./settings/user/look-pickers";
import { placeTexts } from "./settings/user/workspace-library";

type T = (de: string, en: string) => string;
type Act = (b: Record<string, unknown>) => Promise<unknown>;
const STEPS = ["name", "purpose", "features", "spaces", "look"] as const;
type Step = (typeof STEPS)[number];
const PURPOSE_ICONS: Record<string, Icon> = { UsersThree, Kanban, Books, User, Square };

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
    ...(spaces.length ? { spaces } : {}),
    modulesOff: draft.off,
    ...(draft.icon ? { icon: draft.icon } : {}),
    ...(draft.accent ? { accent: draft.accent } : {}),
    library: draft.library,
    hidden: draft.hidden,
    ...(draft.inviteLink ? { inviteLink: draft.inviteLink } : {}),
    ...(draft.invites.length ? { invites: draft.invites } : {}),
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
  onCreated: (id: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const t = useT();
  const modules = useFeatureModules();
  const instanceOff = modules.off ?? [];
  const [initial] = useState(() => presetDraft(DEFAULT_PURPOSE, t, instanceOff));
  const [draft, setDraft] = useState<WorkspaceDraft>(initial);
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [created, setCreated] = useState<{ link: string } | null>(null);
  const [notes, setNotes] = useState<Partial<Record<string, CardNote[]>>>({});
  const heading = useRef<HTMLHeadingElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const first = useRef(true);
  // Changed anything: closing asks first.
  const dirty = !!draft.name.trim() || JSON.stringify({ ...draft, name: "" }) !== JSON.stringify({ ...initial, name: "" });
  // The person's own limit of workspaces (myLimits, 0: none).
  const limits = boot.myLimits;
  const full = !!limits && !limits.admin && limits.workspaces > 0 && (limits.ownedWorkspaces ?? 0) >= limits.workspaces;

  // A new step starts at its heading (step 1 at the name field).
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (step === 0) nameField.current?.focus();
    else heading.current?.focus();
  }, [step]);

  const go = (next: number) => {
    if (next < 0 || next >= STEPS.length) return;
    setStep(next);
    setReached((r) => Math.max(r, next));
  };
  const change = (patch: Partial<WorkspaceDraft>) => {
    setFailed(false);
    setDraft((d) => ({ ...d, ...patch }));
  };
  const choosePurpose = (purpose: Purpose) => {
    setFailed(false);
    setNotes({});
    setDraft((d) => presetDraft(purpose, t, instanceOff, { name: d.name, invites: d.invites, inviteLink: d.inviteLink }));
  };
  const requestClose = async () => {
    if (busy) return;
    if (created || !dirty || (await confirmDanger(t("Den neuen Arbeitsbereich verwerfen? Was du eingestellt hast, geht verloren.", "Discard the new workspace? What you set up will be lost."), t("Verwerfen", "Discard")))) onClose();
  };
  const create = async () => {
    if (busy || full) return;
    const name = draft.name.trim();
    if (!name) {
      go(0);
      nameField.current?.focus();
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      const setup = setupOf(draft, t);
      const result = (await act({ action: "workspace.create", name, ...(setup ? { setup } : {}) })) as { id?: string; inviteLink?: string } | null;
      if (!result?.id) {
        setFailed(true);
        return;
      }
      await onCreated(String(result.id));
      if (result.inviteLink) setCreated({ link: result.inviteLink });
      else onClose();
    } finally {
      setBusy(false);
    }
  };
  const current = STEPS[step];
  const title = t("Arbeitsbereich erstellen", "Create workspace");
  return (
    <Modal
      open
      title={title}
      className="workspace-wizard"
      onClose={() => void requestClose()}
      onEscapeKeyDown={(event) => {
        // A layer inside (a menu, the icon picker) closes on its own.
        if (!dirty || created) return;
        event.preventDefault();
        void requestClose();
      }}
    >
      {created ? (
        <CreatedView link={created.link} onDone={onClose} />
      ) : (
        <form
          className="wizard-form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void create();
          }}
        >
          <nav className="wizard-steps-nav" aria-label={t("Schritte", "Steps")}>
            <ol className="wizard-steps">
              {STEPS.map((s, i) => (
                <li key={s} aria-current={i === step ? "step" : undefined} data-done={i < step || undefined}>
                  <button type="button" disabled={i > reached || busy} onClick={() => go(i)}>
                    <span className="wizard-step-number" aria-hidden>
                      {i < step ? <CheckCircle size={18} weight="fill" /> : i + 1}
                    </span>
                    <span className="wizard-step-label">{stepTitle(t, s)}</span>
                    <span className="sr-only">{i === step ? t(" (aktueller Schritt)", " (current step)") : i < step ? t(" (erledigt)", " (done)") : ""}</span>
                  </button>
                </li>
              ))}
            </ol>
          </nav>
          <div className="wizard-body">
            <section className="wizard-step" aria-labelledby="wizard-step-title" data-step={current}>
              <h3 id="wizard-step-title" tabIndex={-1} ref={heading} className="wizard-step-title">
                <span className="wizard-step-count">{t(`Schritt ${step + 1} von ${STEPS.length}`, `Step ${step + 1} of ${STEPS.length}`)}</span>
                {stepTitle(t, current)}
              </h3>
              {current === "name" && <NameStep draft={draft} change={change} field={nameField} full={full} limits={limits} busy={busy} />}
              {current === "purpose" && <PurposeStep draft={draft} onChoose={choosePurpose} />}
              {current === "features" && <FeaturesStep boot={boot} draft={draft} change={change} instanceOff={instanceOff} notes={notes} setNotes={setNotes} />}
              {current === "spaces" && <SpacesStep boot={boot} draft={draft} change={change} />}
              {current === "look" && <LookStep draft={draft} change={change} />}
            </section>
            <SidebarPreview draft={draft} instanceOff={instanceOff} />
          </div>
          {failed && (
            <p className="wizard-failed" role="status">
              {t(
                "Der Arbeitsbereich wurde nicht angelegt – nichts davon ist gespeichert. Prüfe die Angabe oben und versuch es noch einmal.",
                "The workspace was not created – none of it was saved. Check the message above and try again.",
              )}
            </p>
          )}
          <div className="modal-actions wizard-actions">
            {step > 0 ? (
              <button type="button" className="button" disabled={busy} onClick={() => go(step - 1)}>
                <ArrowLeft size={15} aria-hidden /> {t("Zurück", "Back")}
              </button>
            ) : (
              <button type="button" className="button" disabled={busy} onClick={() => void requestClose()}>
                {t("Abbrechen", "Cancel")}
              </button>
            )}
            <span className="wizard-actions-gap" />
            {step > 0 && step < STEPS.length - 1 && (
              <button type="button" className="button wizard-skip" disabled={busy} onClick={() => go(step + 1)}>
                {t("Überspringen", "Skip")}
              </button>
            )}
            {step === 0 && (
              <button type="button" className="button" disabled={busy || full || !draft.name.trim()} onClick={() => go(1)}>
                {t("Weiter einrichten", "Continue setting up")}
              </button>
            )}
            {step > 0 && step < STEPS.length - 1 && (
              <button type="button" className="button" disabled={busy} onClick={() => go(step + 1)}>
                {t("Weiter", "Next")}
              </button>
            )}
            <button className="button primary" disabled={busy || full}>
              {busy ? t("Wird erstellt …", "Creating …") : step === 0 ? t("Erstellen", "Create") : t("Jetzt erstellen", "Create now")}
            </button>
          </div>
        </form>
      )}
    </Modal>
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
  const hint = useId();
  return (
    <div className="wizard-name">
      <label>
        {t("Name", "Name")}
        <input
          ref={field}
          required
          autoFocus
          maxLength={200}
          value={draft.name}
          disabled={busy}
          aria-describedby={hint}
          onChange={(e) => change({ name: e.target.value })}
          placeholder={t("z. B. Design-Team", "e.g. Design team")}
        />
      </label>
      <p id={hint} className="wizard-hint">
        {t(
          "„Erstellen“ legt ihn gleich an – mit einem Bereich, alles Weitere kannst du später in den Einstellungen ändern. „Weiter einrichten“ führt dich durch Zweck, Funktionen, Bereiche, Mitglieder und Aussehen.",
          "“Create” makes it right away – with one space; you can change everything else later in the settings. “Continue setting up” takes you through purpose, features, spaces, members and look.",
        )}
      </p>
      {full && limits && (
        <p className="wizard-limit" role="status">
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
    <fieldset className="wizard-purpose">
      <legend className="wizard-hint">
        {t("Wofür ist der Arbeitsbereich? Die Wahl füllt die nächsten Schritte vor – du kannst alles ändern.", "What is the workspace for? Your choice fills in the next steps – you can change everything.")}
      </legend>
      <div className="assistant-tiles wizard-tiles">
        {WORKSPACE_PRESETS.map((p) => {
          const on = draft.purpose === p.id;
          const Glyph = PURPOSE_ICONS[p.tile] ?? Square;
          return (
            <label key={p.id} className="assistant-tile wizard-tile" data-checked={on || undefined} data-purpose={p.id}>
              <input type="radio" name={name} value={p.id} checked={on} onChange={() => onChoose(p.id)} />
              <Glyph size={26} weight={on ? "fill" : "duotone"} aria-hidden />
              <span className="wizard-tile-text">
                <span>{t(p.label.de, p.label.en)}</span>
                <small>{t(p.description.de, p.description.en)}</small>
              </span>
              <span className="assistant-tile-check" aria-hidden>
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
  useEffect(() => () => abort.current?.abort(), []);
  const resolved = resolveLevels({ instanceOff, workspaceOff: draft.off });
  const ai = aiUsable(boot.ai, "assistant") && !boot.user.demo && !instanceOff.includes("ai");
  const ask = async () => {
    if (text.trim().length < 3 || asking) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setAsking(true);
    setError("");
    try {
      const { blocks } = await suggestFeaturesAi({ text: text.trim(), locale, audience: "person", workspaceId: boot.workspace.id }, controller.signal);
      if (controller.signal.aborted) return;
      change({ off: mergeAiBlocks(draft.off, blocks) });
      setNotes(Object.fromEntries(blocks.map((b) => [b.id, [{ text: b.reason || (b.on ? t("Einschalten", "Switch on") : t("Ausschalten", "Switch off")), ai: true }]])));
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message || t("Die KI-Anfrage ist fehlgeschlagen.", "The AI request failed."));
    } finally {
      if (abort.current === controller) setAsking(false);
    }
  };
  return (
    <div className="wizard-features">
      <p className="wizard-hint">
        {t(
          "Ausgeschaltet kann niemand in diesem Arbeitsbereich etwas davon anlegen. Du kannst das jederzeit unter Einstellungen → Arbeitsbereich → Funktionen ändern.",
          "Switched off, nobody in this workspace can create anything of it. You can change this at any time under Settings → Workspace → Features.",
        )}
      </p>
      {ai && (
        <div className="assistant-ai wizard-ai">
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
          <button type="button" className="button compact" disabled={asking || text.trim().length < 3} onClick={() => void ask()}>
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
    <section className="wizard-section" aria-labelledby="wizard-spaces">
      <h4 id="wizard-spaces">{t("Bereiche", "Spaces")}</h4>
      <p className="wizard-hint">{t("Bereiche gliedern den Arbeitsbereich, z. B. nach Team oder Thema. Der erste bekommt eine Willkommensseite.", "Spaces divide the workspace, e.g. by team or topic. The first one gets a welcome page.")}</p>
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
    <section className="wizard-section" aria-labelledby="wizard-members">
      <h4 id="wizard-members">{t("Mitglieder", "Members")}</h4>
      <p className="wizard-hint">
        {preset.members
          ? t("Lade Leute gleich mit ein – oder später unter Einstellungen → Mitglieder.", "Invite people right away – or later under Settings → Members.")
          : t("Für dich allein? Dann lass das leer. Einladen kannst du jederzeit unter Einstellungen → Mitglieder.", "Just for you? Then leave this empty. You can invite people at any time under Settings → Members.")}
      </p>
      <div className="wizard-invite">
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
        <Select aria-label={t("Rolle", "Role")} value={role} onChange={(e) => setRole(e.target.value as "editor" | "viewer")}>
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
              <span className="ws-break">{i.email}</span>
              <small>{roleName(i.role)}</small>
              <button type="button" className="icon-button" aria-label={t(`Einladung an ${i.email} entfernen`, `Remove the invitation to ${i.email}`)} onClick={() => change({ invites: draft.invites.filter((x) => x.email !== i.email) })}>
                <X size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!boot.instance?.mail && (
        <p className="wizard-hint">
          {t(
            "Diese Instanz verschickt keine E-Mails: Den Link zu jeder Einladung kopierst du danach unter Einstellungen → Mitglieder – oder du nimmst gleich einen Einladungslink.",
            "This instance sends no e-mail: copy the link of each invitation afterwards under Settings → Members – or take an invite link right away.",
          )}
        </p>
      )}
      {linksOn && (
        <div className="wizard-link">
          <label className="checkbox-label">
            <input type="checkbox" checked={!!draft.inviteLink} onChange={(e) => change({ inviteLink: e.target.checked ? { role } : null })} />
            <span>
              <LinkSimple size={14} aria-hidden /> {t("Einladungslink erstellen", "Create invite link")}
              <small>{t("Ein Link für mehrere Personen, 7 Tage gültig. Du bekommst ihn nach dem Erstellen zum Kopieren.", "One link for several people, valid for 7 days. You get it to copy after creating.")}</small>
            </span>
          </label>
          {draft.inviteLink && (
            <Select aria-label={t("Rolle über den Link", "Role through the link")} value={draft.inviteLink.role} onChange={(e) => change({ inviteLink: { role: e.target.value as "editor" | "viewer" } })}>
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
      <section className="wizard-section" aria-labelledby="wizard-look-icon">
        <h4 id="wizard-look-icon">{t("Symbol oder Logo", "Icon or logo")}</h4>
        <WorkspaceIconPicker name={draft.name.trim() || "?"} icon={draft.icon} disabled={false} save={async (icon) => change({ icon: icon || null })} />
      </section>
      <section className="wizard-section" aria-labelledby="wizard-look-accent">
        <h4 id="wizard-look-accent">{t("Akzentfarbe", "Accent colour")}</h4>
        <AccentPicker value={draft.accent} withDefault onChange={(accent) => change({ accent })} />
      </section>
      <section className="wizard-section" aria-labelledby="wizard-look-library">
        <h4 id="wizard-look-library">{t("Bibliothek & Seitenleiste", "Library & sidebar")}</h4>
        <div className="wizard-switch-row">
          <span>
            {t("Als Bibliothek anzeigen", "Show as library")}
            <small>{t("Jeder Bereich erscheint als Regal mit Büchern – gut für ein Handbuch.", "Every space appears as shelves of books – good for a handbook.")}</small>
          </span>
          <Switch checked={draft.library} label={t("Als Bibliothek anzeigen", "Show as library")} onChange={(library) => change({ library })} />
        </div>
        <fieldset className="wizard-places">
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
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    if (draft.accent) el.style.setProperty("--wizard-accent", draft.accent);
    else el.style.removeProperty("--wizard-accent");
  }, [draft.accent]);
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
    <aside className="wizard-preview" aria-label={t("Vorschau der Seitenleiste", "Preview of the sidebar")}>
      <p className="wizard-preview-caption" aria-hidden>
        {t("Vorschau", "Preview")}
      </p>
      <div className="wizard-preview-frame" ref={frame} data-accent={draft.accent ? "" : undefined}>
        <div className="wizard-preview-head">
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
        <p className="wizard-preview-section">{t("Bereiche", "Spaces")}</p>
        <ul className="wizard-preview-spaces">
          {spaces.map((s, i) => (
            <li key={`${i}-${s}`}>
              {draft.library ? <Books size={15} aria-hidden /> : <Folder size={15} aria-hidden />}
              {s}
            </li>
          ))}
        </ul>
        <p className="wizard-preview-blocks">{t(`${shown.size} Funktionen an`, `${shown.size} features on`)}</p>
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
    <div className="wizard-created">
      <p>
        <CheckCircle size={20} weight="fill" aria-hidden /> {t("Der Arbeitsbereich ist da.", "The workspace is ready.")}
      </p>
      <label>
        {t("Einladungslink", "Invite link")}
        <input readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <p className="wizard-hint">{t("Wer den Link hat, kann beitreten, solange er gilt. Teile ihn nur mit Personen, die dazugehören sollen.", "Whoever has the link can join while it is valid. Share it only with people who should belong.")}</p>
      <div className="modal-actions">
        <button type="button" className="button" onClick={() => void copy()}>
          <Copy size={15} aria-hidden /> {t("Kopieren", "Copy")}
        </button>
        <button type="button" className="button primary" autoFocus onClick={onDone}>
          {t("Fertig", "Done")}
        </button>
      </div>
    </div>
  );
}
