import { PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type { EmojiTrigger } from "@/modules/ui/emoji-trigger";

// What the loaded row offers the editor's keys.
export type EmojiRow = {
  count: number;
  move: (step: number) => void;
  pick: () => void;
};

export class EmojiSuggestController {
  view: EditorView | null = null;
  trigger: EmojiTrigger | null = null;
  // Set by the loaded row (its entries): ":name:" → the emoji to insert.
  exact: ((query: string) => { emoji: string } | null) | null = null;
  remember: ((emoji: string) => void) | null = null;
  row: EmojiRow | null = null;
  registerRow(row: EmojiRow) {
    this.row = row;
    return () => {
      if (this.row === row) this.row = null;
    };
  }
  setShortcodes(exact: (query: string) => { emoji: string } | null, remember: (emoji: string) => void) {
    this.exact = exact;
    this.remember = remember;
  }
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  get = () => this.trigger;
  set(trigger: EmojiTrigger | null) {
    const now = this.trigger;
    if (now === trigger || (now && trigger && now.from === trigger.from && now.to === trigger.to && now.query === trigger.query)) return;
    this.trigger = trigger;
    for (const listener of this.listeners) listener();
  }
  // Replaces the typed ":query" (or ":name:") with the emoji.
  insert(emoji: string, range = this.trigger) {
    const view = this.view;
    if (!view || !range || view.isDestroyed) return;
    view.dispatch(view.state.tr.insertText(emoji, range.from, range.to).scrollIntoView());
    this.remember?.(emoji);
    this.set(null);
    view.focus();
  }
  // Left/Right move, Enter or Tab insert, Escape dismisses: only while the
  // row shows emojis and no IME composes. Also called first by the editors'
  // own key handlers, ahead of every other Tab and Enter handling.
  keyDown(view: EditorView, event: KeyboardEvent) {
    const row = this.row;
    if (!this.trigger || !row?.count || event.isComposing || view.composing) return false;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      row.move(event.key === "ArrowRight" ? 1 : -1);
      return true;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      row.pick();
      return true;
    }
    if (event.key === "Escape") {
      this.dismiss();
      return true;
    }
    return false;
  }
  // Escape: the trigger stays text; typing on does not open it again.
  dismiss() {
    const view = this.view;
    if (view && this.trigger) view.dispatch(view.state.tr.setMeta(emojiSuggestKey, this.trigger.from));
    this.set(null);
  }
}

export const emojiSuggestKey = new PluginKey<number | null>("emojiSuggest");
