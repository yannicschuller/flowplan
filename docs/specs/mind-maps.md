# Mind maps on the whiteboard: specification

Status: **agreed; phase 1 and dragging (phase 2) built**.
Reference code: version 0.15.0. Line numbers are approximate.

## 1. Goal

Someone without experience creates a map of 10 topics in under a minute,
without reading any help. Getting ideas down and ordering them quickly comes
before presenting or decorating.

Until now a mind map is a set of shapes joined by connectors
(`addBranch`, `modules/whiteboards/ui/whiteboard.tsx:1874`; `mindmapLayout`,
`modules/whiteboards/whiteboard-tools.ts:256`). Nothing stores which topic is the parent, the
order or whether a branch is folded, and deleting a line breaks the tree.

### Not in the first version

- Turning a topic into a task (first item of the second version).
- An outline view kept in sync with the map.
- Pictures and attachments in topics.
- New AI features (expanding a branch, turning a document into a map).
- Radial, fishbone and timeline layouts.
- Importing AFFiNE into the new kind; XMind, FreeMind and OPML.

## 2. Vocabulary

- **Map**: a tree of topics on a whiteboard. A board can hold several.
- **Topic**: a node of the map. **Central topic**: the root.
- **Branch**: a topic with all its descendants.
- **Main branch**: a branch hanging directly from the central topic.
- **Fold**: hide a topic's descendants without deleting them.

## 3. Creating a map

1. On a whiteboard, the "+" menu offers **Mind map**, which inserts a map in
   the middle of the view. The rest of the app does not change: no new page
   kind, no new entry elsewhere.
2. The map starts with "Central topic" selected and in edit mode, without
   sample branches. Typing replaces the text.
3. A short hint ("Tab: subtopic · Enter: another topic") goes away once the
   map has four topics.

## 4. Working with a map

### 4.1 Keys with a topic selected

| Key | Action |
|---|---|
| Tab | Adds a subtopic and starts editing it. A folded branch unfolds |
| Enter | Adds a sibling right below. On the central topic, a main branch |
| Shift+Tab | One level up |
| Alt+arrow towards the centre | One level up |
| Alt+arrow outwards | One level down |
| Alt+↑ / Alt+↓ | Changes the order among siblings on the same side |
| Space | Folds or unfolds a topic with subtopics when let go; held while dragging, it pans the board |
| Arrow keys | Go to the neighbouring topic as shown on screen |
| A letter or symbol | Edits and replaces the text |
| F2 or double-click | Edits and keeps the text |
| Del or Backspace | Deletes the branch |

On branches to the right, "outwards" is →; on branches to the left, ←. In the
org chart layout the axes swap: outwards is ↓, and Alt+← / Alt+→ change the
order.

`Alt+←` is "back" in the browser: it is always taken while a topic is
selected, even when the action is not possible.

Outside a map nothing changes: Tab and Alt+Enter on a loose sticky note or
shape still create shapes with connectors, and Enter still edits. The app's
own shortcuts (Ctrl+/, the context menu on the empty canvas) stay as they are.

### 4.2 Keys while editing

| Key | Action |
|---|---|
| Enter | Confirms and keeps the topic selected |
| Shift+Enter | New line |
| Tab | Confirms and adds a subtopic |
| Escape | Discards the typing |

A new topic that is confirmed empty or discarded goes away again, and the
selection returns to the topic it was created from. While text is being
composed (IME, accents) Enter and Tab belong to the keyboard, not the map.

### 4.3 Changing the level

- The branch moves as a whole.
- **Up**: it becomes a sibling of its parent, right below it. Not possible on
  a main branch.
- **Down**: it becomes the last subtopic of the previous sibling on the same
  side, which unfolds if needed. Not possible without a previous sibling.
- When it is not possible, the button is disabled and the key does nothing.

### 4.4 Folding

- Every topic with children shows a control on the side of its branches.
  Folded, it shows how many topics it hides in total.
- **Show: 1 level / 2 levels / All** applies to the whole map.
- When the selection gets hidden, it moves to the nearest visible ancestor.
- People who may edit fold for everyone; people who only view fold on their
  own screen (like frames, `modules/whiteboards/ui/frame-collapse.tsx`).
- A search hit, a link to an element or a comment on a hidden topic unfolds
  its ancestors only on the screen of whoever opens it.

### 4.5 Deleting

- Deleting a branch shows "Branch deleted (N topics) · Undo", without a
  dialog.
- The menu offers **Delete only this topic**: its children take its place.
- Deleting the central topic deletes the whole map, with the same notice.

### 4.6 Mouse

- With a topic selected there is a "+" outwards (subtopic) and one below
  (sibling).
- Dragging a topic onto another changes its parent; between two topics, its
  order. A topic cannot be dropped into its own branch. The map makes room at
  the drop place while the topic is dragged, so what is shown is what the drop
  gives; nothing is written before it. The branch is dragged as its topic with
  the number of its subtopics. Away from the map, or with Escape, it goes back.
- With the mouse or a pen; a finger pans the board (4.9).
- Dragging the central topic moves the whole map.
- Topics are not placed by hand: their position is always automatic.
- The map's bar has only the essentials: add subtopic, add topic below,
  levels shown, undo, redo and centre.
- Every action in table 4.1 works without a keyboard: through the bar, the
  topic's own controls or the context menu (4.7).

### 4.7 Context menu

- A right-click on a topic selects it and opens a menu: edit, add a subtopic
  or a topic below, level up or down, move up or down, fold, delete only the
  topic and delete the branch. Phase 3 adds emoji, link and note.
- Every entry shows its shortcut, so it is learnt by using it. What is not
  possible is disabled.
- Only on topics: the empty canvas and other elements keep the menu they had.
- It also opens with the menu key or Shift+F10 while a topic is selected, and
  with a long press on touch screens. Arrow keys move through it, Escape
  closes it.
- While text is being edited the browser's menu stays (paste, spelling).
- It reuses the menu of `modules/documents/ui/block-menu.tsx`, which already shows
  shortcuts.

### 4.8 Shortcut help

- A **Shortcuts** button at the bottom right opens the full list in a side
  column, which narrows the map instead of covering it, so work can go on.
  Opening or closing it does not move the map, unless the column would cover
  the selected topic.
- It starts hidden. Each person keeps their last choice.
- On macOS it shows ⌘ and ⌥. It is not shown on touch screens without a
  keyboard.

### 4.9 Phones

Viewing, folding, editing, adding, deleting and changing levels work with
buttons: tapping a topic shows a bar at the bottom with those actions, because
a long press is not discovered on its own. Held sideways, the bar is one row
of icons. No dragging to reorder. Touch targets are at least 44 × 44 px.

## 5. Look and content

- Layouts: **both sides** (default), **right** and **org chart**. One click
  switches between them without losing order or side.
- On both sides, a new main branch goes to the side with fewer visible leaf
  topics. It then keeps its side until someone moves it.
- Automatic style by level (central, main branch, the rest) and one colour
  per branch. About 5 visual themes, all readable in light and dark mode.
- The colour of a whole branch can be changed. The format of a single topic
  lives in a secondary menu.
- Every topic takes text, emoji, a link (web or page) and a short note.

## 6. Data

Every topic is a `shape` element of the whiteboard with new properties in
`WhiteboardItem` (`modules/whiteboards/whiteboard-model.ts:80`):

| Property | Meaning |
|---|---|
| `mindMap` | Id of the central topic (on the central topic, its own id) |
| `mindParent` | Id of the parent. Missing on the central topic |
| `mindOrder` | Number that orders siblings; on a tie, the id decides |
| `mindSide` | `left` or `right`; main branches only |
| `mindFolded` | Folded |
| `mindLayout` | Central topic only |

`text`, `emoji` and `link` are reused. The properties are flat, not one
object, so that folding and moving the same topic at the same time do not
overwrite each other.

**Lines.** They are drawn from `mindParent`; no connectors are stored.
Ordinary connectors from or to a topic still work and are not part of the
tree.

**Positions.** The central topic's position and every topic's size are
stored. Everything else is a pure function of that data, the same on every
screen. Whoever edits also stores `x`/`y` of what moved, for code that reads
positions directly (server, MCP, older versions). The screen never depends on
those values.

**Inserting between siblings.** `mindOrder` takes the midpoint. When no
number fits between two siblings any more, they are renumbered in the same
transaction.

### 6.1 Repair

Concurrent changes can leave an impossible tree. It is repaired when read,
deterministically, without writing to the document:

- A missing parent or one from another map: the topic hangs from the central
  topic.
- A cycle: the topic in the cycle with the smallest id hangs from the central
  topic.
- The central topic is missing: every topic without a valid parent is shown
  as the central topic of its own map.

No topic disappears silently. The next edit of that topic stores the repaired
parent.

### 6.2 Undo

Creating a topic and typing its first text is one step. So are moving a
branch, deleting it and "Show N levels". Only one's own changes are undone.

### 6.3 Compatibility

An older version ignores the new properties and shows the topics as shapes,
without lines and with everything unfolded. No data is lost. The release
notes say so.

## 7. How it fits with what exists

- **Older mind maps**: unchanged. When a selection forms a valid tree (one
  root, no cycles, one parent per element), **Convert to mind map** appears.
  It is a single undo step. (Phase 3.)
- **Template, "Create with AI" and Mermaid/PlantUML** (`mindmap`,
  `@startmindmap`) create the new kind, as does creating boards through MCP.
  (Phase 3.)
- **Pasting a list** with indentation or Markdown onto a topic adds its
  branches. (Phase 3.)
- **Copy and paste** of a topic copies its branch with new ids. Pasted
  outside a map, it starts a new one.
- **Export**: SVG and PNG as shown, folded topics hidden. **Copy as a
  Markdown list** always includes every topic.
- **Frames, locking, groups, votes and hidden content** keep working per
  element. A locked topic cannot be edited, moved or deleted, and neither can
  a branch that contains one.

Many readers treat connectors in a special way (22 files compare
`type === "connector"`). Phase 1 covers at least export, minimap, MCP, the AI
summary and search, so that lines and folding reach them too.

## 8. Accessibility and performance

- Each map is exposed as a `tree` and its topics as `treeitem`s, with level,
  position and expanded state; the board points at the selected topic with
  `aria-activedescendant`. Level changes and deletions are announced.
- Colour is never the only signal.
- Target: 500 topics with a response under 100 ms when creating, moving or
  folding. Measured on the real board.

## 9. Code

- `modules/whiteboards/whiteboard-mindmap.ts`: tree, repair, operations and layout. Pure
  functions, no DOM, no Yjs.
- `modules/whiteboards/ui/mindmap.tsx`: drawing, keys and buttons. It plugs
  into `whiteboard.tsx` as a hook, like `useFrameFolding`; the board only
  gets small hooks that do nothing on boards without a map.

## 10. Phases

Every phase comes with its tests and its texts in German and English, and is
tried out before the next one starts.

1. **Core**: data, repair, both-sides layout, keys, buttons, folding,
   deleting, context menu, shortcut help and the "+" entry.
   *Done when* the goal of section 1 is met and two browsers editing at the
   same time lose no topics.
2. **Visual handling**: dragging (built), the other two layouts, visual themes and
   colour per branch.
   *Done when* every reorganisation can be done with the mouse alone.
3. **Connections**: conversion, template, AI, Mermaid/PlantUML, MCP, pasting
   lists, Markdown, notes and links.
   *Done when* every path in section 7 creates the new kind.
4. **Finish**: the other languages, German and English docs, visual tests.

## 11. Risks

- `Alt+←` can be taken in Chrome; Firefox, Safari and the desktop app are
  still to be checked.
- A topic's size depends on the font of whoever writes it. That is why it is
  stored and not worked out again when read.
- `whiteboard.tsx` is already very large; new code stays out of it.

## 12. Settled with the prototype

1. Enter confirms, and a second Enter adds a sibling.
2. Levels change with Shift+Tab and Alt+arrows, on the left side too.
3. A promoted branch goes right below its former parent.
4. The fold control with its count is found without explanation.
5. Main branches spread to both sides on their own.
