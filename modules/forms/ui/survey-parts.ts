// Classes shared by the survey runner, ordinary forms and their thank-you
// screen (Tailwind unit U4; the rules of app/globals.css they replace are in
// .claude/skills/sync-upstream/rewrites.json). A survey's colour is
// --survey / --survey-soft (survey-accents.ts).

// A question: the group, its title, its hint, the star of a required one.
export const QUESTION = "survey-question m-0 display-grid gap-2.5 border-none border-current p-0";
export const QUESTION_LEGEND = "mb-2 p-0 text-lg font-semibold";
export const QUESTION_DESCRIPTION = "question-description mx-0 mt-0 mb-2.25 whitespace-pre-wrap text-md text-secondary-text";
export const REQUIRED = "font-bold";
// A text field of a survey question, and the dropdown's.
export const FIELD_WIDTH = "w-full max-w-130";
export const DROPDOWN = "w-full max-w-130";
// A text block between the questions: its heading and its text.
export const SURVEY_TEXT = "mx-0 mt-0 mb-1";
export const SURVEY_TEXT_BODY = "m-0 whitespace-pre-wrap text-secondary-text";
// Choices: the list, a choice (chosen: active), its radio or box, its text.
export const CHOICES = "display-grid max-w-130 gap-1.5";
export const CHOICE =
  "flex min-h-11 cursor-pointer flex-row items-center justify-start gap-2.5 rounded-control border border-border px-3 py-2 text-left [transition:border-color_var(--motion-base),background_var(--motion-base)] [&:hover]:border-survey";
export const CHOICE_ACTIVE = "border-survey bg-survey-soft";
export const CHOICE_BOX = "m-0 h-4.5 w-4.5 flex-none accent-survey";
export const CHOICE_LABEL = "flex-1";
// The labels under a scale or slider.
export const SCALE_LABELS = "mt-1.5 flex justify-between gap-3 text-sm-plus text-muted-foreground";
// Progress over the pages, the page's title, the buttons under the page and "Page 2 of 3".
export const PROGRESS = "h-1.5 overflow-hidden rounded-[0.1875rem] bg-hover";
export const PROGRESS_BAR = "block h-full rounded-[0.1875rem] bg-survey [transition:width_0.3s_var(--ease-out,ease)] motion-reduce:[transition:none]";
export const NAV = "flex flex-wrap items-center gap-2";
export const STEP = "ml-auto text-sm-plus";
// The welcome and thank-you screens of a survey, their title, the tick.
export const WELCOME = "display-grid justify-items-start gap-3 py-3";
export const WELCOME_TITLE = "m-0 font-display [font-feature-settings:normal] text-[1.875rem] font-display-face leading-[1.15]";
export const DONE_CHECK = "display-grid h-11 w-11 place-items-center rounded-[50%] bg-survey-soft text-[1.375rem] text-survey";
// The survey's own button colour (#715): hovered a little deeper, not the app's accent.
export const PRIMARY = "[justify-self:start] border-survey bg-survey text-background hover:border-survey-deep hover:bg-survey-deep";
// The title of a form (`.form-heading h1`): smaller on narrow screens, hyphenated (#412).
export const FORM_TITLE = "text-[clamp(1.5rem,7.5vw,2.125rem)] hyphens-auto wrap-break-word";
// The card of a form or survey (`.form-preview`, a hook of the browser
// specs): narrower padding on a phone and in a narrow main area.
export const FORM_CARD =
  "form-preview mx-auto my-6.25 max-w-137.5 rounded-md border border-border p-6.25 max-phone:rounded-[0.4375rem] max-phone:px-3.75 max-phone:py-5 @max-[48rem]/main:rounded-[0.4375rem] @max-[48rem]/main:px-3.75 @max-[48rem]/main:py-5";
// The form's title block (`.form-heading`, a hook) and its texts.
export const FORM_HEADING = "form-heading mb-7.5";
export const FORM_HEADING_TEXT = "whitespace-pre-wrap text-md text-muted-foreground";
// A text field with a label (`.form-text-label`): the rich text box a little taller, not bold.
export const TEXT_LABEL = "[&_.rich-text-input]:min-h-14.5 [&_.rich-text-input]:font-normal";
// A boxed group of settings (answers, a condition, matrix rows) and its title.
export const BOX = "m-0 display-grid gap-1.5 rounded-md border border-border px-3 py-2.5";
export const BOX_LEGEND = "px-1 py-0 font-semibold";
// Settings side by side, a label growing from 140px.
export const ROW = "flex flex-wrap [align-items:end] gap-2.5 [&>label:not(.checkbox-label)]:flex-[1_1_8.75rem]";
// A question of an ordinary form (`.form-question`, a hook): fields and
// dropdowns fill the row; its title, the star of a required one; a choice
// button with its radio at its own size (#715).
export const FORM_QUESTION =
  "form-question mx-0 mt-0 mb-6 min-w-0 border-none border-current p-0 [&_:is(select,.fp-select,textarea)]:w-full [&_input:not([type=checkbox],[type=radio])]:w-full";
export const FORM_QUESTION_LEGEND = "mb-2.25 text-base font-semibold";
export const FORM_REQUIRED = "font-bold text-danger";
export const FORM_CHOICE = "flex flex-row items-center gap-2 rounded-control border border-border px-2.5 py-2";
export const FORM_CHOICE_INPUT = "w-auto flex-none";
