# Contributing to Flowplan

Thanks for your interest! Bug reports, ideas and pull requests are welcome. Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## Before you start

- **Questions and ideas:** ask in the [Flowplan Discord](https://discord.gg/bCEdB6MPrR).
- **Bugs:** open an issue with steps to reproduce, what you expected and what happened. Include your browser, whether you self-host (and how) and the Flowplan version or image tag.
- **Larger changes:** open an issue first so we can agree on the approach before you invest time.
- **Security issues:** do not open a public issue – see [SECURITY.md](SECURITY.md).

### Reporting with Claude Code

This repository brings skills for [Claude Code](https://code.claude.com/docs) that write a good report with you. They are optional: the forms on GitHub work just as well.

```sh
git clone https://github.com/yannicschuller/flowplan
cd flowplan
claude
```

- `/br <what goes wrong>` drafts a **bug report**, `/fr <your idea>` a **feature request**. Write in your own language and add screenshots or logs if you have them; the issue itself is in English.
- The skill looks in the documentation and in open and closed issues first, then asks only for what is missing.
- You see the draft before anything is sent. The issue is created only after your OK, with your own GitHub account, so Claude Code needs access to GitHub (for example the `gh` command line tool, signed in). Screenshots are attached by hand afterwards.
- `/rtfm <question>` answers a question about using Flowplan from the documentation, with links.

Check the draft for passwords, tokens and personal data: issues are public. Security problems never go through these skills, see [SECURITY.md](SECURITY.md).

## Development setup

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Node.js 24 or newer. Without OIDC settings the development server offers a local example account.

## Pull requests

Every change reaches `main` through a pull request, also the maintainer's: `main` is always green. The flow:

1. Push a short branch and open a pull request against `main`.
2. Turn on **auto-merge** (the button on the pull request, or `gh pr merge --auto --squash <number>`). The pull request then merges by itself as soon as the required checks are green – nobody has to watch it.
3. The required checks, one name each (what the branch ruleset lists): **`test`** (CI: typecheck, unit tests on SQLite, production build, standalone check and budgets – `.github/workflows/ci.yml`), **`browser`** (all shards of the browser specs and the E2EE spec – `browser.yml`) and **`visual`** (visual regression – `visual.yml`). They run on every pull request – on its merge ref, the branch together with `main`, also when the branch is behind – and on every push to `main`. A newer push to the pull request cancels its older runs (their checks end as cancelled, not failed); runs on `main` are never cancelled, so every commit of `main` gets its result. A fourth one, **`screenshots-posted`** (a commit status), stays pending until the screenshot comment for the pull request's newest commit is posted, or no interface file changed: auto-merge waits until the screenshots can be looked at.
4. Bots help on the way: **Generated files** (`regen.yml`) runs `npm run regen` and commits stale generated files to the branch (the checks then run again) – for `main` it collects every half hour into one auto-merge pull request; **Browser specs** renders the UI gallery's scenes of the interface files you changed (and the scenes whose definition in `scripts/gallery/scenes.ts` or `scripts/gallery/scenes/` you changed; at most 16, the rest listed) and **PR screenshots** posts them as one comment on the pull request (desktop and phone, light and dark), updated with every commit; a run that failed because of GitHub's infrastructure (a lost runner, a job never picked up) is retried once (`infra-retry.yml`).
5. A check that fails for real: push a fix to the branch. A visual difference you intended: run Actions → **Visual regression** → Run workflow on your branch with "update"; the new baselines arrive as a commit on the branch.
6. Browser specs without building locally: Actions → **Browser spec** → Run workflow (`browser-spec.yml`) on the branch (it needs main merged in), with the spec files or globs (`tests/browser/chat*.spec.ts`) and desktop, mobile or both – or from the command line: `gh api -X POST repos/yannicschuller/flowplan/actions/workflows/browser-spec.yml/dispatches -f ref=<branch> -f 'inputs[specs]=tests/browser/chat.spec.ts' -f 'inputs[project]=both'`.
7. A new API action goes into the rights matrix (`tests/rights/<area>.ts`): who may do it and a valid input. `tests/rights-coverage.test.ts` fails without it. A new address of the API gets a case in `tests/rights/routes-*.ts` (`tests/rights-routes.test.ts`); `tests/rights/matrix.ts` says what every role is tried with.
8. Several open pull requests that keep falling behind each other: `node scripts/combine-prs.mjs 1312 1327` makes the branch `batch/1312-1327` from `origin/main`, merges each pull request's head into it, settles conflicts in generated files (`npm run regen`) and in the catalogues in `locales/` (both sides' keys, then `npm run regen`, which runs `npm run i18n`), stops on any other conflict (resolve it, `git commit`, run the same command again: merged pull requests are skipped) and prints the commands to push the branch and open its pull request. Close the single pull requests once the combined one is merged.
9. One pull request whose merge with `main` conflicts: `node scripts/bring-main.mjs <branch>` merges `origin/main` into the branch in a scratch worktree (your checkout stays as it is), settles generated files (main's version, then `npm run regen`), the catalogues in `locales/` (both sides' keys) and `lib/db.ts` where both sides only added migrations (both kept, main's first), moves the version markers of an unreleased version in `docs/content` and `lib/openapi.ts` to the next release (from `.claude/rules.md`, or `--since X.Y.Z`), runs `npm run regen:docs` and `npm run regen`, commits and pushes. Any other conflict stops it with the files listed: resolve them in the worktree, `git add`, then run it again with `--continue --worktree <dir>`. `--dry-run` does everything but the push.

Direct pushes to `main` are left to the release workflow (and emergencies). Pull requests from forks work the same way, except that the bots cannot push to a fork's branch: run `npm run regen` yourself when `check:fast` reports a stale file.

- Keep changes focused; one topic per pull request.
- Match the surrounding code: naming, comment density, no new dependencies without a reason.
- Add or update tests: core logic in `tests/*.test.ts`, user-facing behaviour in `tests/browser/*.spec.ts` (desktop and mobile).
- Before pushing, run `npm run check:fast` (under a minute): the guard tests that need no database or build and otherwise fail only after CI's 10–17 minutes – gallery coverage, React's rules for hooks, the French style rules, CSS custom properties, release notes, the i18n checks, the documentation's content checks (`tests/docs-content.test.ts`) stale generated files (`npm run regen` writes them all: the i18n catalogues, the SDK, the PostgreSQL schema, `facts.json`, the feature catalogue …) and `lib/ai/help-docs.json` against `docs/content/docs`.
- `npm run lint` checks React's two rules for hooks with [oxlint](https://oxc.rs) (half a second; `tests/lint-hooks.test.ts` runs it in CI): a hook called in a condition, and an effect, memo or callback that reads a value its list of dependencies does not name – it works with an old one then. The warnings there were when the check came are listed in `scripts/lint-hooks-known.json`, how many per file; the list may only shrink, and `npm run regen` takes out what is gone. For a new warning name the value in the list, or say above it why not: `// eslint-disable-next-line react-hooks/exhaustive-deps -- on mount only`.
- Run `npm run typecheck`, `npm test` and, for UI changes, the relevant browser tests. Never point tests at a data directory you care about – browser tests need a server with its own `FLOWPLAN_DATA_DIR`.
- Update the documentation in `docs/` when behaviour changes, in the same pull request: the pages are `docs/content/docs/<page>.md` (German) and `docs/content/docs/en/<page>.md` (English), images go to `docs/public/screenshots`. Mark new or changed sections with the next server version (`{since=X.Y.Z}`), then run `npm run regen:docs` (in-app help and reference data) and commit the result. The site around them – rendering, search, navigation – is [flowplan-docs](https://github.com/yannicschuller/flowplan-docs) (a new page also needs its place in the navigation there); it fetches `docs/` at build time and deploys when `docs/` changes on `main`.
- A change people will notice adds its release note as a file of its own: `release-notes/unreleased/<short-slug>.json` with one item – `{ "section": "fixes", "de": "…", "en": "…", "issues": [123] }` (`section`: `breaking`, `security`, `features`, `improvements` or `fixes`; one short plain line per language, optional `fr` and `zh`). Never edit `release-notes/<version>.json`: the release collects the fragments into it. One file per change means pull requests never conflict over the notes; `tests/release-notes.test.ts` (part of `npm run check:fast`) checks them. Until the release, "Neu in Flowplan" reads them as the next version's notes.
- New UI strings are written in German and English side by side (`t("Anmelden", "Sign in")`). Run `npm run i18n` afterwards: it adds them to the catalogues in `locales/`, where further languages (French and Simplified Chinese so far) translate the English text; missing translations show in English. The English text is British (colour, organise, licence); American spellings for English (US) are generated from it with `lib/american-english.mjs`, and `tests/american-english.test.ts` reports a mixture.

## CSS scale

Same elements look the same (#1354). New CSS in `app/*.css` takes its corners, font sizes and colours from the tokens in `app/globals.css` – `--radius-xs|sm|md|lg|full`, `--text-xs|sm|md|base|lg|xl`, the colour tokens – and its control heights and gaps from `--control-sm|md|lg|touch` and `--space-1` … `--space-8` (DESIGN.md "Skala"). `tests/css-scale.test.ts` counts raw px corners (above 2 px), px font sizes and hex colours per style sheet; the places that are still raw are listed in `tests/fixtures/css-scale-allowlist.json`, and that list may only shrink. A file with more raw values than listed fails the test; after moving one onto the tokens, `node --import tsx scripts/css-scale.ts` lowers its counts (it never raises one). Custom property definitions (`--x: …`) are tokens and don't count.

## Browser tests

`npm run test:browser -- tests/browser/journal.spec.ts` runs one or more browser specs against a server of their own: a fresh data folder and build directory, a free port, `APP_URL` and `FLOWPLAN_DATA_DIR` set, Playwright pointed at it (with `/opt/pw-browsers/chromium` when that exists). It waits for `/api/health`, and at the end stops only the server it started.

| Option | |
| --- | --- |
| `--repeat <n>` | Every test n times, to find flaky ones |
| `--build` | The production build of the browser specs (`npm run build:e2e`, as in CI) instead of the development server: longer to start, several times faster per test |
| anything else | Passed to Playwright, e.g. `--project=desktop`, `-g "title"` |

CI runs all specs against that production build on every pull request and push to `main` (`.github/workflows/browser.yml`, the required check `browser`): one `npm run build:e2e`, shared by 12 runners as an artifact; on each, `TEST_SERVERS=2 FLOWPLAN_DATA_DIR=/tmp/flowplan-inline-e2e.local npm run test:e2e` starts two servers of it, one per Playwright worker, each with its own port and data folder, and runs its share of the spec files with one retry. Which files go to which runner follows from how long they take (`scripts/test-split.mjs`, for `npm test` and `npm run test:db` as well); a new file needs no entry. When the runners drift apart: save the logs of one run's jobs and run `node scripts/test-split.mjs learn <logs>`. Every night the same runs every spec twice (`--repeat-each=2`) and writes a **flake report** – per test how often it passed at once, passed only on the retry or failed – into the run's summary and the artifact `flake-report`; flaky specs land in the one open issue "Flaky browser specs" (`scripts/flake-report.mjs`). Actions → Browser specs → Run workflow with "nightly" does the same by hand.

## UI gallery

`npm run gallery` puts every page, dialog, menu and popover of the app on one HTML page – desktop and phone, light and dark – to spot quickly where something does not fit. The same page is published every night from main at **[gallery.flowplan.org](https://gallery.flowplan.org)** (see "The nightly site" below). It starts the production build with an empty data directory (built once with `npm run build` if there is none; `--build` rebuilds), seeds an account with example content like the visual tests (in English), clicks through the scenes in `scripts/gallery/scenes.ts` and `scripts/gallery/scenes/` (a file per area; new scenes go there) with Playwright and writes `gallery-out/index.html` (git-ignored; open it in the browser or pass `--open`) with the screenshots as PNG in `shots/`, WebP thumbnails in `thumbs/` and everything the page lists in `manifest.json`. Nothing of it is served by the app.

The gallery is recorded **in English only** – the interface (a browser with the process locale `en_US.UTF-8`, context locale `en-US`, `Accept-Language: en-US`) and the example content (`scripts/gallery/seed.ts`, the English half of `CONTENT` in `scripts/production-server.mjs`, the texts in the scenes) – so that everyone who looks at it can read it, voters on vote.flowplan.org included. The time zone is Europe/Berlin. Scenes click by the English text of the `t("Deutsch", "English")` pairs; a scene's own content is English too. The visual tests and quality budgets keep the German example content. To check a screen in German, see the design-review skill (`.claude/skills/design-review/SKILL.md`).

| Flag | |
| --- | --- |
| `--only <text>` | Scenes whose id, title or group contains the text (repeatable, comma-separated), e.g. `--only dialogs,record` |
| `--scene <id>` | Exactly these scenes by id (repeatable, comma-separated), e.g. `--scene home,share` |
| `--dist <dir>` | The build to start: `.next` (default) or `.next-e2e` (`npm run build:e2e`, as the pull requests' screenshots do) |
| `--desktop`, `--phone`, `--light`, `--dark` | Only these variants (default all four) |
| `--concurrency <n>` | Scenes in parallel (default 4) |
| `--out <dir>` | Output directory (default `gallery-out/`) |
| `--url <origin>` (or `--dev`) | A running server, e.g. `npm run dev`, instead of the build; signs up a new account there (sign-up must be open; the admin scenes need the first account) |
| `--serve`, `--session <file>` | `--serve` starts and seeds a server and waits; other runs reuse it with `--session gallery-out/session.json` – quick while writing a scene |
| `--list` | List the scenes |
| `--webp` | Full screenshots as WebP (quality 80) instead of PNG – about a third of the size; the nightly site uses it |
| `--compare <site or dir>` | Compare with a previous run – a published site (`https://gallery.flowplan.org`) or an output directory – and fill the "Changed" view |
| `--cname <domain>` | Also write `CNAME` and a `robots.txt` that keeps search engines out (GitHub Pages) |

The page uses the app's own colours and type (the tokens of `app/globals.css`, light and dark – it follows the system, the button at the top right switches), filters by group, device, theme and text (`/` jumps to the search), shows the selected variants of a scene side by side and opens a screenshot full size: ← → step through, Space shows the actual size, Esc closes; `#<scene-id>` links to a scene, `#<scene-id>--phone-dark` opens one screenshot. The grid loads small WebP thumbnails (480 px wide for desktop, 240 for phone), the full image only in the viewer. A scene that fails does not stop the run: its card is red with the error and shows what was on screen. A scene has 45 s for its steps and 90 s in all (its browser context, the screenshot, closing); one that takes longer is given up as failed, and a browser that crashes is started again (up to three times), so nothing holds up the run. Each scene is `{ id, group, title, path, steps }` – `steps` clicks its way there with the same accessible locators as `tests/browser` – and names the component files it shows in `covers`. `tests/gallery-coverage.test.ts` fails when a component renders a dialog, menu or popover (`<Modal>`, `role="dialog"`/`"menu"`) that neither a scene covers nor `scripts/gallery/uncovered.json` lists: add a scene for a new dialog, or list it there.

### The nightly site

`.github/workflows/gallery.yml` runs the gallery every night at 03:47 UTC on main against a production build and publishes it with GitHub Pages at [gallery.flowplan.org](https://gallery.flowplan.org) (`--webp --compare https://gallery.flowplan.org --cname gallery.flowplan.org`): about 730 screenshots, roughly 40 MB (up to twice that on a night when everything changed: the previous images come along), in about 25 minutes. It shows only the seeded example content of a throwaway server – no real accounts, no secrets, nothing of the runner's environment – and needs no secret beyond the workflow's own token. Search engines are kept out (`robots.txt`, `noindex`). To rebuild it by hand: Actions → **UI gallery** → Run workflow (on main; a run on another branch builds the site as the artifact `github-pages` without publishing it).

**Changed since the night before.** Every screenshot gets a hash of its pixels in `manifest.json`. At the start the run fetches the published `manifest.json`; a screenshot with the same hash is unchanged. For the others it compares the thumbnails pixel by pixel (YIQ colour distance as in pixelmatch, threshold 0.1, so WebP noise and anti-aliasing do not count) and calls a screenshot changed when at least 12 pixels and more than 0.05 % of the thumbnail differ (`scripts/gallery/compare.ts`, tested in `tests/gallery-compare.test.ts`). The previous images of changed and removed screenshots are copied into the new site (`before/`), so the **Changed** tab still shows before and after – side by side, and in the viewer as a slider, before or after (B toggles) – once last night's site is replaced. New and removed scenes are listed there too. The first run, or one whose previous manifest cannot be read, says so and lists nothing. Locally: `npm run gallery -- --only settings --out /tmp/g1`, change something, then `npm run gallery -- --only settings --compare /tmp/g1 --out /tmp/g2`.

### States, ways and axe-core (on request)

What the nightly site does not show runs only on request: Actions → **Interface check** → Run workflow (`.github/workflows/interface-check.yml`), never on a pull request, not a required check. The pictures come as artifacts (open `site/index.html`); nothing of it is published or compared.

- **states** (`npm run gallery -- --set states`): 22 main views with an untidy workspace of its own (`scripts/gallery/states/seed.ts`: names without a space to break, empty fields, 2,000 records in one database, pages nine levels deep, German and Russian words) – full, empty, eleven seconds without an answer, with error 500, when saving fails, for someone who may only read, locked, and in German, Russian and Polish (`scripts/gallery/states/scenes.ts`).
- **ways** (`npm run gallery -- --set ways`): five complete ways with a picture per step (`ctx.shot`): first shared page, import, task with a reminder, guest, offline (`scripts/gallery/states/ways.ts`).
- **axe** (`npm run gallery -- --axe axe.json --no-shots`): axe-core over every scene of the ordinary gallery. `node --import tsx scripts/gallery/axe-check.ts axe.json` sums it up by cause – rule and place in the interface, not per scene – and fails for one that is not in `scripts/gallery/axe-known.json`, and for a listed one that is gone: take it out with `--shrink`. The list may only shrink. On a pull request, `browser.yml` runs it over the scenes of the changed files (the ones of the screenshot comment) and the check `browser` fails for a new cause; every scene is looked at once a week on `main`.

`--shard 2/8` takes every eighth scene, for several machines.

## UI building blocks

The same element should look the same everywhere (#1354). New UI uses the shared blocks of `components/ui-kit` (styles in `app/ui-kit.css`, on the scale of corners `--radius-*`, control heights `--control-*`, spacing `--space-*` and the `--text-*` sizes; colours only through the tokens of `app/globals.css`, so light and dark follow) instead of a class of its own; existing screens move over one area per pull request. All blocks, in every variant and state, are on the page `/ui-kit` (signed in, not linked from the app), which the gallery scene `ui-kit` (group "Design system") records.

| Block | For |
| --- | --- |
| `Button` | Every labelled button: `variant` primary (the one main action of a view or dialog), secondary (the others), ghost (quiet actions in toolbars and rows), danger (deleting for good); `size` sm, md, lg; `icon`, `shortcut` (a `<kbd>`, hidden on touch screens), `loading`. `type="button"` unless you pass another. |
| `IconButton` | A button with only an icon; `label` is required (name and tooltip); `pressed` for toggles, `active` for the open menu or tool. |
| `ConfirmButton`, `CopyButton` (`components/confirm-button.tsx`) | A button whose result would otherwise not show (copy, send, test, sync, save in a form that stays open): green area, check mark and `done` label for two seconds, at the same width. Only for `onClick` that returns `true`, so return `false` after an error you showed yourself; a form's submit button takes the `state` of `useConfirm()` or `confirmOf(useSaveButton())`. Name what really happened ("Queued", not "Sent"). Not for menu entries, buttons that close their dialog, and switches (`SaveState`). |
| `Chip` | Filters, tags and toolbar chips: `icon`, `caret` for one that opens a popover, `pressed` when a filter is on, `onRemove` with its own `removeLabel`. |
| `CountBadge` | A count at the end of a row: quiet by default, `emphasis` for what needs attention (unread); `label` reads out what it counts ("3 due today") in place of the bare number. |
| `ListRow` | A row of icon, title (cut short), `subtitle`, `count` and `actions` (shown on hover and focus, always on touch screens) in the sidebar, settings, inbox, menus and pickers; `active` is the calm grey surface with `aria-current`; `href` makes it a link; `level`, `expanded`/`onToggle` and `leaf` for trees, with a guide line per level. |
| `SectionHeader` | The small-caps title above a group of rows, with `actions` (+, …) and an optional fold toggle; `heading` (2, 3) makes the title a heading (a panel's own title). |
| `EmptyState` | Nothing to show yet: icon, title, one line of text, an optional action; `size="sm"` in panels and popovers. |
| `DialogHeader`, `SheetHeader` | The heading of a dialog or bottom sheet with the markup of the shared `Modal` (`components/ui.tsx`): title, subtitle, close button, actions. Prefer the `Modal` itself; use these where a dialog draws its own. |
| `MenuContent`, `MenuSubContent` | Every dropdown and context menu (`components/menu-sheet.tsx`) instead of Radix's `Dropdown.Content` / `Dropdown.SubContent`: the same menu on wide screens, on phones the one bottom sheet of the dialogs (handle, `SheetHeader`, swipe down, plain 44 px rows); submenus stay popovers. A `Modal` is a sheet on phones by default (`sheet={false}` only for what fills the screen anyway); `ContextMenu` (`components/context-menu.tsx`) is one too. Haptics only through `haptic()` (`lib/haptics.ts`). |

Each block's props carry the UI text: translate it with `t()` where you use the block. Tests: `tests/ui-kit.test.ts`.

## Feature media

The cards in **Settings → Features** (and the website's configurator, through `feature-catalog.json`) show a picture of each building block: a still and a short silent loop that plays while the card is hovered or focused, or after a tap (#837). `npm run feature-media` makes them: for every block a scripted demo in `scripts/feature-media/demos.ts` runs on the production build with example content made for it, a fixed clock (Thursday, 15 October 2026, 09:30 in Berlin – the browser's through Playwright, the throwaway server's through `scripts/feature-media/server-clock.cjs`) and no network (the AI demo answers from a local stand-in). Chromium's frames become the loop with ffmpeg, the still with sharp:

| | |
| --- | --- |
| Still | `public/features/<de\|en>/<id>[-dark].webp`, 1280×800 (an 832×520 window at 1.54×), at most 200 KB |
| Loop | `public/features/<de\|en>/<id>[-dark].webm`, VP9, 960×600, 25 fps, 4–6 s plus a half-second fade back to the start, no audio track, at most 300 KB |
| Languages | German and English; every other language shows the English pictures (`mediaLocaleOf`) – each further language would add about 4 MB to the image |
| Budget | all files together at most 12 MB (what the Docker image grows by) |

The script writes the files, then the list in `lib/feature-media.ts` (only blocks with every file; a card without shows its icon) and `feature-catalog.json`, and checks everything. Commit the three together. It needs a standalone build (`npm run build:e2e`, or `npm run build`; `--dist` picks one), ffmpeg with libvpx-vp9 on the PATH and Chromium (as the visual tests); a full run takes about 25 minutes.

| Flag | |
| --- | --- |
| `--only <ids>` | Only these blocks (comma-separated), e.g. `--only flashcards,journal` |
| `--lang de\|en`, `--theme light\|dark` | Only this language or theme |
| `--check` | Only check: every block has all eight files, sizes and formats (read from the files' headers), list and catalogue match – exit 1 otherwise |
| `--keep-frames` | Keep the recorded frames, each still as PNG and, for a demo that fails, a screenshot of where it stopped (in the system's temp folder) |
| `--review <dir>` | Also a contact sheet of every still and three sample loops |
| `--list` | List the demos |

`tests/feature-media.test.ts` runs the same check in CI (`npm test`), so a missing or oversized file, a stray one or a list out of step fails the build. The release workflow does not regenerate the media (it would need ffmpeg and half an hour of recording for every release): regenerate them when a block's screen changes visibly, and before a release that changed many screens. To write or change a demo, run it alone with `--only <id> --lang en --theme light --keep-frames` and look at the frames; demos click by the accessible names in both languages (`ctx.tx("Deutsch", "English")`).

## Translations

Every language beyond German and English is a JSON catalogue in `locales/`, keyed by the English text. To add one, run `npm run i18n -- --add it`, translate `locales/it.json` (by hand or with any tool that reads JSON key-value files, using `locales/en.json` as the source) and register the language in `lib/i18n.ts` and `lib/i18n-catalogs.ts`. Keep placeholders like `{0}` and HTML tags unchanged; `npm run i18n -- --check` reports progress and broken placeholders. Details: [Languages and translations](https://docs.flowplan.org/languages).

## Shared facts

The website and the documentation quote counts – "ten views", "23 property types", "19 question types", the languages – that must not drift from the code. `lib/facts.ts` counts them from the sources themselves (the view and property enums in `lib/database-schema.ts`, `surveyTypes` in `lib/survey.ts`, `LANGUAGES` in `lib/i18n.ts`, the callout kinds, the export formats, the template catalogue) and `npm run facts` writes them to `facts.json` in the repository root. Commit that file with the change that moved a number: `tests/facts.test.ts` fails when it is out of date. The two sites ([flowplan-website](https://github.com/yannicschuller/flowplan-website), [flowplan-docs](https://github.com/yannicschuller/flowplan-docs)) fetch the raw file from the main branch at build time (`https://raw.githubusercontent.com/yannicschuller/flowplan/main/facts.json`) and read the top-level numbers (`views`, `fieldTypes`, `questionTypes`, `languages`, …); `names` lists the members behind each count, for texts that enumerate them.

By contributing you agree that your contributions are licensed under the [AGPL-3.0](LICENSE).

## Releases

Maintainers release from GitHub: **Actions → Release → Run workflow**, then choose `patch`, `minor` or `major`. The workflow raises the version in `package.json`, collects the fragments of `release-notes/unreleased/` into `release-notes/1.2.3.json` (and deletes them) in the release commit, tags `v1.2.3`, writes the release notes and `CHANGELOG.md` from those notes and the commit messages since the last release (so write them as clear English sentences) and publishes the image as `latest`, `1.2.3`, `1.2` and `1`. **Actions → Docker image → Run workflow** builds `beta` by hand.

## Continuous integration

CI, image builds and releases run on GitHub's own runners. The workflows other Flowplan repositories share (spam guard, retry after infrastructure failures) are reusable ones in this repository: see [`.github/workflows/README.md`](.github/workflows/README.md). The `:beta` image is built on request (Actions → Docker image) and by itself at 08:00, 13:00 and 21:00 Berlin time when `main` changed since the last beta and its required checks are green (`beta.yml`). Only the maintainer can build images or publish releases; the visual regression tests run on GitHub's `ubuntu-latest`, where their baselines are made (Actions → Visual regression → Run workflow with “update” makes new ones). Changes to `.github/` (workflows, settings) need the maintainer's review.
