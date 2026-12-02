// Handwriting on flashcards where only text can be shown (#812): the card
// list, the card's info, the widget's text. lib/study-content.ts writes a
// drawing block of a side as HANDWRITING_MARK; clients show it in the
// person's language. Small on purpose: the card list loads it.
export const HANDWRITING_MARK = "[Handschrift]";
export const handwritingText = (text: string, label: string) => (text.includes(HANDWRITING_MARK) ? text.replaceAll(HANDWRITING_MARK, label) : text);
