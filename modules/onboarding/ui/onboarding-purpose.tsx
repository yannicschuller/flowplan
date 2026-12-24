"use client";
// The introduction's one question (modules/onboarding/ui/onboarding.tsx): what
// the person mainly uses K-Note for, one row per answer with what it adds.
import { Check, type Icon } from "@phosphor-icons/react";
import { ONBOARDING_GOALS, type OnboardingGoal } from "@/modules/settings-kit/getting-started-items";

export function PurposeChoice({
  value,
  goals,
  describe,
  labelledBy,
  onChange,
}: {
  value: OnboardingGoal | null;
  goals: Record<OnboardingGoal, { icon: Icon; title: string }>;
  // The line below the title, with what the answer switches on.
  describe: (goal: OnboardingGoal) => string;
  labelledBy: string;
  onChange: (goal: OnboardingGoal) => void;
}) {
  return (
    <div className="display-grid mt-3 gap-0.5" role="radiogroup" aria-labelledby={labelledBy}>
      {ONBOARDING_GOALS.map((goal) => {
        const { icon: Glyph, title } = goals[goal];
        const chosen = value === goal;
        return (
          <label
            key={goal}
            className="relative m-0 flex min-h-11 cursor-pointer flex-row items-center justify-start gap-3 rounded-control px-2.5 py-2 text-foreground hover-hover:hover:bg-hover has-[input:checked]:bg-blue-light has-[input:focus-visible]:outline-2 has-[input:focus-visible]:-outline-offset-2 has-[input:focus-visible]:outline-primary"
          >
            {/* The radio covers its row: a click anywhere chooses it. */}
            <input
              type="radio"
              name="onboarding-goal"
              className="absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0"
              aria-label={title}
              aria-describedby={`onboarding-goal-${goal}`}
              checked={chosen}
              onChange={() => onChange(goal)}
            />
            <Glyph size={20} aria-hidden className={chosen ? "flex-none text-primary" : "flex-none text-secondary-text"} />
            <span className="min-w-0 flex-1">
              <strong className="font-semibold">{title}</strong>
              <small id={`onboarding-goal-${goal}`} className="block font-normal text-secondary-text">
                {describe(goal)}
              </small>
            </span>
            {chosen && <Check size={16} weight="bold" aria-hidden className="flex-none text-primary" />}
          </label>
        );
      })}
    </div>
  );
}
