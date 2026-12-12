# Contributing to Flowplan

Thanks for your interest! Bug reports, ideas and pull requests are welcome. Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## Before you start

- **Questions and ideas:** ask in the [Flowplan Discord](https://discord.gg/bCEdB6MPrR).
- **Bugs:** open an issue with steps to reproduce, what you expected and what happened. Include your browser, whether you self-host (and how) and the Flowplan version or image tag.
- **Larger changes:** open an issue first so we can agree on the approach before you invest time.
- **Security issues:** do not open a public issue – see [SECURITY.md](SECURITY.md).

## Development setup

```sh
pnpm install --frozen-lockfile
cp .env.example .env.local
pnpm run dev
```

Node.js 24 or newer. Without OIDC settings the development server offers a local example account.

## Application runtime

Run `pnpm build` to generate the production client, SSR and Node server under `dist/`. Run `pnpm start` from the checkout. Keep persistent data outside build directories. The default is `./data` relative to the launching process. To run the packaged app elsewhere, copy the complete directory and start `node server.js` with an absolute `FLOWPLAN_DATA_DIR` and the public `APP_URL`.

TanStack Start generates `src/routeTree.gen.ts` during development and builds. Include the generated file when changing routes. The HTTP and workspace contracts are exercised by `pnpm test:contracts` after the production build. Use `pnpm build:e2e` for browser tests only.

## Lint and formatting

`pnpm lint` runs the CSS and shadcn checks used in CI. For a stricter local check, run `pnpm lint:strict` instead. It adds React, TypeScript, import, accessibility, Promise and anti-slop rules. Run `pnpm test:lint` to test the local anti-slop plugin.

`oxlint.strict.mjs` reads the base config directly to preserve its ignore patterns and shadcn settings. It runs oxlint-tailwindcss on the same files as shadcn, which handles unknown classes with per-folder allowances. The strict check accepts Playwright's `.spec.ts` names and exempts `node:test` registrations from the floating Promise rule.

`pnpm format:check` reports files that differ from Oxfmt's output. To format a specific file, run `pnpm exec oxfmt --write path/to/file.ts`. Avoid formatting the entire checkout because upstream tests are tracked by content hash.

## Pull requests

- Keep changes focused; one topic per pull request.
- Match the surrounding code: naming, comment density, no new dependencies without a reason.
- Add or update tests: core logic in `tests/*.test.ts`, user-facing behaviour in `tests/browser/*.spec.ts` (desktop and mobile).
- Before pushing, run `pnpm run check:fast` (under a minute): the guard tests that need no database or build and otherwise fail only after CI's 10–17 minutes – gallery coverage, the French style rules, CSS custom properties, release notes, the i18n checks, and `modules/ai/help-docs.json` against a local flowplan-docs checkout (`FLOWPLAN_DOCS_DIR`, or `../flowplan-docs`; skipped without one).
- Run `pnpm run typecheck`, `pnpm test` and, for UI changes, the relevant browser tests. `pnpm test` bundles the test files first (`scripts/test.mjs`, about half the CPU time); `pnpm test tests/a.test.ts` runs single files, `pnpm run test:tsx` everything from the sources. Never point tests at a data directory you care about – browser tests need a server with its own `FLOWPLAN_DATA_DIR`.
- Update the documentation ([flowplan-docs](https://github.com/yannicschuller/flowplan-docs)) when behaviour changes.
- New UI strings are written in German and English side by side (`t("Anmelden", "Sign in")`). Run `pnpm run i18n` afterwards: it adds them to the catalogues in `locales/`, where further languages (French and Simplified Chinese so far) translate the English text; missing translations show in English.

## Browser tests

`pnpm run test:browser tests/browser/journal.spec.ts` runs one or more browser specs against a server of their own: a fresh data folder and build directory, a free port, `APP_URL` and `FLOWPLAN_DATA_DIR` set, Playwright pointed at it (with `/opt/pw-browsers/chromium` when that exists). It waits for `/api/health`, and at the end stops only the server it started.

| Option | |
| --- | --- |
| `--repeat <n>` | Every test n times, to find flaky ones |
| `--build` | The production build of the browser specs (`pnpm run build:e2e`, as in CI) instead of the development server: longer to start, several times faster per test |
| anything else | Passed to Playwright, e.g. `--project=desktop`, `-g "title"` |

CI runs all specs against that production build (Actions → Browser specs; also nightly): `pnpm run build:e2e`, then `TEST_SERVERS=2 FLOWPLAN_DATA_DIR=/tmp/flowplan-inline-e2e.local pnpm run test:e2e` starts two servers of it, one per Playwright worker, each with its own port and data folder.

## UI gallery

`pnpm run gallery` puts every page, dialog, menu and popover of the app on one HTML page – desktop and phone, light and dark – to spot quickly where something does not fit. The same page is published every night from main at **[gallery.flowplan.org](https://gallery.flowplan.org)** (see "The nightly site" below). It starts the production build with an empty data directory (built once with `pnpm run build` if there is none; `--build` rebuilds), seeds an account with example content like the visual tests (in English), clicks through the scenes in `scripts/gallery/scenes.ts` with Playwright and writes `gallery-out/index.html` (git-ignored; open it in the browser or pass `--open`) with the screenshots as PNG in `shots/`, WebP thumbnails in `thumbs/` and everything the page lists in `manifest.json`. Nothing of it is served by the app.

The gallery is recorded **in English only** – the interface (a browser with the process locale `en_US.UTF-8`, context locale `en-US`, `Accept-Language: en-US`) and the example content (`scripts/gallery/seed.ts`, the English half of `CONTENT` in `scripts/production-server.mjs`, the texts in the scenes) – so that everyone who looks at it can read it, voters on vote.flowplan.org included. The time zone is Europe/Berlin. Scenes click by the English text of the `t("Deutsch", "English")` pairs; a scene's own content is English too. The visual tests and quality budgets keep the German example content. To check a screen in German, see the design-review skill (`.claude/skills/design-review/SKILL.md`).

| Flag | |
| --- | --- |
| `--only <text>` | Scenes whose id, title or group contains the text (repeatable, comma-separated), e.g. `--only dialogs,record` |
| `--desktop`, `--phone`, `--light`, `--dark` | Only these variants (default all four) |
| `--concurrency <n>` | Scenes in parallel (default 4) |
| `--out <dir>` | Output directory (default `gallery-out/`) |
| `--url <origin>` (or `--dev`) | A running server, e.g. `pnpm run dev`, instead of the build; signs up a new account there (sign-up must be open; the admin scenes need the first account) |
| `--serve`, `--session <file>` | `--serve` starts and seeds a server and waits; other runs reuse it with `--session gallery-out/session.json` – quick while writing a scene |
| `--list` | List the scenes |
| `--webp` | Full screenshots as WebP (quality 80) instead of PNG – about a third of the size; the nightly site uses it |
| `--compare <site or dir>` | Compare with a previous run – a published site (`https://gallery.flowplan.org`) or an output directory – and fill the "Changed" view |
| `--cname <domain>` | Also write `CNAME` and a `robots.txt` that keeps search engines out (GitHub Pages) |

The page uses the app's own colours and type (the tokens of `app/globals.css`, light and dark – it follows the system, the button at the top right switches), filters by group, device, theme and text (`/` jumps to the search), shows the selected variants of a scene side by side and opens a screenshot full size: ← → step through, Space shows the actual size, Esc closes; `#<scene-id>` links to a scene, `#<scene-id>--phone-dark` opens one screenshot. The grid loads small WebP thumbnails (480 px wide for desktop, 240 for phone), the full image only in the viewer. A scene that fails does not stop the run: its card is red with the error and shows what was on screen. A scene has 45 s for its steps and 90 s in all (its browser context, the screenshot, closing); one that takes longer is given up as failed, and a browser that crashes is started again (up to three times), so nothing holds up the run. Each scene is `{ id, group, title, path, steps }` – `steps` clicks its way there with the same accessible locators as `tests/browser` – and names the component files it shows in `covers`. `tests/gallery-coverage.test.ts` fails when a component renders a dialog, menu or popover (`<Modal>`, `role="dialog"`/`"menu"`) that neither a scene covers nor `scripts/gallery/uncovered.json` lists: add a scene for a new dialog, or list it there.

### The nightly site

`.github/workflows/gallery.yml` runs the gallery every night at 03:47 UTC on main against a production build and publishes it with GitHub Pages at [gallery.flowplan.org](https://gallery.flowplan.org) (`--webp --compare https://gallery.flowplan.org --cname gallery.flowplan.org`): about 730 screenshots, roughly 40 MB (up to twice that on a night when everything changed: the previous images come along), in about 25 minutes. It shows only the seeded example content of a throwaway server – no real accounts, no secrets, nothing of the runner's environment – and needs no secret beyond the workflow's own token. Search engines are kept out (`robots.txt`, `noindex`). To rebuild it by hand: Actions → **UI gallery** → Run workflow (on main; a run on another branch builds the site as the artifact `github-pages` without publishing it).

**Changed since the night before.** Every screenshot gets a hash of its pixels in `manifest.json`. At the start the run fetches the published `manifest.json`; a screenshot with the same hash is unchanged. For the others it compares the thumbnails pixel by pixel (YIQ colour distance as in pixelmatch, threshold 0.1, so WebP noise and anti-aliasing do not count) and calls a screenshot changed when at least 12 pixels and more than 0.05 % of the thumbnail differ (`scripts/gallery/compare.ts`, tested in `tests/gallery-compare.test.ts`). The previous images of changed and removed screenshots are copied into the new site (`before/`), so the **Changed** tab still shows before and after – side by side, and in the viewer as a slider, before or after (B toggles) – once last night's site is replaced. New and removed scenes are listed there too. The first run, or one whose previous manifest cannot be read, says so and lists nothing. Locally: `pnpm run gallery --only settings --out /tmp/g1`, change something, then `pnpm run gallery --only settings --compare /tmp/g1 --out /tmp/g2`.

## Feature media

The cards in **Settings → Features** (and the website's configurator, through `feature-catalog.json`) show a picture of each building block: a still and a short silent loop that plays while the card is hovered or focused, or after a tap (#837). `pnpm run feature-media` makes them: for every block a scripted demo in `scripts/feature-media/demos.ts` runs on the production build with example content made for it, a fixed clock (Thursday, 15 October 2026, 09:30 in Berlin – the browser's through Playwright, the throwaway server's through `scripts/feature-media/server-clock.cjs`) and no network (the AI demo answers from a local stand-in). Chromium's frames become the loop with ffmpeg, the still with sharp:

| | |
| --- | --- |
| Still | `public/features/<de\|en>/<id>[-dark].webp`, 1280×800 (an 832×520 window at 1.54×), at most 200 KB |
| Loop | `public/features/<de\|en>/<id>[-dark].webm`, VP9, 960×600, 25 fps, 4–6 s plus a half-second fade back to the start, no audio track, at most 300 KB |
| Languages | German and English; every other language shows the English pictures (`mediaLocaleOf`) – each further language would add about 4 MB to the image |
| Budget | all files together at most 12 MB (what the Docker image grows by) |

The script writes the files, then the list in `modules/feature-modules/feature-media.ts` (only blocks with every file; a card without shows its icon) and `feature-catalog.json`, and checks everything. Commit the three together. It needs a standalone build (`pnpm run build:e2e`, or `pnpm run build`; `--dist` picks one), ffmpeg with libvpx-vp9 on the PATH and Chromium (as the visual tests); a full run takes about 25 minutes.

| Flag | |
| --- | --- |
| `--only <ids>` | Only these blocks (comma-separated), e.g. `--only flashcards,journal` |
| `--lang de\|en`, `--theme light\|dark` | Only this language or theme |
| `--check` | Only check: every block has all eight files, sizes and formats (read from the files' headers), list and catalogue match – exit 1 otherwise |
| `--keep-frames` | Keep the recorded frames, each still as PNG and, for a demo that fails, a screenshot of where it stopped (in the system's temp folder) |
| `--review <dir>` | Also a contact sheet of every still and three sample loops |
| `--list` | List the demos |

`tests/feature-media.test.ts` runs the same check in CI (`pnpm test`), so a missing or oversized file, a stray one or a list out of step fails the build. The release workflow does not regenerate the media (it would need ffmpeg and half an hour of recording for every release): regenerate them when a block's screen changes visibly, and before a release that changed many screens. To write or change a demo, run it alone with `--only <id> --lang en --theme light --keep-frames` and look at the frames; demos click by the accessible names in both languages (`ctx.tx("Deutsch", "English")`).

## Translations

Every language beyond German and English is a JSON catalogue in `locales/`, keyed by the English text. To add one, run `pnpm run i18n --add it`, translate `locales/it.json` (by hand or with any tool that reads JSON key-value files, using `locales/en.json` as the source) and register the language in `modules/i18n/i18n.ts` and `modules/i18n/i18n-catalogs.ts`. Keep placeholders like `{0}` and HTML tags unchanged; `pnpm run i18n --check` reports progress and broken placeholders. Details: [Languages and translations](https://docs.flowplan.org/languages).

## Shared facts

The website and the documentation quote counts – "ten views", "23 property types", "19 question types", the languages – that must not drift from the code. `modules/api/facts.ts` counts them from the sources themselves (the view and property enums in `modules/databases/database-schema.ts`, `surveyTypes` in `modules/database-model/survey.ts`, `LANGUAGES` in `modules/i18n/i18n.ts`, the callout kinds, the export formats, the template catalogue) and `pnpm run facts` writes them to `facts.json` in the repository root. Commit that file with the change that moved a number: `tests/facts.test.ts` fails when it is out of date. The two sites ([flowplan-website](https://github.com/yannicschuller/flowplan-website), [flowplan-docs](https://github.com/yannicschuller/flowplan-docs)) fetch the raw file from the main branch at build time (`https://raw.githubusercontent.com/anhdd-kuro/knote/main/facts.json`) and read the top-level numbers (`views`, `fieldTypes`, `questionTypes`, `languages`, …); `names` lists the members behind each count, for texts that enumerate them.

By contributing you agree that your contributions are licensed under the [AGPL-3.0](LICENSE).

## Releases

Maintainers release from GitHub: **Actions → Release → Run workflow**, then choose `patch`, `minor` or `major`. The workflow raises the version in `package.json`, tags `v1.2.3`, writes the release notes and `CHANGELOG.md` from the commit messages since the last release (so write them as clear English sentences) and publishes the image as `latest`, `1.2.3`, `1.2` and `1`. **Actions → Docker image → Run workflow** builds `beta` by hand.

## Continuous integration

CI, image builds and releases run on GitHub's own runners. Only the maintainer can build images or publish releases; the visual regression tests run on GitHub's `ubuntu-latest`, where their baselines are made (Actions → Visual regression → Run workflow with “update” makes new ones). Changes to `.github/` (workflows, settings) need the maintainer's review.
