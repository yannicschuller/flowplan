"use client";
// The building blocks as cards (#836, lib/feature-blocks.ts): one card per
// block, grouped (Schreiben, Ordnen, Planen & Team, Lernen, Teilen &
// Erweitern), each with its picture, one sentence and a switch. The same
// component serves every level of lib/feature-levels.ts:
//
//   person     Settings → Funktionen (components/settings/user/features.tsx)
//   workspace  Settings → Arbeitsbereich → Funktionen (owners switch)
//   instance   Administration → Instanz → "Funktionen dieser Instanz" and
//              "Funktionen für neue Konten"
//
// A card a level above switched off is greyed and names why ("Von der
// Administration ausgeschaltet" / "In diesem Arbeitsbereich ausgeschaltet");
// documents, databases and tasks are always on. Switching off asks first
// when something of it exists ("Du hast 3 Stapel – trotzdem ausblenden?")
// or when other blocks go along; switching on brings what the block needs.
// The picture is the gallery's still and loop (#837, lib/feature-media.ts)
// once there, the block's icon until then. No inline styles (strict CSP):
// app/feature-cards.css.
import { useId } from "react";
import {
  BookOpen,
  CalendarBlank,
  Cards,
  ChalkboardSimple,
  ChatCircleDots,
  CheckSquare,
  ClipboardText,
  FilePdf,
  FileText,
  FlowArrow,
  Globe,
  Kanban,
  Lock,
  Microphone,
  Notebook,
  Sparkle,
  SquaresFour,
  Storefront,
  Table,
  Timer,
  TreeStructure,
  type Icon,
} from "@phosphor-icons/react";
import { FEATURE_GROUPS, GROUP_TEXTS, blocksOfGroup, featureBlock, switchBlock, type BlockId, type FeatureBlock, type Text } from "@/lib/feature-blocks";
import { cardState, type FeatureLevel, type ResolvedLevels } from "@/lib/feature-levels";
import { featureMedia, featureStill, featureVideo } from "@/lib/feature-media";
import type { FeatureModule } from "@/lib/feature-modules";
import { useMotionPref } from "@/lib/motion-pref-client";
import { prefersReducedMotion } from "@/lib/motion";
import { useT } from "./i18n";
import { confirmDanger } from "./confirm-dialog";
import { Switch } from "./settings-ui";

export const FEATURE_ICONS: Record<string, Icon> = {
  BookOpen,
  CalendarBlank,
  Cards,
  ChalkboardSimple,
  ChatCircleDots,
  CheckSquare,
  ClipboardText,
  FilePdf,
  FileText,
  FlowArrow,
  Globe,
  Kanban,
  Microphone,
  Notebook,
  Sparkle,
  SquaresFour,
  Storefront,
  Table,
  Timer,
  TreeStructure,
};

type T = (de: string, en: string) => string;
export const blockText = (t: T, text: Text) => t(text.de, text.en);
export const blockLabel = (t: T, id: BlockId) => blockText(t, featureBlock(id).label);
// "3 Stapel" / "1 deck".
export function contentPhrase(t: T, block: FeatureBlock, n: number): string | null {
  if (!block.content) return null;
  return `${n} ${blockText(t, n === 1 ? block.content.one : block.content.other)}`;
}

// The picture of a block: its loop (with the still as poster) where the
// gallery made one and motion is not reduced, its still, else its icon.
export function FeatureMediaSlot({ id }: { id: BlockId }) {
  const media = featureMedia(id);
  const motion = useMotionPref();
  const Icon = FEATURE_ICONS[featureBlock(id).icon] ?? Sparkle;
  if (media?.video && motion === "normal" && !prefersReducedMotion())
    return (
      <span className="feature-card-media">
        <video src={featureVideo(id)} poster={media.still ? featureStill(id) : undefined} muted loop playsInline autoPlay preload="none" aria-hidden />
      </span>
    );
  if (media?.still)
    return (
      <span className="feature-card-media">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={featureStill(id)} alt="" loading="lazy" decoding="async" />
      </span>
    );
  return (
    <span className="feature-card-media icon" aria-hidden>
      <Icon size={30} weight="duotone" />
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
  // warning before switching off; missing: no warning.
  counts?: Partial<Record<FeatureModule, number>> | null;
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
};

export function FeatureCards({ level, off, resolved, onChange, counts, disabled, workspaceBy, hideWord = level === "person", confirmIntro }: FeatureCardsProps) {
  const t = useT();
  const toggle = async (id: FeatureModule, on: boolean) => {
    const { off: next, also } = switchBlock(off, id, on);
    if (!on) {
      const block = featureBlock(id);
      const n = counts?.[id] ?? 0;
      const have = n > 0 ? contentPhrase(t, block, n) : null;
      const label = blockLabel(t, id);
      const lines: string[] = [];
      if (have)
        lines.push(
          level === "person"
            ? t(`Du hast ${have} – „${label}“ trotzdem ausblenden?`, `You have ${have} – hide “${label}” anyway?`)
            : level === "workspace"
              ? t(`Dieser Arbeitsbereich hat ${have} – „${label}“ trotzdem ausschalten?`, `This workspace has ${have} – switch “${label}” off anyway?`)
              : t(`Auf dieser Instanz gibt es ${have} – „${label}“ trotzdem ausschalten?`, `This instance has ${have} – switch “${label}” off anyway?`),
        );
      if (also.length) {
        const names = also.map((m) => `„${blockLabel(t, m)}“`).join(", "),
          namesEn = also.map((m) => `“${blockLabel(t, m)}”`).join(", ");
        lines.push(t(`Damit geht auch: ${names}.`, `This also takes: ${namesEn}.`));
      }
      const intro = confirmIntro?.(id);
      if (intro) lines.unshift(intro);
      if (lines.length) {
        if (!have && !intro) lines.unshift(hideWord ? t(`„${label}“ ausblenden?`, `Hide “${label}”?`) : t(`„${label}“ ausschalten?`, `Switch “${label}” off?`));
        const ok = await confirmDanger(lines.join(" "), hideWord ? t("Ausblenden", "Hide") : t("Ausschalten", "Switch off"));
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
              <FeatureCard key={block.id} level={level} block={block} resolved={resolved} disabled={disabled} workspaceBy={workspaceBy} onToggle={toggle} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function FeatureCard({
  level,
  block,
  resolved,
  disabled,
  workspaceBy,
  onToggle,
}: {
  level: FeatureLevel;
  block: FeatureBlock;
  resolved: ResolvedLevels;
  disabled?: boolean;
  workspaceBy?: string | null;
  onToggle: (id: FeatureModule, on: boolean) => void;
}) {
  const t = useT();
  const descId = useId();
  const state = cardState(level, resolved, block.id);
  // On here: off at no level the caller resolved – this one's own list
  // (with what needs a switched-off block) and the ones above it.
  const on = state.on;
  const reason = state.fixed
    ? t("Immer an", "Always on")
    : state.lockedBy === "instance"
      ? t("Von der Administration ausgeschaltet", "Switched off by the administration")
      : state.lockedBy === "workspace"
        ? workspaceBy
          ? t(`In diesem Arbeitsbereich ausgeschaltet (${workspaceBy})`, `Switched off in this workspace (${workspaceBy})`)
          : t("In diesem Arbeitsbereich ausgeschaltet", "Switched off in this workspace")
        : null;
  const label = blockText(t, block.label);
  return (
    <li className={`feature-card${on ? "" : " off"}${state.lockedBy ? " locked" : ""}${state.fixed ? " fixed" : ""}`} data-block={block.id}>
      <FeatureMediaSlot id={block.id} />
      <div className="feature-card-body">
        <div className="feature-card-head">
          <strong>{label}</strong>
          {state.fixed ? null : (
            <Switch
              checked={on}
              label={label}
              describedBy={descId}
              disabled={disabled || !!state.lockedBy}
              onChange={(next) => onToggle(block.id as FeatureModule, next)}
            />
          )}
        </div>
        <p id={descId}>{blockText(t, block.description)}</p>
        {reason && (
          <p className="feature-card-reason">
            {state.lockedBy && <Lock size={13} aria-hidden />}
            {reason}
          </p>
        )}
      </div>
    </li>
  );
}
