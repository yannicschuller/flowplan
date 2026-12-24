"use client";
// The building blocks as a compact list (#836, modules/feature-modules/feature-blocks.ts): one
// row per block, grouped (Schreiben, Ordnen, Planen & Team, Lernen, Teilen &
// Erweitern), each with its icon, name, one sentence and a switch; a click
// on the row (or its arrow button) opens the block's picture below it. The
// same component serves every level of modules/feature-modules/feature-levels.ts:
//
//   person     Settings → Funktionen (modules/settings/ui/user/features.tsx)
//   workspace  Settings → Arbeitsbereich → Funktionen (owners switch)
//   instance   Administration → Instanz → "Funktionen dieser Instanz" and
//              "Funktionen für neue Konten"
//
// A card a level above switched off is greyed and names why ("Von der
// Administration ausgeschaltet" / "In diesem Arbeitsbereich ausgeschaltet");
// documents, databases and tasks are always on. Switching off asks first
// when something of it exists ("Du hast 3 Stapel – trotzdem ausblenden?")
// or when other blocks go along; switching on brings what the block needs.
// The picture is the demo's still, drawn (and loaded) only once the row is
// opened; its loop plays while the row is hovered or focused, or after a
// tap (#837, modules/feature-modules/feature-media.ts); a block without pictures has nothing to
// open. No inline styles (strict CSP): app/feature-cards.css.
import { useEffectEvent, useId, useRef, useState, useMemo } from "react";
import { useHydrated } from "@tanstack/react-router";
import { z } from "zod";
import { useSubscription } from "@/modules/ui/ui/effects";
import type { setOwnSettingsLevel } from "@/modules/settings-kit/settings-level-client";
import {
  BookOpen,
  CalendarBlank,
  Cards,
  CalendarCheck,
  CalendarPlus,
  ChalkboardSimple,
  ChatCircleDots,
  ChatsCircle,
  CheckSquare,
  ClipboardText,
  EnvelopeSimple,
  FilePdf,
  FileText,
  FlowArrow,
  FolderSimple,
  Globe,
  Kanban,
  CaretDown,
  Lock,
  Microphone,
  Notebook,
  PhoneCall,
  UserCirclePlus,
  Sparkle,
  SquaresFour,
  Storefront,
  Table,
  Timer,
  TreeStructure,
  type Icon,
} from "@phosphor-icons/react";
import { FEATURE_GROUPS, GROUP_TEXTS, blocksOfGroup, featureBlock, switchBlock, type BlockId, type FeatureBlock } from "@/modules/feature-modules/feature-blocks";
import { blockLabel, blockText } from "@/modules/feature-modules/feature-block-texts";
import { cardState, type FeatureLevel, type ResolvedLevels } from "@/modules/feature-modules/feature-levels";
import { featureMedia, featureStill, featureVideo, mediaLocaleOf } from "@/modules/feature-modules/feature-media";
import type { MotionPref } from "@/modules/shared/motion-pref";
import { isFeatureModule, type FeatureModule } from "@/modules/instance/feature-modules";
import { useMotionPref } from "@/modules/ui/motion-pref-client";
import { prefersReducedMotion } from "@/modules/ui/motion";
import { useDarkTheme } from "@/modules/ui/dark-theme";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { confirmAsk, confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { Switch } from "@/modules/ui/ui/form-primitives";

interface FeatureIcons {
  [name: string]: Icon;
}
export const FEATURE_ICONS: FeatureIcons = {
  BookOpen,
  CalendarBlank,
  Cards,
  CalendarCheck,
  CalendarPlus,
  ChalkboardSimple,
  ChatCircleDots,
  ChatsCircle,
  CheckSquare,
  ClipboardText,
  EnvelopeSimple,
  FilePdf,
  FileText,
  FlowArrow,
  FolderSimple,
  Globe,
  Kanban,
  Microphone,
  Notebook,
  PhoneCall,
  UserCirclePlus,
  Sparkle,
  SquaresFour,
  Storefront,
  Table,
  Timer,
  TreeStructure,
};

type T = (de: string, en: string) => string;
// Kept small and apart (modules/feature-modules/feature-block-texts.ts) for the code every page loads.
export { blockLabel, blockText };
// "3 Stapel" / "1 deck".
export function contentPhrase(t: T, block: FeatureBlock, n: number): string | null {
  if (!block.content) return null;
  return `${n} ${blockText(t, n === 1 ? block.content.one : block.content.other)}`;
}

// The warning before switching off what has content ("Auf dieser Instanz
// gibt es 3 Stapel – „Lernkarten“ trotzdem ausschalten?"): `have` the phrase
// above, `label` the block's name – or several, joined, from the feature
// assistant (#838). Hiding for oneself asks nothing of the kind: it deletes
// nothing and is one click away, and the count was mostly sample content.
export function contentWarning(t: T, level: Exclude<FeatureLevel, "person">, have: string, label: string): string {
  return level === "workspace"
    ? t(`Dieser Arbeitsbereich hat ${have} – „${label}“ trotzdem ausschalten?`, `This workspace has ${have} – switch “${label}” off anyway?`)
    : t(`Auf dieser Instanz gibt es ${have} – „${label}“ trotzdem ausschalten?`, `This instance has ${have} – switch “${label}” off anyway?`);
}

// Bound the entire mutation, including the bootstrap refresh it awaits.
const FEATURE_COUNTS_TIMEOUT_MS = 5_000;

// null while the requested scope is loading. A failed or timed-out count allows
// switching off, with a question that makes no claim about the amount.
type ContentCounts = Partial<Record<FeatureModule, number>> & { unavailable?: true };
type Mutate = Parameters<typeof setOwnSettingsLevel>[0];
export function useFeatureCounts(mutate: Mutate, body: Parameters<Mutate>[0] | null) {
  const [result, setResult] = useState<{ key: string; counts: ContentCounts } | null>(null);
  const key = body ? JSON.stringify(body) : "";
  // The latest mutate without asking again when only its identity changed
  // (the introduction passes a new function on every render).
  const send = useEffectEvent((scope: Parameters<Mutate>[0], finish: (counts?: ContentCounts) => void) => {
    mutate({ action: "features.counts", ...scope })
      .then((reply) => {
        const counts = z.util.isObject(reply) ? reply.counts : undefined;
        if (counts == null) return finish();
        finish(z.util.isObject(counts) ? counts : {});
      })
      .catch(() => finish());
  });
  if (result && result.key !== key) setResult(null);
  useSubscription(() => {
    if (!key) return () => {};
    let live = true;
    const timer = setTimeout(() => finish(), FEATURE_COUNTS_TIMEOUT_MS);
    const cancel = () => {
      live = false;
      clearTimeout(timer);
    };
    const finish = (counts?: ContentCounts) => {
      if (!live) return;
      cancel();
      setResult({ key, counts: counts ?? { unavailable: true } });
    };
    send(JSON.parse(key), finish);
    return cancel;
  }, [key]);
  return result?.key === key ? result.counts : null;
}

// Whether this browser should get only the still (#837): reduced motion
// (the person's "Animationen" or the system's), Save-Data or a slow
// connection, or no WebM/VP9 (older Safari).
type NetworkInformation = { saveData?: boolean; effectiveType?: string };
export function stillOnly(motion: MotionPref): boolean {
  if (motion !== "normal" || prefersReducedMotion()) return true;
  if (!globalThis.navigator || !globalThis.document) return true;
  const browser: Navigator & { connection?: NetworkInformation } = navigator;
  const { connection } = browser;
  if (connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType ?? "")) return true;
  return !document.createElement("video").canPlayType('video/webm; codecs="vp9"');
}

// The picture of a block (#837, modules/feature-modules/feature-media.ts): the still of the
// card's language and colour scheme (German or English; the other languages
// show the English ones), with the alt text of the block's sentence. Its
// loop starts only while `active` – the card hovered or focused (desktop),
// or the picture tapped (touch) – muted, inline, looped, and stops when the
// card leaves the screen. The video element is made at the first start
// (nothing loads before) and lies over the still until it plays. Reduced
// motion, Save-Data, a slow connection or no WebM: the still only. A block
// without pictures shows its icon.
export function FeatureMediaSlot({ id, active = false, onTap }: { id: BlockId; active?: boolean; onTap?: () => void }) {
  const t = useT();
  const media = featureMedia(id);
  const motion = useMotionPref();
  const locale = mediaLocaleOf(useLocale());
  const theme = useDarkTheme() ? "dark" : "light";
  const block = featureBlock(id);
  const Icon = FEATURE_ICONS[block.icon] ?? Sparkle;
  const frame = useRef<HTMLSpanElement>(null);
  const [onScreen, setOnScreen] = useState(true);
  const [started, setStarted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState<MotionPref | null>(null);
  const lastPointer = useRef("");
  // Read in the browser only: the server renders the still.
  const hydrated = useHydrated();
  const available = useMemo(() => hydrated && !!media?.video && !stillOnly(motion), [hydrated, media?.video, motion]);
  if (failed !== null && (failed !== motion || !media?.video)) setFailed(null);
  const canMove = available && failed === null;
  const run = active && canMove && onScreen;
  if (run && !started) setStarted(true);
  useSubscription(() => {
    const el = frame.current;
    if (!el || !started || !globalThis.IntersectionObserver) return () => {};
    const observer = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting));
    observer.observe(el);
    return () => observer.disconnect();
  }, [started]);
  const video = (el: HTMLVideoElement | null) => {
    if (!el) return;
    el.muted = true;
    if (run) el.play().catch(() => setPlaying(false));
    else el.pause();
  };
  if (!media?.still)
    return (
      <span className="feature-card-media icon" aria-hidden>
        <Icon size={30} weight="duotone" />
      </span>
    );
  const tappable = canMove && !!onTap;
  return (
    <span
      ref={frame}
      className={`feature-card-media${playing && run ? " playing" : ""}`}
      data-media={run ? "running" : "still"}
      onPointerDown={tappable ? (e) => (lastPointer.current = e.pointerType) : undefined}
      onClick={tappable ? () => lastPointer.current === "touch" && onTap!() : undefined}
    >
      <img src={featureStill(id, locale, theme)} alt={blockText(t, block.description)} width={640} height={400} loading="lazy" decoding="async" />
      {started && (
        <video
          ref={video}
          src={featureVideo(id, locale, theme)}
          muted
          loop
          playsInline
          disablePictureInPicture
          preload="auto"
          aria-hidden
          onPlaying={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onError={() => setFailed(motion)}
        />
      )}
    </span>
  );
}

export type FeatureCardsProps = {
  level: FeatureLevel;
  // This level's own list of switched-off blocks (what the switches show).
  off: readonly FeatureModule[];
  // All levels as they apply here, for the cards a level above switched off.
  resolved: ResolvedLevels;
  onChange: (next: FeatureModule[]) => void;
  // What exists of each block at this level (features.counts), for the
  // warning before switching off. Drafts omit counts entirely.
  counts?: ContentCounts | null;
  // Read-only (a member's view of the workspace's switches, while loading).
  disabled?: boolean;
  // Who switched the workspace's blocks off, for "In diesem Arbeitsbereich
  // ausgeschaltet (Anna)".
  workspaceBy?: string | null;
  // The verb of the switch: "ausblenden" for a person, "ausschalten" else.
  hideWord?: boolean;
  // A first sentence before switching a block off (the instance says what
  // off means for everyone); with it the switch always asks.
  confirmIntro?: (id: FeatureModule) => string;
  // Why the feature assistant (#838) proposes a card on or off ("Weil du
  // „Lernen“ gewählt hast: Lernkarten an"); `ai`: the AI's reason, marked
  // "Vorschlag der KI".
  notes?: Partial<Record<BlockId, CardNote[]>>;
};
export type CardNote = { text: string; ai?: boolean };

export function FeatureCards({ level, off, resolved, onChange, counts, disabled, workspaceBy, hideWord = level === "person", confirmIntro, notes }: FeatureCardsProps) {
  const t = useT();
  const toggle = async (id: FeatureModule, on: boolean) => {
    const { off: next, also } = switchBlock(off, id, on);
    if (!on) {
      const n = counts?.[id] ?? 0;
      const have = n > 0 ? contentPhrase(t, featureBlock(id), n) : null;
      const label = blockLabel(t, id);
      const lines: string[] = [];
      if (have && level !== "person") lines.push(contentWarning(t, level, have, label));
      if (also.length) {
        const names = also.map((m) => `„${blockLabel(t, m)}“`).join(", "),
          namesEn = also.map((m) => `“${blockLabel(t, m)}”`).join(", ");
        lines.push(t(`Damit geht auch: ${names}.`, `This also takes: ${namesEn}.`));
      }
      const intro = confirmIntro?.(id);
      if (intro) lines.unshift(intro);
      if (lines.length || (counts?.unavailable && featureBlock(id).content)) {
        if (!intro && (!have || level === "person")) lines.unshift(hideWord ? t(`„${label}“ ausblenden?`, `Hide “${label}”?`) : t(`„${label}“ ausschalten?`, `Switch “${label}” off?`));
        // Hiding deletes nothing: never the red question.
        const ok = await (hideWord ? confirmAsk : confirmDanger)(lines.join(" "), hideWord ? t("Ausblenden", "Hide") : t("Ausschalten", "Switch off"));
        if (!ok) return;
      }
    }
    onChange(next);
  };
  return (
    <div className="feature-groups">
      {FEATURE_GROUPS.map((group) => (
        <section key={group} className="feature-group" aria-labelledby={`feature-group-${level}-${group}`}>
          <header>
            <h3 id={`feature-group-${level}-${group}`}>{blockText(t, GROUP_TEXTS[group].title)}</h3>
            <p>{blockText(t, GROUP_TEXTS[group].description)}</p>
          </header>
          <ul className="feature-cards">
            {blocksOfGroup(group).map((block) => (
              <FeatureCard key={block.id} level={level} block={block} resolved={resolved} disabled={disabled} loadingCounts={counts === null} workspaceBy={workspaceBy} onToggle={toggle} notes={notes?.[block.id]} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

// One block as a row: icon, name, sentence, notes and why it is locked on
// the left, the switch and – with a picture – the arrow that opens it on
// the right. The whole row opens the picture too (a click on the switch
// does not).
function FeatureCard({
  level,
  block,
  resolved,
  disabled,
  loadingCounts,
  workspaceBy,
  onToggle,
  notes,
}: {
  level: FeatureLevel;
  block: FeatureBlock;
  resolved: ResolvedLevels;
  disabled?: boolean;
  loadingCounts: boolean;
  workspaceBy?: string | null;
  onToggle: (id: FeatureModule, on: boolean) => void;
  notes?: CardNote[];
}) {
  const t = useT();
  const descId = useId();
  const previewId = useId();
  const state = cardState(level, resolved, block.id);
  // On here: off at no level the caller resolved – this one's own list
  // (with what needs a switched-off block) and the ones above it.
  const on = state.on;
  // Why the switch is locked; "Immer an" stands in the switch's place.
  const reason = state.fixed
    ? null
    : state.lockedBy === "instance"
      ? t("Von der Administration ausgeschaltet", "Switched off by the administration")
      : state.lockedBy === "workspace"
        ? workspaceBy
          ? t(`In diesem Arbeitsbereich ausgeschaltet (${workspaceBy})`, `Switched off in this workspace (${workspaceBy})`)
          : t("In diesem Arbeitsbereich ausgeschaltet", "Switched off in this workspace")
        : null;
  const label = blockText(t, block.label);
  const Icon = FEATURE_ICONS[block.icon] ?? Sparkle;
  // Only a block with pictures opens.
  const canOpen = !!featureMedia(block.id)?.still;
  const [open, setOpen] = useState(false);
  // The loop plays while a mouse is over the row or something in it has
  // the focus, or after a tap on the picture until the next.
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [tapped, setTapped] = useState(false);
  const preview = open ? t(`Vorschau von „${label}“ ausblenden`, `Hide the preview of “${label}”`) : t(`Vorschau von „${label}“ zeigen`, `Show the preview of “${label}”`);
  return (
    <li
      className={`feature-card overflow-hidden${on ? "" : " off"}${state.lockedBy ? " locked" : ""}${state.fixed ? " fixed" : ""}${open ? " open" : ""}`}
      data-block={block.id}
      onPointerEnter={(e) => e.pointerType !== "touch" && setHovered(true)}
      onPointerLeave={(e) => e.pointerType !== "touch" && setHovered(false)}
      // Focus on the row's controls – not a tap on the picture.
      onFocus={(e) => !e.target.closest(".feature-card-media") && setFocused(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setFocused(false)}
    >
      <div
        className={`feature-card-row display-grid grid-cols-[auto_minmax(0,_1fr)_auto] min-h-fixed-48${canOpen ? " openable" : ""}`}
        onClick={canOpen ? (e) => e.target instanceof Element && !e.target.closest("button, a, input, label") && setOpen((v) => !v) : undefined}
      >
        <span className="feature-card-icon display-grid place-items-center w-fixed-32 h-fixed-32 rounded-[theme(--spacing-fixed-8)]" aria-hidden>
          <Icon size={20} weight="duotone" />
        </span>
        <div className="feature-card-body [align-content:start] gap-fixed-1 min-w-[0]">
          <strong>{label}</strong>
          <p id={descId}>{blockText(t, block.description)}</p>
          {!!notes?.length && (
            <ul className="feature-card-notes display-grid gap-fixed-3 m-[theme(--spacing-fixed-4)_0_0] p-[0] [list-style:none] [font-size:var(--text-sm-plus)] [line-height:1.4]">
              {notes.map((note, i) => (
                <li key={i} data-ai={note.ai || undefined}>
                  {note.ai && <span className="feature-card-ai inline-flex items-center gap-fixed-4 mr-fixed-6 p-[theme(--spacing-fixed-1)_theme(--spacing-fixed-7)] rounded-control [background:color-mix(in_srgb,_var(--blue)_14%,_transparent)] text-primary [font-size:var(--text-sm)] [font-weight:600] whitespace-nowrap">{t("Vorschlag der KI", "Suggested by AI")}</span>}
                  {note.text}
                </li>
              ))}
            </ul>
          )}
          {reason && (
            <p className="feature-card-reason">
              {state.lockedBy && <Lock size={13} aria-hidden />}
              {reason}
            </p>
          )}
        </div>
        <div className="feature-card-controls flex items-center gap-[0] min-h-fixed-40">
          {state.fixed ? (
            <span className="feature-card-fixed p-[0_theme(--spacing-fixed-4)] text-primary [font-size:var(--text-sm)] [font-weight:550] whitespace-nowrap">{t("Immer an", "Always on")}</span>
          ) : (
            <Switch
              checked={on}
              label={label}
              describedBy={descId}
              disabled={disabled || !!state.lockedBy || (loadingCounts && on && !!block.content)}
              onChange={(next) => isFeatureModule(block.id) && onToggle(block.id, next)}
            />
          )}
          {canOpen && (
            <button
              type="button"
              className="feature-card-more display-grid place-items-center w-fixed-40 h-fixed-40 p-[0]"
              aria-expanded={open}
              aria-controls={open ? previewId : undefined}
              aria-label={preview}
              title={preview}
              onClick={() => setOpen((v) => !v)}
            >
              <CaretDown size={16} aria-hidden />
            </button>
          )}
        </div>
      </div>
      {open && (
        <div className="feature-card-preview p-[0_theme(--spacing-fixed-10)_theme(--spacing-fixed-10)]" id={previewId}>
          <FeatureMediaSlot id={block.id} active={hovered || focused || tapped} onTap={() => setTapped((v) => !v)} />
        </div>
      )}
    </li>
  );
}
