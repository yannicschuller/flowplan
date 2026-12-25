"use client";
// Back and forward at the top left (#125): two arrows next to the sidebar
// button (on phones only back, #647). A click goes one place back or
// forward (modules/settings-kit/history-nav.ts); a right click, a long press or the context
// menu key (Down too) lists places to jump to: forward the places ahead,
// back the places visited in this tab, the most recent first and the
// current one marked (#647) – back or forward through the history where it
// can, otherwise as a new step. Disabled where there is nothing to go to.
import { useSubscription } from "@/modules/ui/ui/effects";
import { createContext, useContext, useEffectEvent, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { useMedia } from "@/modules/ui/ui/use-media";
import { SHEET_MEDIA } from "@/modules/ui/sheet-media";
import { ArrowLeft, ArrowRight, Check } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { goToRecent, goToStep, historySteps, NO_STEPS, recentList, recentPlaces, rememberTitle, subscribeHistory, type RecentPlace, type Step } from "@/modules/settings-kit/history-nav";

export type StepLook = { title: string; detail?: string; icon: ReactNode; remember?: { title: string; icon?: string } };
// Back to a place of the screen's own choosing, named beside the arrow (the
// settings on phones, modules/settings-kit/ui/settings-back.tsx).
export type HistoryBack = { title: string; go: () => void };
const LONG_PRESS_MS = 450;
// Phones: the named back arrow (the settings' one way back) shows its
// place's name beside the arrow, cut short with an ellipsis; the 44 px
// target of app/mobile-ux.css stays its least width. Its width and end
// padding win over that rule's (`.topbar .history-button[data-direction]`),
// or the name spills over the sidebar button and covers half of it.
const NAMED_ON_PHONES = "max-phone:inline-flex max-phone:items-center max-phone:gap-1.5 max-phone:w-auto! max-phone:min-w-11 max-phone:max-w-[min(15rem,60vw)] max-phone:pe-2.5! max-phone:text-base max-phone:font-medium max-phone:[&>svg]:flex-none";
// How a place reads (modules/app-shell/ui/workspace-app.tsx describeStep), for parts
// of the page that name one – "Zurück zu …" in a record (#1200).
const StepDescribeContext = createContext<((hash: string) => StepLook) | null>(null);
export const StepDescribeProvider = StepDescribeContext.Provider;
export const useDescribeStep = () => useContext(StepDescribeContext);

export function useHistorySteps() {
  return useSyncExternalStore(subscribeHistory, historySteps, () => NO_STEPS);
}
const NO_PLACES: readonly string[] = [];
export function useRecentPlaces() {
  return useSyncExternalStore(subscribeHistory, recentPlaces, () => NO_PLACES);
}

function HistoryButton({
  direction,
  steps,
  places,
  hint,
  describe,
  named,
}: {
  direction: "back" | "forward";
  steps: Step[];
  // Back: the recently visited places for the list (#647).
  places?: RecentPlace[];
  hint: string;
  describe: (hash: string) => StepLook;
  named?: HistoryBack;
}) {
  const t = useT();
  const sheet = useMedia(SHEET_MEDIA);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const press = useRef<{ timer: number; opened: boolean } | null>(null);
  // Nothing to go to by a click; the list may still have places (visited
  // before a reload, or dropped from the history by a new step): then the
  // arrow only looks disabled and still opens its list.
  const noStep = !named && steps.length === 0;
  const listed = places ? places.some((p) => !p.current) : !noStep;
  const disabled = noStep && !listed;
  const label = named ? t(`Zurück zu „${named.title}“`, `Back to “${named.title}”`) : direction === "back" ? t("Zurück", "Back") : t("Vorwärts", "Forward");
  const [disabledSeen, setDisabledSeen] = useState(disabled);
  if (disabledSeen !== disabled) {
    setDisabledSeen(disabled);
    if (disabled) setOpen(false);
  }
  const go = () => {
    if (named) named.go();
    else if (steps[0]) goToStep(steps[0]);
  };
  const endPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
  };
  return (
    <Dropdown.Root open={open} onOpenChange={setOpen}>
      <Dropdown.Trigger asChild disabled={disabled}>
        <button
          ref={button}
          type="button"
          className={`icon-button history-button [user-select:none] touch-manipulation${named ? ` named ${NAMED_ON_PHONES}` : ""}`}
          data-direction={direction}
          aria-label={label}
          title={`${label}${hint ? ` (${hint})` : ""}`}
          disabled={disabled}
          aria-disabled={noStep && !disabled ? true : undefined}
          // The menu's trigger opens on pointer down; here a press goes, a
          // long press (or a right click) lists the places.
          onPointerDown={(e) => {
            e.preventDefault();
            if (e.button !== 0 || disabled) return;
            endPress();
            const state = { timer: 0, opened: false };
            state.timer = window.setTimeout(() => {
              state.opened = true;
              setOpen(true);
            }, LONG_PRESS_MS);
            press.current = state;
          }}
          onPointerUp={endPress}
          onPointerLeave={endPress}
          onPointerCancel={endPress}
          onClick={(e) => {
            e.preventDefault();
            if (press.current?.opened) {
              press.current = null;
              return;
            }
            press.current = null;
            go();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            endPress();
            if (!disabled) setOpen(true);
          }}
          onKeyDown={(e) => {
            // Enter and Space go; ↓ opens the list (the menu's own key), as
            // do the context menu key and Shift+F10.
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              if (!e.repeat) go();
            } else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
              e.preventDefault();
              if (!disabled) setOpen(true);
            }
          }}
          onKeyUp={(e) => {
            if (e.key === " ") e.preventDefault();
          }}
        >
          {direction === "back" ? <ArrowLeft size={17} aria-hidden="true" /> : <ArrowRight size={17} aria-hidden="true" />}
          {named && <span className="max-phone:truncate">{named.title}</span>}
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent
          collisionPadding={safeCollisionPadding()}
          className="dropdown history-list"
          align="start"
          sideOffset={4}
          aria-label={places ? t("Zuletzt besucht", "Recently visited") : t("Seiten vorwärts", "Pages forward")}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (button.current && !button.current.disabled) button.current.focus({ preventScroll: true });
          }}
        >
          {/* On phones the sheet's heading says it (modules/ui/ui/menu-sheet.tsx). */}
          {places && !sheet && (
            <Dropdown.Label className="menu-label history-list-label" aria-hidden="true">
              {t("Zuletzt besucht", "Recently visited")}
            </Dropdown.Label>
          )}
          {places
            ? places.map((place) => {
                const look = describe(place.hash);
                return (
                  <Dropdown.Item
                    key={place.hash}
                    className="dropdown-item history-item"
                    data-current={place.current ? "" : undefined}
                    aria-current={place.current ? "page" : undefined}
                    onSelect={() => goToRecent(place)}
                  >
                    <span className="history-item-icon inline-flex shrink-0 w-fixed-16 justify-center">{look.icon}</span>
                    <span className="history-item-title min-w-[0] overflow-hidden text-ellipsis whitespace-nowrap">{look.title}</span>
                    {look.detail && <small className="history-item-detail ms-auto ps-fixed-10 text-muted-foreground [font-size:var(--text-sm)] whitespace-nowrap overflow-hidden text-ellipsis max-w-[45%]">{look.detail}</small>}
                    {place.current && (
                      <span className="history-item-current inline-flex shrink-0 ps-fixed-8 text-primary" title={t("Aktuelle Seite", "Current page")}>
                        <Check size={14} aria-hidden="true" />
                      </span>
                    )}
                  </Dropdown.Item>
                );
              })
            : steps.map((step) => {
                const look = describe(step.hash);
                return (
                  <Dropdown.Item key={step.key} className="dropdown-item history-item" onSelect={() => goToStep(step)}>
                    <span className="history-item-icon inline-flex shrink-0 w-fixed-16 justify-center">{look.icon}</span>
                    <span className="history-item-title min-w-[0] overflow-hidden text-ellipsis whitespace-nowrap">{look.title}</span>
                    {look.detail && <small className="history-item-detail ms-auto ps-fixed-10 text-muted-foreground [font-size:var(--text-sm)] whitespace-nowrap overflow-hidden text-ellipsis max-w-[45%]">{look.detail}</small>}
                  </Dropdown.Item>
                );
              })}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

export function HistoryButtons({
  backHint,
  forwardHint,
  describe,
  named,
}: {
  backHint: string;
  forwardHint: string;
  describe: (hash: string) => StepLook;
  named?: HistoryBack;
}) {
  const t = useT();
  const steps = useHistorySteps();
  const recent = useRecentPlaces();
  const places = recentList(recent, steps);
  // The title of the place, for the lists later on (a record's title is only
  // known while it is open; pages of another workspace after a switch).
  const describePlace = useEffectEvent(describe);
  const here = steps.current;
  useSubscription(() => {
    if (!here) return () => {};
    const keep = () => {
      const look = describePlace(here);
      if (look.remember) rememberTitle(here, look.remember);
    };
    const timers = [400, 2000].map((ms) => window.setTimeout(keep, ms));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [here]);
  return (
    <span className="history-nav" role="group" aria-label={t("Verlauf", "History")}>
      <HistoryButton direction="back" steps={steps.back} places={places} hint={backHint} describe={describe} named={named} />
      <HistoryButton direction="forward" steps={steps.forward} hint={forwardHint} describe={describe} />
    </span>
  );
}
