import type { Survey } from "@/modules/database-model/survey";

// A survey's colour: the utilities of modules/ui/ui/tailwind.css that set
// --survey and --survey-soft (lighter in dark mode).
export const SURVEY_ACCENTS = {
  blue: "survey-accent-blue",
  violet: "survey-accent-violet",
  green: "survey-accent-green",
  orange: "survey-accent-orange",
  rose: "survey-accent-rose",
  slate: "survey-accent-slate",
} satisfies Record<Survey["accent"], string>;
