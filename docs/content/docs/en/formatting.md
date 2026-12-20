---
keywords: formatting toolbar, block colour, inline code, bold, italic, colour, highlight, spoiler, callout, admonition, caption, figure
new: block-colours 2026-11-13
---

# Formatting, callouts and captions

Format text, use callouts in five kinds and with your own icon, caption and number images and tables.

## Format text

The **toolbar** above the text has all formatting and blocks: bold, italic, underline, strikethrough, **inline code** {since=0.11.5}, highlight, colour and background colour, superscript and subscript, **Hide (spoiler)**, link, heading, task, alignment, lists, inline formulas and more blocks. **Text style** and **alignment** are small menus: the button shows what applies at the cursor ("Aa" for text, "H1" … "H4", or the alignment's icon). {since=0.9.7} The text style button is as wide as the others, with a small caret in its corner; its full name is the tooltip ("Text style: Text"). In the menu you choose Text or Heading 1–4 (++⌘ ⌥ 0++ to ++⌘ ⌥ 4++), or Align left, Centred (++⌘ ⇧ E++), Align right (++⌘ ⇧ R++) or Justified (++⌘ ⇧ J++); while **Suggest** is on, the green button shows the word "Suggest". {since=0.9.6} Selecting text – or right-clicking it – opens the **text menu** with the quick actions right at the text: reactions for the paragraph, **bold**, *italic*, link, code, **Comment**, **Footnote** and **Copy**, the results of a selected calculation, and in tasks also **Due date**. Without the fixed toolbar the text menu is a narrow panel below the end of the selection: **Turn into …** on top, then colour, bold, italic, underline and clear formatting, then link, strikethrough, code, formula and **More formatting** (highlight, footnote, copy), last comment, reaction and the other actions; the colour panel lists recently used colours first, then text colour and background in a grid. {since=0.15.1} With the fixed toolbar it appears above the selection – right under the toolbar it appears below it, so it never covers the toolbar. A right click also has **Cut**, **Copy** and **Paste** there as small icons (++Ctrl/⌘ X++, ++Ctrl/⌘ C++, ++Ctrl/⌘ V++) – with formatting and blocks, as with the keyboard. In the desktop app (1.5.1 and newer) **Paste** inserts directly; a browser may first ask whether Flowplan may read the clipboard – if it does not allow it, you paste with ++Ctrl/⌘ V++. {since=0.15.0} Underline, strikethrough and highlight are in the toolbar and on their shortcuts (++Ctrl/⌘ U++, ++Ctrl/⌘ ⇧ S++, ++Ctrl/⌘ ⇧ H++); where no toolbar is shown (e.g. in focus mode), the text menu offers them as well.

- **Menu on text selection**: under **Settings → Appearance & language → Editor → Menu on text selection** you choose when selecting shows the text menu – **Always**, **Only on a computer** (the default) or **Never**. "Only on a computer" depends on what you select with: with a mouse, trackpad or the keyboard (<kbd>⇧</kbd> + arrow keys) the menu appears, with a finger on a phone or tablet it does not – there the system's selection menu (cut, copy, paste) and the toolbar above the keyboard, with formatting and **Comment**, take over. On an iPad with a trackpad it appears when you select with the trackpad, not with your finger. A **right click** opens the text menu with every setting, also with "Never". The setting applies to your account on all devices.
- **Formatting toolbar**: under **Settings → Appearance & language → Editor → Formatting toolbar** you can hide the fixed bar above the text of pages and records (**Show** is the default, **Hide**). Hidden, the text menu over selected text offers all formatting, as in focus mode: **Turn into** at its start with the current block type ("Text ⌄" – text, heading 1–3, bulleted list, numbered list, task list, toggle, quote, callout, code, block equation), then **bold**, *italic*, underline, strikethrough, code, highlight, **colour** (text and background), link, **inline formula** and **clear formatting** (links and comments stay). **…** holds superscript and subscript, hide (spoiler), alignment, move block up/down, suggest, show authors and the table of contents. Comment, AI, footnote and copy stay as before; undo and redo are ++⌘ Z++ and ++⌘ ⇧ Z++. On a phone the bar above the keyboard stays – there it is the keyboard's formatting row. The setting applies to your account on all devices. When shown, the bar steps back while you work in a [linked database](/views#linked-databases) of the page; a click into the text brings it back. {since=0.15.1}
  - With the bar hidden, **Turn into** and **…** in the text menu open the block menu of the block on a computer; from **…** it also has a **Format** view with the rarer formatting. The colour panel stays open after a pick, so text and background colour can be set one after the other. {since=0.15.1}
- **Link and @ at the cursor** {since=0.15.1}: on a computer, **Link** in the text menu opens a small field under the selection – paste an address (`http(s):`, `mailto:` or `/…`) or search pages, recently edited ones first; an existing link also shows **Link title** and **Remove link**. `@` opens its [list](/links-and-mentions) in the same way at the cursor: with nothing typed, today and tomorrow, people, five pages and **New page** (a linked sub-page, if you may create pages). <kbd>⌫</kbd> in the empty field closes it. Phones keep the sheets. Dates in the text show as grey text with an @. Code blocks show language, line wrap and copy at the top right while you point at them (always on touch screens); formulas open in a small window at the formula.
- **Strike through done tasks** {since=0.11.5}: under **Settings → Appearance & language → Editor** (on). Off, done tasks show only the tick and fainter text – in documents, journals, records, My tasks and the start page's widgets; cancelled ones stay struck through. Only how you see them: the document, exports and published pages stay as they are.
- **Customize formatting toolbar** {since=0.9.7}: under **Settings → Appearance & language → Editor → Customize formatting toolbar** (the [Expert](/settings#settings-levels) level), **Customize …** opens the list of every button of the bar above pages and records. A checkbox shows or hides a button; you change the order by dragging its handle or with **Move up** / **Move down** (with the keyboard and screen readers too). **Insert divider after** adds a divider, **Remove divider** takes it away again. **Group with the next button** puts buttons together into one: in the bar it shows the icon of the active one (else the first) with a small caret and opens a menu with all of them; **Take out of the group** and **Ungroup** undo it. Two **ready-made groups** exist already: **Lists** (bulleted list, numbered list, task list) and **Superscript, subscript & strikethrough**. Bulleted and numbered list are new buttons and hidden at first, so the bar looks as before. **Add divider** next to the ready-made groups asks after which button the divider goes. Above the list you see the bar as it will look; groups like **Aa** open there to look inside. Under **Blocks** you find every block of the `/` menu (table, callout, code, formula, diagram, database …), hidden at first: shown in the bar, a click inserts the block below the current one, like **+**; text, headings and quote turn the current paragraph, mention, fraction, footnote and citation go at the cursor. Blocks that don't work on a page (such as AI when it isn't enabled) are left out of the bar there. The line above **Customize …** shows whether your bar is **Customized** or follows the **Instance default** or the **Default**. **Reset** goes back to the default – the instance's, if the administration set one ([Instance](/administration#instance)). Every change is saved right away and applies to your account on all devices, also to the bar above the keyboard on a phone (which still scrolls sideways). If you hide underline, strikethrough or highlight, the text menu offers them over selected text. The bar on shared pages and the text menu itself do not change.
- **Toolbar on a phone**: above the keyboard the bar starts with what is used most while writing on a phone: **Undo**, **Redo**, **Bold**, **Italic** and **Link**, then the text style, **Task list** (one tap turns the line into a task) and **List** with **Indent** and **Outdent**. The rest follows in its usual order, swiped sideways. If you customized the bar or your administrators set a default, it stays as set. {since=0.15.1}
- **On a phone**: **Comment** is in the toolbar above the keyboard (and below the document **Text comments** with **New** {since=0.9.8}), **Footnote** in the **+** menu or with `/footnote`. Reactions are in the text menu – with **Always** when selecting, and on Android also by a long press where the browser reports it as a right click: the long press selects the word as usual, and once you lift your finger the menu appears below the selection and its handles {since=0.13.3}.
- **Inline code** {since=0.11.5}: the button sits in the toolbar right after strikethrough – also in the row above the keyboard on a phone. It turns the selected text into code (like ++Ctrl/⌘ E++). If you had customized the toolbar, it appears there after strikethrough; you can hide, move and group it like the other buttons.
- **Lists and indenting** {since=0.12.4}: the **List** button after the text style opens a small menu with **Bulleted list** (++⌘ ⇧ 8++), **Numbered list** (++⌘ ⇧ 7++) and **Task list** (++⌘ ⇧ 9++); its icon shows the list the cursor is in. Another kind turns the list into that one, choosing the current one again turns it back into text. Right next to it are always **Indent** and **Outdent**, doing what <kbd>Tab</kbd> and ++⇧ Tab++ do at that spot: in a list item or a task they move the item under the one before or one level back – in the first item they move the whole list in from the left edge and back {since=0.13.0} –, elsewhere they indent or outdent the paragraph or heading – on a phone without a Tab key the way to do it. They are greyed out when nothing would move; the toolbar keeps its layout. {since=0.12.5} The separate **Task list** button is now in the menu and hidden; if you had customized the toolbar, **List** is added after the text style and indent and outdent are shown. On shared pages, indent and outdent always sit next to the three list buttons. {since=0.12.5}
- **Swiping on a phone** {since=0.12.4}: the bar above the keyboard also scrolls when your finger lands on **Colour**, **Text style**, **List** or **Alignment** – their menu, and that of your own button groups, only opens on a tap.

- Formatting only applies to the current line. After <kbd>Enter</kbd> the new line starts as normal text – only lists and tasks continue with a new item, and a heading is followed by a paragraph.
- **Turn into**: in the text menu (also on right-click in a line; with the formatting toolbar hidden or in focus mode as the list "Text ⌄" at its start) a line changes its type without losing its text – text, heading 1–3, bulleted list, numbered list, task, quote or code block. The current type is highlighted.
- **Nested lists** change their markers per level: numbered 1. → a. → i., bullets • → ◦ → ▪, starting over from the fourth level. The level counts across list types – a numbered list below a bullet or a task starts with a. Published pages, print, PDF and Word look the same; the Markdown export keeps writing `1.`.
- **Code and highlight**: inline code shows in an accent colour on a grey background and can be combined with bold, italic, strikethrough and links (also when importing `**`code`**` from Markdown). A highlight without a colour is yellow, see-through in dark mode.

### Spoiler

Hidden text stays hidden while you write. A click on the area reveals it, another one hides it again. ++⌘ ⌥ H++ hides the selection. Sticky notes and text on whiteboards can be hidden too.

### Block colours

In the [block menu](/blocks#block-menu), **Colour** gives a whole block (paragraph, heading, list item, quote, toggle) a **text colour** or a **background colour** – the same nine colours as for text; **Default** removes it. Several [selected blocks](/blocks#selecting-several-blocks) are coloured at once. The colours adapt to the light and dark theme.

The Markdown export writes the colour as a comment before the block (for list items at the end of the line); other apps don't show it, and the import reads it back:

```markdown
<!-- flowplan:color red-background -->

Important paragraph
```

## Callouts

Callouts come in five kinds, as on GitHub, Forgejo and Obsidian: **Note** (blue), **Tip** (green), **Important** (purple), **Warning** (yellow) and **Caution** (red). Each kind has its icon and a title in the reader's language. With the cursor in a callout, `/tip`, `/warning` etc. change its kind; so does the block menu (click the handle `⋮⋮`) → **Callout type**.
`/callout` inserts a plain light box with the symbol 💡 and no title; the five kinds are found by their name (`/tip`, `/warning` …). A click on a callout's symbol opens the symbol picker directly; **Remove symbol** brings back the title and icon of its kind. {since=0.15.1}


### Your own symbol and colour

So that a callout serves other purposes too – an idea 💡, a date 📅, a key point ★ –, the block menu gives it a symbol and a colour of its own:

- **Symbol** → **Choose emoji or character …** opens the emoji picker (the same as for page icons, with search, categories and skin tone). Under **Or a character of your own** you can also type a character such as ★, → or ✓ – exactly one emoji or symbol character is allowed, no letters, digits, punctuation or spaces. **Remove symbol** brings back the icon of the kind.
- **Colour** offers the nine text colours (grey, brown, orange, yellow, green, blue, purple, pink, red); **Default** goes back to the kind's colour. The colours read well in the light and the dark theme.

The kind stays: it gives the title (“Tip”, “Warning” …) and is used for the Markdown export. Symbol and colour are kept when copying, duplicating, in templates, versions, published pages, when printing and in the PDF, EPUB and Word export. [Encrypted spaces](/encrypted-spaces) have no callouts.

### Callouts in Markdown

Markdown export writes callouts as GitHub alerts (`> [!WARNING]`). A symbol of its own leads the text, a colour of its own follows as a comment at the end that GitHub does not show:

```markdown
> [!TIP]
>
> 💡 The / menu is quicker.
>
> <!-- flowplan:callout color=green -->
```

Import (Markdown, ZIP, Notion) turns `> [!NOTE]` to `> [!CAUTION]` back into callouts of that kind; Obsidian's further kinds map to the nearest one (e.g. `danger` → Caution, `hint` → Tip), and a custom title (`> [!WARNING] Read first`) becomes a bold first line. A single emoji or symbol followed by a space at the start of the text becomes the callout's symbol; the colour comment restores the colour. Callouts from Notion's Markdown export (`<aside>💡 …</aside>`) become callouts with their emoji.

## Captions

Images, tables and code blocks can have a short **caption** – one line that says what the block shows. It appears small and muted below the block.

- **Add**: for an image, **Caption** in its [toolbar](/media-and-files#images-files-and-embeds) at the top right; for a table, **Caption** in the menu of a row or column handle; for a code block, **Add caption** in its bottom corner (when you point at it or the cursor is in it). Or use the block menu (handle `⋮⋮`) → **Add caption**.
- **Typing**: a caption is plain text on one line (up to 500 characters). <kbd>Enter</kbd> or <kbd>↓</kbd> continue below the block, <kbd>Esc</kbd> or <kbd>↑</kbd> go back into it. Others see the caption right away when editing together; ++⌘ Z++ in the document undoes changes.
- **Remove**: delete the text and leave the field (or press <kbd>⌫</kbd> in the empty field), or block menu → **Remove caption**.
- **Images**: the caption does not replace the alt text for screen readers. When an image has a caption, the block menu offers **Use caption as alt text**.
- Captions are kept when copying and pasting, moving, duplicating, in templates, versions, on published pages, when printing and in every export, and search finds them. From HTML (for example pasted web pages or Notion's HTML export), `<figure>` with `<figcaption>` and tables with `<caption>` become captions.

### Numbering captions

**Page actions (…) → Number captions** puts a number in front of the captions of a page: "Figure 1", "Table 1", "Listing 1" (for code). Each kind is counted separately in document order, and only blocks that have a caption count. The label follows the language Flowplan is shown in (English: Figure/Table/Listing, German: Abbildung/Tabelle/Listing, French: Figure/Tableau/Listing). The switch applies to the whole page and everyone who reads it – also on published pages, when printing and in the exports. Copies of the page keep it. Record documents in databases don't have it.
