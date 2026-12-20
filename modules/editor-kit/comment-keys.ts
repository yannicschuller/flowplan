// When a key sends a comment (modules/editor-kit/ui/comment-composer.tsx): Ctrl/⌘ +
// Enter everywhere; in the compact composer above the text (#1332) Enter
// alone sends and Shift+Enter makes a new line. Never while an input method
// is still composing (Japanese, Chinese, …: Enter picks the characters
// there) – keyCode 229 is how some browsers report that. Open popups (the
// "@" choices, the emoji row) take Enter before this is asked.
export type CommentKey = {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing: boolean;
  keyCode?: number;
};
export function commentKeySends(event: CommentKey, enterSends: boolean): boolean {
  if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return false;
  if (event.ctrlKey || event.metaKey) return true;
  return enterSends && !event.shiftKey && !event.altKey;
}
