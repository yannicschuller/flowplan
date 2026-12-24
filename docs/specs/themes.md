# Themes

Status: implemented in the server (0.16.0). The marketplace side is open
(see [Marketplace hand-over](#marketplace-hand-over)).

**In this fork (K-Note)** the spec below is upstream's, with these differences:

- The default theme keeps the id `flowplan` and is called **K-Note**: the look
  of `app/globals.css`, whose values its copy in the editor starts with.
- Of the layout switches only `formattingToolbar` does something (without it:
  on demand, K-Note's default). K-Note's sidebar, top bar, page properties
  (already on hover), database toolbar and empty pages have their own layout,
  so `sidebarLayout`, `sidebarFooter`, `quietActiveRow`, `propertyRow`,
  `viewTools`, `topbar`, `emptyPageStarters`, `pageStartersPlace`,
  `documentListButton`, `defaultPageIcon`, `subpageButton` and `quietTree` are
  accepted and kept in a theme's file and package, but neither applied nor
  offered in the editor.
  There is no `app/ui-theme.css` and there are no `data-ui-*` attributes.
- Without the switch and without a choice of their own, accounts from before
  0.17.0 (`theme`) do not see the toolbar either.
- The tokens also set K-Note's own variables: `--text-fixed-*` and the steps
  between, `--text-section-title`, `--radius` and `--radius-control`, the
  sidebar's rows (`--sidebar-list-*`) and `--popover-bg`. The type scale is
  base −4, −4, −2, 0, +2, +4, never below 12 px.

A theme sets the **design tokens** of the whole interface and a **fixed list
of layout switches** – nothing else. No CSS, no markup, no code: CSS can read
out content (attribute selectors with background URLs) and would break with
every update; a theme can only fill the tokens the app already reads and
turn switches the components already implement.

Code: `modules/appearance/ui-theme.ts` (format, validation, contrast, CSS, switches,
built-in themes; pure and client-safe), `modules/appearance/ui-themes-server.ts` (storage,
permissions, choice), `modules/appearance/ui-theme-client.ts` (switches in the browser),
`modules/appearance/ui/ui-theme-style.tsx` (the style element), `app/ui-theme.css`
(the switches' rules), `modules/settings/ui/user/themes.tsx`,
`theme-editor.tsx`, `theme-preview.tsx` (Settings → Appearance → Themes),
`modules/appearance/ui-theme-preview.ts` and `modules/appearance/theme-preview-images.ts` (the pictures
for the marketplace). Tests: `tests/ui-themes.test.ts`,
`tests/marketplace-theme.test.ts`, `tests/browser/themes.spec.ts`.

## Who sees which theme

1. A person's own choice (`users.ui_theme`), in every workspace and on
   every device – while it is available in the workspace that is open.
2. Else the workspace's default (`workspaces.ui_theme`), set by its owners.
3. Else **Flowplan**, the look of `app/globals.css`.

"Available" means: a built-in theme, a theme of the instance (installed by
administrators, for everyone), a theme of the open workspace, or one of the
person's own. A choice that is not available (another workspace's theme, a
deleted one) falls through to the next step.

With **Flowplan**, the workspace look (#196: accent, background tint,
typefaces) and a person's own colours (#796) apply as before. Any other
theme brings its own colours and typefaces instead. A person's typeface
(#512), text size (#857) and corners (#1374, "Ecken" other than medium) stay
on top of every theme. A theme's `formattingToolbar` switch is the default
for people who never chose the toolbar themselves (`users.formatting_toolbar`
NULL or `theme`); their own choice wins. Without the switch, accounts from before
0.17.0 (`theme`) see the toolbar and newer ones (NULL) do not.

| Table / column | Content |
| --- | --- |
| `ui_themes` | `id`, `scope` (`instance`, `workspace`, `user`), `workspace_id`, `user_id`, `data` (the theme file as JSON), `created_by`, `created_at`, `updated_at` |
| `workspaces.ui_theme` | the workspace's default (theme id; NULL: Flowplan) |
| `users.ui_theme` | the person's own choice (theme id; NULL: the workspace's) |

Permissions: one's own themes – the person; a workspace's – its owners; the
instance's – administrators. Every member may choose any available theme
for themselves; a workspace's default can be a built-in, an instance or a
workspace theme, never someone's own. At most 50 themes per owner.
Commands: `theme.list`, `theme.save`, `theme.delete`, `theme.choose`,
`workspace.uiTheme`. The bootstrap carries `uiTheme` (the theme that
applies, where it comes from, both choices, `background {light, dark}`).

## Rendering

The tokens become CSS custom properties in a `<style>` element rendered with
the page on the server (no flash). The colours are inside `@media screen`,
so print keeps Flowplan's print palette (dark text on white paper, also from
the dark mode): the light values on `html:root`, the dark
ones on `html:root[data-theme="dark"]`, the corners on
`html:root:not([data-corners])` (so the person's own corners win), and on
phones (`pointer: coarse` and below 768 px) the type scale never below 14 /
15 px (#639). The switches are `data-ui-*` attributes on `<html>` and on the
app's root (`.app-shell`, rendered on the server). Nothing at all is written
for Flowplan's own theme and layout.

The page background of both modes is also on `<html>` as
`data-theme-bg-light` and `data-theme-bg-dark` and in the bootstrap
(`uiTheme.background`), for the desktop and mobile apps' start screen.

The customizer, its live preview and the picture renderer load only with the
Themes tab (`next/dynamic`); the app's own bundle gains only the style
element, the switch store and the rules of `app/ui-theme.css`.

## File format `flowplan.theme` (version 1)

A theme file is UTF-8 JSON, at most **16 KB**, file name
`<name>.flowplan-theme.json`. It is the payload of the marketplace's package
kind `theme` too.

```json
{
  "format": "flowplan.theme",
  "version": 1,
  "name": { "en": "Clear", "de": "Klar" },
  "description": { "en": "…", "de": "…" },
  "author": { "name": "…" },
  "tokens": {
    "colors": {
      "light": { "bg": "#ffffff", "surface": "#f6f5f4", "sidebar": "#f8f8f7", "hover": "#efefee", "border": "#e6e6e6",
                 "text": "#252522", "secondary": "#514f4b", "muted": "#696660", "accent": "#0069c4" },
      "dark":  { "bg": "#202020", "surface": "#262626", "sidebar": "#252525", "hover": "#313131", "border": "#383838",
                 "text": "#f0efed", "secondary": "#c4c1bd", "muted": "#a39f99", "accent": "#62aef0" }
    },
    "fonts": { "ui": "system", "display": "inter", "mono": "jetbrains-mono" },
    "type": { "base": 16, "sidebar": 14, "section": 18, "doc": 16, "docLeading": 1.5,
              "title": 40, "titleWeight": 700, "titleTracking": -0.025 },
    "density": { "sidebarRow": 30, "control": 32 },
    "radius": { "panel": 10, "control": 7 },
    "spacing": 1
  },
  "switches": { "sidebarLayout": "plain", "quietActiveRow": true }
}
```

Validation (`validateTheme`, the same on import, on saving, in the
marketplace package and when a stored theme is read):

- **Only known keys**, at every level; anything else refuses the file.
- `format` is `flowplan.theme`, `version` is `1`.
- `name.en` is required (1–60 characters), `name.de` optional;
  `description.de|en` at most 300, `author.name` at most 80.
- **Colours** as `#rrggbb` or `oklch(L C H)` (L 0–1 or 0–100 %, C 0–0.5,
  H 0–360, optional `deg`); stored as `#rrggbb`. Both modes need `bg`,
  `surface`, `sidebar`, `border`, `text`, `secondary`, `muted`, `accent`;
  `hover` is optional (derived from `sidebar`).
- **Typefaces** per slot `ui`, `display`, `mono`: an id of the bundled faces
  (`modules/appearance/theme-fonts.ts`: `instrument-sans`, `instrument-serif`,
  `jetbrains-mono`, `system`, `inter`, `atkinson-hyperlegible-next`,
  `ibm-plex-sans`, `source-sans-3`, `nunito-sans`, `work-sans`, `lexend`,
  `source-serif-4`, `lora`, `literata`, `merriweather`, `eb-garamond`,
  `ibm-plex-mono`, `fira-code`, `source-code-pro`). A workspace's own theme
  may also name one of the workspace's uploaded faces (`custom:<id>`); a file
  or package never carries those (they go back to the default slot).
- **Numbers**: `type.base` 13–18, `type.sidebar` 12–16, `type.section`
  13–24, `type.doc` 14–19 (integers, px); `type.docLeading` 1.3–2;
  `type.title` 26–48; `type.titleWeight` 500–800 in steps of 50;
  `type.titleTracking` −0.05–0.02 (em); `density.sidebarRow` 26–36,
  `density.control` 28–40; `radius.panel` 0–20, `radius.control` 0–12;
  `spacing` 0.75–1.25 (a factor on the 4 px grid).
- **Contrast**: `text`, `secondary` and `muted` must reach 4.5:1 on `bg`,
  `surface` and `sidebar` in both modes; a theme that doesn't is refused
  ("unreadable"). `text` and `secondary` must reach it on `hover` too, where
  the theme sets one. Light is dark text on light surfaces, dark the other
  way round: swapped modes are refused, because everything a theme does not
  set (warnings, tags, native fields) is made for that. The accent is never refused: its palette (tint, strong,
  text on it, focus) is derived as for the workspace look and its lightness
  moved until buttons and links reach 4.5:1 (`derivePalette`).

What each token sets:

| Token | CSS variables |
| --- | --- |
| `colors.*` | `--bg`, `--surface`, `--sidebar`, `--hover`, `--border`, `--text`, `--secondary`, `--muted`, `--row-stripe`; from the accent `--blue`, `--blue-light`, `--accent-strong`, `--on-accent`, `--focus-*`, `--cell-selection`, `--primary-hover`, `--accent*`, `--avatar-*`, `--logo-*` |
| `fonts` | `--font-ui`, `--font-display`, `--font-mono` (and `--font-page-serif`); a sans `display` face also sets `--font-display-weight: 700` (Flowplan's serif: 400), so the greeting and the other display headings are bold |
| `type.base` | the six steps `--text-xs` … `--text-xl` (base −3, −2, −1, 0, +2, +6), `--body-text-size` |
| `type.sidebar` | `--sidebar-text-size` |
| `type.section` | `--section-title-size` |
| `type.doc`, `docLeading` | `--doc-text-size`, `--doc-leading` |
| `type.title`, `titleWeight`, `titleTracking` | `--page-title-base`, `--page-title-narrow` (82 %, windows up to 1200 px), `--page-title-weight`, `--page-title-tracking` |
| `density` | `--sidebar-row`; `--control-sm`, `--control-md`, `--control-lg` |
| `radius` | `--radius-xs`, `--radius-sm` (control), `--radius-md`, `--radius-lg` (panel) |
| `spacing` | `--space-1` … `--space-8` |

## Layout switches

Each switch is a real option of the components it names; the default is
Flowplan's own layout.

| Switch | Values | What it does, where |
| --- | --- | --- |
| `sidebarLayout` | `classic`, `plain` | The sidebar's head as one row: collapse, the inbox bell (dot for unread) and a new-page icon; no logo, no workspace card at the top, no blue "Neue Seite" button. Below the plain search field: Home and Meetings as text tabs, then plain rows (My tasks with its counts, Library and Ask AI when there, "Neue Seite"). Not in the phone's drawer, which has its own compact head and bottom bar. `modules/app-shell/ui/workspace-app.tsx` (`plainNav`), `app/ui-theme.css`. |
| `sidebarFooter` | `false`, `true` | The workspace and account menu, settings, help and "Mehr" in one row at the sidebar's foot instead of the workspace card at the top; "Mehr" holds every other tool (templates, media, tags, graph, trash). On a phone the menu stays at the top. |
| `quietActiveRow` | `false`, `true` | The open place's row grey (8 % text on the sidebar) and bold, hover 5 %; section titles and space headers small, muted and not in capitals. `app/ui-theme.css`. |
| `formattingToolbar` | `always`, `on-demand` | The fixed formatting toolbar above the text, or only the menu over a selection and the slash menu – as the person's setting "Formatierungsleiste" (#235) does. Only the default: a person's own choice wins. `modules/documents/user-formatting-toolbar.ts`. |
| `propertyRow` | `always`, `hover` | "+ Tag / + Eigenschaft" of a page without properties: always, or while the page's head or the row is hovered or has the focus; always on touch screens. It keeps its place. `app/ui-theme.css`. |
| `viewTools` | `row`, `icons` | A database view's tools for those who may change the view: the row of filter, sort and group chips under the tabs, or a funnel and the view's tools as icons next to the tabs – the chips' row opens from the funnel and stays while the view filters, sorts or groups. `modules/screens/ui/database-view.tsx`. |
| `topbar` | `classic`, `quiet` | The top bar without its line and without the workspace's name in the path; "Bearbeitet vor 6 Min." before the actions, "Teilen" as text without a frame and a button that copies the page's link. Every other action stays. `modules/app-shell/ui/topbar-edited.tsx`, `modules/app-shell/ui/workspace-app.tsx`. |
| `emptyPageStarters` | `false`, `true` | Below an empty document: "Loslegen mit" and pills for a database below the page, the templates, the import and "…" (the "Neue Seite" dialog with every kind). Gone with the first letter. `modules/app-shell/ui/page-starters.tsx`. |
| `pageStartersPlace` | `text`, `bottom` | Where "Loslegen mit" stands: below the first line, or at the bottom of the empty page, which is then a column as high as the window with the editor taking the rest. `app/ui-theme.css`. |
| `documentListButton` | `true`, `false` | The top bar's button for the document list. Off, it shows only while the list is open (on phones the way back to it); the shortcut and the quick search open the list. `modules/app-shell/ui/workspace-app.tsx`. |
| `defaultPageIcon` | `true`, `false` | The symbol of a page's kind for a page without an icon of its own, in the path and above the title. Off, "Symbol hinzufügen" stands with "Cover hinzufügen". The sidebar, menus and a whiteboard's title card keep it. `modules/documents/ui/page-chrome.tsx`, `modules/documents/ui/page-breadcrumb.tsx`. |
| `subpageButton` | `true`, `false` | "Unterseite hinzufügen" below a page; the "+" of the sidebar's rows stays. `modules/app-shell/ui/workspace-app.tsx`. |
| `quietTree` | `false`, `true` | The spaces' titles as the other sections': the name, then the arrow, no folder (a symbol someone chose stays). With a mouse a row's arrow shows in place of its icon while the row is pointed at or focused; touch screens keep it beside the icon. `app/ui-theme.css`, `modules/app-shell/ui/workspace-app.tsx`. |

Nothing is removed by a switch: what it moves stays reachable (the inbox in
the bell, the workspace menu in the foot, the tools in "Mehr" and the quick
search). Two things of the classic sidebar have no place in the `plain`
head and are left out there: the instance's name under the logo (it is in
the browser's title and the workspace menu) and folding the navigation into
icons (#452; the navigation has two to four rows there).

## Built-in themes

| id | Name (de / en) | Inspired by | Switches |
| --- | --- | --- | --- |
| `flowplan` | Flowplan | – (app/globals.css) | – |
| `clear` | Klar / Clear | Notion | all twelve |
| `lagoon` | Lagune / Lagoon | AppFlowy | `formattingToolbar`, `propertyRow`, `viewTools`, `topbar` |
| `atelier` | Atelier | AFFiNE | `quietActiveRow`, `formattingToolbar`, `propertyRow`, `viewTools`, `topbar` |

The names describe the style; the products that inspired them are named only
here and in one neutral sentence in the user documentation, without logos.
Only values and ideas were taken – no assets, icons or code:

- **Klar**: values from the design notes of the AGPL-3.0 fork
  [knote](https://github.com/anhdd-kuro/knote) (`DESIGN.md`: neutral palette,
  one blue `#0069c4` / `#62aef0`, UI base 16 px, sidebar 14 px, section
  titles 18 px, page title 40 px / 700 / −0.025em, radius 10, controls 7,
  sidebar rows 30 px, active row grey and bold); the system typeface
  everywhere, also as the display face (#1699), so the greeting is a bold sans.
- **Lagune**: AppFlowy (AGPL-3.0),
  `frontend/appflowy_flutter/packages/flowy_infra/lib/colorscheme/default_colorscheme.dart`
  (light `#ffffff` / `#f7f8fc` / border `#ededee` / text `#333333` /
  `#4f4f4f`, cyan `#00bcf0`; dark `#1a202c` / `#232b38` / `#363d49` /
  `#3a3f49`) and `lib/workspace/application/settings/appearance/base_appearance.dart`
  (platform typeface, Roboto Mono for code → Source Code Pro, 14 px UI,
  display 32 / 600). The light `muted` (`#828282` → `#686868`) and the dark
  text greys were darkened or lightened to reach 4.5:1; the cyan accent is
  fitted (`#007496` for buttons in light mode).
- **Atelier**: AFFiNE (MPL-2.0), the token package `@toeverything/theme`
  (repository toeverything/design, `dist/style.css`): light `#ffffff` /
  `#f4f4f5` / border `#e3e2e4` / text `#121212`, blue `#1e96eb`; dark
  `#141414` / `#252525` / `#1e1e1e` / `#2e2e2e` / `#eaeaea`, blue `#1c9ee4`;
  Inter, base 15 px, popover radius 12. Secondary and muted text
  (`#8e8d91`, `#a9a9ad`) darkened to `#56555b` and `#68676d` for 4.5:1; the
  page title (36 / 700) is an estimate from affine.pro.

## Customizer

Settings → Appearance (Darstellung) → Themes: the available themes (built
in, instance, workspace, own) with a swatch of both modes, "Verwenden" (the
person's choice), the workspace's default (owners), "Duplizieren und
bearbeiten" (a copy of any theme, Flowplan's own values for Flowplan),
editing, export as a file, import from a file (opens the editor), publishing
to the marketplace and deleting. The editor has the controls on one side and
the live preview on the other – sidebar, a document with heading, callout,
quote and code, buttons, a field, chips, a table, a board card, a calendar
cell, a menu and a dialog, in light and dark – built from the app's own
classes with the theme's variables on the preview only. Each mode is a whole
window of 1024 × 640 (sidebar, top bar, page) scaled down to the column's
width, light above dark, side by side where the column is wide enough. Nothing changes in
the app before "Speichern und anwenden"; contrast problems are listed and
block saving.

## Marketplace hand-over

The marketplace (flowplan-marketplace) gets a new package kind **`theme`**.
Everything else of the package format and the browser hand-overs stays as it
is (`modules/shared/marketplace-handover.ts`, `modules/marketplace/marketplace-package.ts`, the
marketplace's README "Package format" and "Browser hand-overs").

**Package** (`*.flowplan-template`, a ZIP, `flowplan-marketplace-1`):

```
template.json     format, kind: "theme", title, titles {de?, en}, summary {de, en},
                  description?, category ("other"), tags, minVersion ("0.16.0"),
                  language, payload: "payload/theme.json"
payload/theme.json   the theme file (flowplan.theme v1, above), never with uploaded faces
preview/1.png        the components (buttons, fields, chips, menu, dialog, table, card, calendar cell)
preview/2.png        home
preview/3.png        a document
preview/4.png        a database
```

**Preview pictures.** The publish dialog draws them in the browser from the
theme's tokens (`modules/appearance/ui-theme-preview.ts`: one SVG per scene, 1600 × 1000,
light mode on the left half, dark on the right, a "Hell / Dunkel" caption on
each half; plain rectangles and text, no scripts, links, `foreignObject` or
external references) and paints each onto a canvas: **PNG**, or WebP (then
JPEG) when a PNG would be larger than **1 MB**. Four pictures, the existing
`preview/1…4` slots and limits (≤ 1 MB each, PNG / WebP / JPEG by their
bytes). The author can remove or replace them in the dialog like any other
pictures. Why pictures and not live HTML: the marketplace shows previews of
every kind the same way, they need no fonts or code of Flowplan's, and they
pass its existing checks (identified by their bytes, no SVG).
The marketplace may in addition draw its own token-driven view from
`payload/theme.json` (the same scenes; `modules/appearance/ui-theme-preview.ts` is the
reference): that needs only the colours, sizes and radii above.

**Publishing (Flowplan → marketplace).** "Veröffentlichen …" on an own,
workspace or instance theme the person may edit opens the publish dialog
(`GET /api/marketplace/draft?kind=theme&workspace=…&id=<theme id>`), builds
the package (`POST /api/marketplace/package`, form fields `kind=theme`,
`workspaceId`, `id`, `meta`, `preview` × 4) and hands it over as before:
`{type: "flowplan-marketplace-package", name, bytes}` to
`/submit?handover=1` after its `flowplan-marketplace-ready`; or as a file.
Built-in themes cannot be published.

**Installing (marketplace → Flowplan).** "In Flowplan öffnen" posts
`{type: "flowplan-marketplace-template", id, version, bytes, sha256, slug,
title, kind: "theme", author, license, url}` to `<instance>/#marketplace-import`
as for every kind. The import dialog shows the theme with its pictures; "Nur
für mich" installs it as the person's own theme (any member), otherwise as
the workspace's (owners). It is installed, not applied: it is chosen in
Settings → Themes. The import reads the package with the same strict check
(`readPackage` → `validateTheme`), so a package that would not pass is
refused with "Das Theme ist ungültig." / "… nicht gut lesbar."

**What flowplan-marketplace must implement:**

1. Accept `kind: "theme"` in `template.json` (submissions, the official
   seed, admin replacements, the public API's `kind` filter and labels
   "Theme" / "Theme").
2. Kind sanity in the package check: `payload/theme.json` exists, is at most
   16 KB of UTF-8 JSON and passes the validation above (only known keys,
   colours `#rrggbb` / `oklch()`, bundled font ids only – no `custom:`,
   numbers in range, the 4.5:1 contrast of text, secondary and muted on bg,
   surface and sidebar in both modes, of text and secondary on hover, and
   dark text on light surfaces in light, light on dark in dark); no other files under `payload/`.
3. Security scan: nothing that looks like CSS, markup or a URL in any string
   (`url(`, `<`, `{`, `expression(`, `@import`); an unknown key is a block
   finding.
4. Show the four previews as for other kinds; optionally draw the
   token-driven view from `payload/theme.json`.
5. Send `kind: "theme"` in the hand-over message (no change in shape).

## Desktop and mobile apps

They may read `data-theme-bg-light` / `data-theme-bg-dark` on `<html>` (or
`uiTheme.background` of the bootstrap) to paint their start screen in the
theme's background. Nothing in those apps changes yet.
