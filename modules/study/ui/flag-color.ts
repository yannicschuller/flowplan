// The colour of a flag (1–4) wherever a card shows it: focus mode, the
// card menu, the card list and the card info (were .study-flag.flag-1…4 of
// app/study.css; those classes stay as hooks).
import { FLAGS } from "@/modules/study/study-actions";

export const flagOf = (value: number | undefined) => FLAGS.find((flag) => flag === value);
export const FLAG_COLOR = { 1: "text-study-again", 2: "text-study-hard", 3: "text-study-good", 4: "text-study-easy" } satisfies Record<(typeof FLAGS)[number], string>;
