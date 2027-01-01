// The feature assistant's pure rules (#836, epic #835): the questions, the
// proposal from the answers and the reasons. Safe for the browser – the
// JSON catalogue (./catalog.ts) reads locales/ from disk and is imported
// on its own by scripts and tests.
export { QUESTIONS, answerOf, askedQuestions, normaliseAnswers, type Question, type QuestionId } from "./questions";
export { RULES, SETTING_RULES, proposeFeatures, reasonText, type Proposal } from "./rules";
export {
  TOTAL_BLOCKS,
  confirmedSettings,
  exportedConfig,
  instanceChange,
  instanceNewlyOff,
  linkStart,
  lockedForPerson,
  mergeAiBlocks,
  onCount,
  personChange,
  proposalOff,
  protectiveChecklist,
  type AiBlock,
  type AssistantMode,
  type InstanceTarget,
  type LinkReason,
  type ProposedSetting,
  type ProtectiveItem,
} from "./apply";
