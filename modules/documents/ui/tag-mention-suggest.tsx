"use client";
// Tag suggestions after "#" in the document editor (#984): "#pro" lists the
// matching tags of the page's workspace and space at the caret (ranked like
// the search's, modules/document-model/tag-suggest.ts) and, for a name no tag has, "Tag
// erstellen" where the person may create tags. ↑/↓ move, Enter or Tab take
// the highlighted entry, a click or tap does too, Escape leaves the text as
// it is. The chosen tag replaces "#pro" with a tag chip (modules/document-model/tag-mention.ts).
//
// Text-based like the emoji row (modules/ui/ui/emoji-suggest.tsx): the trigger
// is read from the text before the caret after every change, never from
// key events, so on-screen keyboards work alike; keys are only taken while
// the list shows, and Enter only once a name is typed or an entry was
// chosen with the arrows ("#" and Enter stays a line break).
import { documentFailed } from "./document-action";
import { useEffectEvent, useId, useState, useRef, useSyncExternalStore } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { createPortal } from "react-dom";
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { Plus } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { layerHost } from "@/modules/ui/ui/layer-host";
import { TagSymbol } from "@/modules/document-model/ui/tag-symbol";
import { placeAtCaret } from "@/modules/ui/caret-popover";
import { followScroll, stopFollowing } from "@/modules/ui/scroll-follow";
import { popoverArea } from "@/modules/ui/ui/keyboard-area";
import { useListOwner } from "@/modules/ui/ui/use-list-owner";
import { TAG_MENTION, tagChoices, tagTriggerAt, type TagTrigger } from "@/modules/document-model/tag-mention";
import type { PageTag } from "@/modules/document-model/page-properties";

// What the shown list offers the editor's keys.
export type TagList = { count: number; move: (step: number) => void; pick: () => void; moved: boolean };

export class TagSuggestController {
  view: EditorView | null = null;
  trigger: TagTrigger | null = null;
  list: TagList | null = null;
  registerList(list: TagList) {
    this.list = list;
    return () => {
      if (this.list === list) this.list = null;
    };
  }
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  get = () => this.trigger;
  set(trigger: TagTrigger | null) {
    const now = this.trigger;
    if (now === trigger || (now && trigger && now.from === trigger.from && now.to === trigger.to && now.query === trigger.query)) return;
    this.trigger = trigger;
    for (const listener of this.listeners) listener();
  }
  // Replaces the typed "#name" (still the same text there) with the chip
  // and a space after it.
  insert(tag: { id: string; name: string }, range: TagTrigger | null = this.trigger) {
    const view = this.view;
    if (!view || !range || view.isDestroyed) return false;
    const { state } = view;
    if (range.to > state.doc.content.size || !state.doc.textBetween(range.from, range.to).startsWith("#")) return false;
    const chip = state.schema.nodes[TAG_MENTION].create({ id: tag.id, name: tag.name });
    const tr = state.tr.replaceWith(range.from, range.to, chip);
    const after = range.from + chip.nodeSize;
    // One space after the chip, unless one follows already.
    if (!/^\s/.test(tr.doc.textBetween(after, Math.min(after + 1, tr.doc.resolve(after).end()), "\n", "\n"))) tr.insertText(" ", after);
    view.dispatch(tr.scrollIntoView());
    this.set(null);
    view.focus();
    return true;
  }
  // ↑/↓ move, Enter or Tab take, Escape dismisses: only while the list
  // shows and no IME composes. Called first by the editor's own key
  // handler, ahead of every other Tab and Enter handling.
  keyDown(view: EditorView, event: KeyboardEvent) {
    const list = this.list;
    if (!this.trigger || !list?.count || event.isComposing || view.composing) return false;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      list.move(event.key === "ArrowDown" ? 1 : -1);
      return true;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      if (!this.trigger.query && !list.moved) return false;
      list.pick();
      return true;
    }
    if (event.key === "Escape") {
      this.dismiss();
      return true;
    }
    return false;
  }
  // Escape: the "#" stays text; typing on does not open the list again.
  dismiss() {
    const view = this.view;
    if (view && this.trigger) view.dispatch(view.state.tr.setMeta(tagSuggestKey, this.trigger.from));
    this.set(null);
  }
}

const tagSuggestKey = new PluginKey<number | null>("tagSuggest");

function current(state: EditorState, editable: boolean) {
  const trigger = editable ? tagTriggerAt(state) : null;
  return trigger && tagSuggestKey.getState(state) !== trigger.from ? trigger : null;
}

function tagSuggestExtension(controller: TagSuggestController) {
  return Extension.create({
    name: "tagSuggest",
    priority: 1040,
    addProseMirrorPlugins() {
      return [
        new Plugin<number | null>({
          key: tagSuggestKey,
          // Where the dismissed trigger's "#" is.
          state: {
            init: () => null,
            apply: (tr, value) => {
              const meta = tr.getMeta(tagSuggestKey);
              if (meta !== undefined) return meta;
              return value === null ? null : tr.mapping.map(value);
            },
          },
          view: (view) => {
            controller.view = view;
            return {
              update: (view) => controller.set(view.hasFocus() ? current(view.state, view.editable) : null),
              destroy: () => {
                if (controller.view === view) controller.view = null;
                controller.set(null);
              },
            };
          },
          props: {
            handleKeyDown: (view, event) => controller.keyDown(view, event),
            handleDOMEvents: {
              blur: () => {
                controller.set(null);
                return false;
              },
              focus: (view) => {
                controller.set(current(view.state, view.editable));
                return false;
              },
            },
          },
        }),
      ];
    },
  });
}

// The extension for the editor and the trigger to render the list for.
export function useTagSuggest() {
  const [{ controller, extension }] = useState(() => {
    const controller = new TagSuggestController();
    return { controller, extension: tagSuggestExtension(controller) };
  });
  const trigger = useSyncExternalStore(controller.subscribe, controller.get, () => null);
  return { extension, controller, trigger };
}

export function TagSuggest({
  suggest,
  tags,
  createTags,
  create,
}: {
  suggest: ReturnType<typeof useTagSuggest>;
  // The tags the page may use (its workspace's and its space's).
  tags: PageTag[];
  createTags: boolean;
  // Creates a tag of that name (tag.save); its id, or null when refused.
  create: (name: string) => Promise<{ id: string; name: string } | null>;
}) {
  const { controller, trigger } = suggest;
  if (!trigger) return null;
  const container = controller.view ? layerHost(controller.view.dom) : null;
  return <TagSuggestMenu controller={controller} trigger={trigger} tags={tags} createTags={createTags} create={create} container={container} />;
}

function TagSuggestMenu({
  controller,
  trigger,
  tags,
  createTags,
  create,
  container,
}: {
  controller: TagSuggestController;
  trigger: TagTrigger;
  tags: PageTag[];
  createTags: boolean;
  create: (name: string) => Promise<{ id: string; name: string } | null>;
  container: HTMLElement | null;
}) {
  const t = useT();
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const { matches, create: newName } = tagChoices(tags, trigger.query, { createTags });
  const count = matches.length + (newName ? 1 : 0);
  const [active, setActive] = useState(0),
    [moved, setMoved] = useState(false),
    [busy, setBusy] = useState(false);
  const [activeQuery, setActiveQuery] = useState(trigger.query);
  if (activeQuery !== trigger.query) {
    setActiveQuery(trigger.query);
    setActive(0);
    setMoved(false);
  }
  const chosen = Math.min(active, Math.max(0, count - 1));
  // The editor keeps the focus and names the highlighted entry.
  useListOwner(count ? controller.view?.dom : null, box, `${id}-${chosen}`);
  const pick = (index: number) => {
    const tag = matches[index];
    if (tag) {
      controller.insert(tag);
      return;
    }
    if (!newName || busy) return;
    const range = trigger;
    setBusy(true);
    create(newName)
      .then((made) => {
        if (made && controller.trigger === range) controller.insert(made, range);
      })
      .finally(() => setBusy(false))
      .catch(documentFailed);
  };
  const pickChosen = useEffectEvent(() => pick(chosen));
  useLayoutSync(() => {
    if (!box.current || !count) return;
    return controller.registerList({
      count,
      moved,
      move: (step) => {
        setMoved(true);
        setActive((i) => (Math.min(i, count - 1) + step + count) % count);
      },
      pick: () => pickChosen(),
    });
  }, [controller, count, moved]);
  useLayoutSync(() => {
    box.current?.querySelector<HTMLElement>(`[data-index="${chosen}"]`)?.scrollIntoView({ block: "nearest" });
  }, [chosen]);
  // Next to the "#", inside the part of the screen the person sees (as the
  // "/" menu, modules/ui/caret-popover.ts); placed through the element's style
  // object, no style attribute (strict CSP).
  const placeMenu = useEffectEvent((range = trigger) => {
    const el = box.current,
      view = controller.view;
    if (!el || el.parentElement !== (container || document.body) || !view || view.isDestroyed) return;
    if (!count) return;
    let caret: { left: number; top: number; bottom: number };
    try {
      caret = view.coordsAtPos(Math.min(range.from, view.state.doc.content.size));
    } catch {
      return;
    }
    const place = placeAtCaret(caret, el.scrollHeight, popoverArea(el), { max: 280 });
    el.style.maxHeight = `${place.maxHeight}px`;
    el.style.left = `${Math.max(8, Math.min(caret.left, window.innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = `${place.top}px`;
    // From there it moves with the text while the page scrolls (#1189).
    followScroll(el, view.dom);
  });
  useSubscription(() => {
    const again = () => placeMenu();
    const vv = window.visualViewport;
    vv?.addEventListener("resize", again);
    vv?.addEventListener("scroll", again);
    const scrolled = (event: Event) => {
      if (!(event.target instanceof Node && box.current?.contains(event.target))) again();
    };
    window.addEventListener("scroll", scrolled, true);
    return () => {
      vv?.removeEventListener("resize", again);
      vv?.removeEventListener("scroll", again);
      window.removeEventListener("scroll", scrolled, true);
    };
  }, []);
  useLayoutSync(() => {
    if (count && box.current?.parentElement === (container || document.body)) placeMenu(trigger);
  }, [count, container, trigger]);
  useLayoutSync(() => {
    const el = box.current;
    if (!count) return;
    return () => stopFollowing(el);
  }, [count]);
  if (!count) return null;
  return createPortal(
    <div
      ref={box}
      className="fp-select-list fixed tag-suggest-list tag-mention-suggest"
      role="listbox"
      id={`${id}-list`}
      aria-label={t("Passende Tags", "Matching tags")}
      aria-busy={busy || undefined}
      data-no-edge-swipe=""
      // Clicks and taps keep the caret (and the keyboard) in the text.
      onMouseDown={(event) => event.preventDefault()}
    >
      {matches.map((tag, index) => (
        <div
          key={tag.id}
          id={`${id}-${index}`}
          data-index={index}
          role="option"
          aria-selected={index === chosen}
          className={`fp-select-option items-center${index === chosen ? " active" : ""}`}
          onMouseMove={() => index !== chosen && setActive(index)}
          onClick={() => pick(index)}
        >
          <span className={`page-tag page-tag-small page-tag-${tag.color}`}>
            <span className="page-tag-name">
              <TagSymbol icon={tag.icon} size={11} />#{tag.name}
            </span>
          </span>
        </div>
      ))}
      {newName && (
        <div
          id={`${id}-${matches.length}`}
          data-index={matches.length}
          role="option"
          aria-selected={matches.length === chosen}
          aria-disabled={busy || undefined}
          className={`fp-select-option items-center tag-mention-create${matches.length === chosen ? " active" : ""}`}
          onMouseMove={() => matches.length !== chosen && setActive(matches.length)}
          onClick={() => pick(matches.length)}
        >
          <Plus size={13} weight="bold" aria-hidden="true" />
          <span className="tag-suggest-name">{t(`Tag „${newName}“ erstellen`, `Create tag “${newName}”`)}</span>
        </div>
      )}
    </div>,
    container || document.body,
  );
}
