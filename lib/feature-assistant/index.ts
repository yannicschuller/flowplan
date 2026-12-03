// The feature assistant's pure rules (#836, epic #835): the questions, the
// proposal from the answers and the reasons. Safe for the browser – the
// JSON catalogue (./catalog.ts) reads locales/ from disk and is imported
// on its own by scripts and tests.
export { QUESTIONS, QUESTION_IDS, answerOf, normaliseAnswers, question, type Answer, type Answers, type Question, type QuestionId } from "./questions";
export { REASON_TEXTS, RULES, SETTING_RULES, proposeFeatures, reasonText, type Proposal, type Reason, type Rule, type SettingRule } from "./rules";
