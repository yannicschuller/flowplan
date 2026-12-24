---
name: sync-upstream
description: Bring new upstream commits (yannicschuller/flowplan) into this fork's modules/ layout – map new upstream files, read the port list, run the skill's sync-upstream.mjs, resolve conflicts and port changes into code the fork moved or rewrote, split new areas into modules, give new screens K-Note's Notion-style design, untangle the new modules, update the mapping, and verify with the full suite, browser specs and gallery pictures. Also says what a fork refactor must record so the next sync finds its code. Use when the user says "sync upstream", "merge upstream", "cập nhật upstream", "lấy commit upstream", asks what upstream changed, hands you a port list, or when `git fetch upstream` shows new commits.
---

# /sync-upstream – upstream commits into the modules layout

Upstream keeps its sources in `lib/` and `components/`; the fork moved them to `modules/<m>/` and has since cut some files apart. A plain `git merge` conflicts everywhere. [sync-upstream.mjs](sync-upstream.mjs) moves the merge base and the upstream tip the same way first, so only real content conflicts remain, and [port-list.mjs](port-list.mjs) says, per upstream declaration, where its change has to land in the fork.

This folder holds the tools (`move.mjs`, `redirect-imports.mjs`, `sync-upstream.mjs`, `port-list.mjs`, `upstream-tests.mjs`, `unrecorded.mjs` (what the sync left different from upstream without a record), `gallery-sheets.mjs` (contact sheets of gallery pictures), `moved-tree.mjs` (an upstream revision moved into the fork's layout, for `sync-upstream.mjs` and `upstream-tests.mjs`), `ts-parse.mjs`, the TypeScript parser the first two share, and `json-merge3.mjs`, the three-way merge of a conflicted JSON record: [reference.md § Conflict recipes](reference.md#conflict-recipes)), the mapping they read (`modules.json`, `renames.json`, `redirects.json`, `rewrites.json`), `test-file-names.mjs` (the names the lint rule `anti-slop/test-file-names` rejects, for the port list) and `upstream-tests.json` (upstream's test files at the last sync). Commands below run from the repository root.

The owner's rule (2026-12-07): refactors may cause conflicts; what must hold is that **every upstream change points at the exact place in the fork that needs it**. Your job is that every upstream change ends up in the right fork file, and every one that the tools could not place is named in your report.

Vocabulary: `GLOSSARY.md`. Background: `docs/architecture/modules.md` §6, `docs/refactor-plan.md` (Bước 2, "Chiến lược sync"). Conflict recipes and the hand merge: [reference.md](reference.md).

## The whole job

"Sync upstream" means steps 1–10, each to its **Done when** line (owner, 2026-12-25). The owner does not have to ask for the module split, the design match, the untangle or the mapping update separately. Keep a checklist of the ten steps and report a step that could not be finished as open.

**Agents.** Hand out what is independent, several agents in one message, and do the rest yourself:

- step 4: hand items of the port list, grouped by fork module; step 4a: one new screen or area each; step 6: failing specs grouped by surface.
- Each brief names the files the agent owns (no file has two owners), the port list items or spec names, the upstream diff to read (`git diff upstream-moved~1 upstream-moved -- <file>`, or the moved shas before the merge), and the checks to run. Agents edit files only: no `git add`, commit, stash, checkout or build. Shared files stay with you: the JSON records, `tailwind.css`, `.oxlintrc.json`, `app/globals.css`, `host-registration.ts`, `AGENTS.md`.
- A report is a claim: read the diff of each agent before you commit it.

## When to stop and ask the owner

Apply the standing UI decision below first. Ask, then wait, for: a `gone` item that changes behaviour (upstream fixed code the fork deleted); a remaining functional conflict that changes permissions, saved data or an available action and cannot preserve both behaviours; a new module that would need a layer other than `feature`; a test failing outside the known list (step 6) that is not caused by the layout.

Already decided by the owner, do not ask again:

- **K-Note owns the UI and interaction model** (2026-12-20). Keep redesigned surfaces and port compatible upstream behaviour into them. This includes clean merges and global CSS. A new upstream layout alone needs no approval. For example, keep the compact sidebar, separate Customize menu, independent tabs without an underline, the anchored Add view menu and the active tab menu on click or context click. Preserve desktop view settings and the phone dialog. Retain new keyboard, touch, accessibility and performance improvements. For a removed visual selector, trace the current control and port any useful behaviour there. Ask only if a real product choice remains after applying this rule.

- **A new interface language** (Spanish `es` 2026-12-16, Hindi `hi` 2026-12-17): merge its catalogue `locales/<code>.json`, but do not add it to `LOCALES` (`modules/i18n/i18n.ts`; the fork offers ja, en, en-US); delete its release note; the docs pages that list the languages (`docs/content/docs/languages.md`, `first-steps.md`, DE and EN) keep the fork's list (recorded in `rewrites.json`).
- **Helm chart publishing**: the fork publishes to `oci://ghcr.io/anhdd-kuro/charts`; keep it when upstream edits the chart workflow.

Announce and continue unless told otherwise: **upstream adds a new feature area** (a new folder under `lib/` or `components/`, or a family of new `lib/<x>*.ts` files). Say what it is and the module names you propose, by the rule in step 2. Last time (`01921b5f`) chat, calls and scheduling became three new feature modules this way.

## 1. Preconditions

Work in a worktree of its own. Local `main` stays at the state before the sync until step 9, so `main` below is always "the fork before".

```bash
git fetch upstream                 # remote `upstream` = yannicschuller/flowplan
tip=$(git rev-parse --short=8 upstream/main)
git worktree add "../knote-sync-$tip" -b "kuro/sync-$tip" main && cd "../knote-sync-$tip" && pnpm install --frozen-lockfile
df -h .                            # the builds, test servers and pictures need about 15 GB
pnpm exec oxlint --type-aware --config oxlint.strict.mjs -f json > "$TMPDIR/lint-before.json"   # for step 6
git log --oneline HEAD..upstream/main | wc -l   # 0 → nothing to do, stop
node .claude/skills/sync-upstream/port-list.mjs > "${TMPDIR:-/tmp}/port-list.md"   # last Upstream-Reviewed sha → upstream/main
```

Every shell call may start in another folder: begin each with `cd` into the worktree.

Read the counts line first (`rewritten 0 · moved 2 · … · auto 378`). Keep the file: the report quotes it. A declaration can have multiple rewrite destinations. Check each listed file and note. A `rewritten` or `moved` code item with several destinations (or a declaration of 150+ lines, such as `WorkspaceApp`) gets one `at: <hunk> → <file>:<line>` line per hunk: where the hunk's old lines, or for an addition its context, sit in the fork now; `(ambiguous)` lists up to three places, `not found` means search by hand. Sync stops before merging if classification fails or a path is unmapped.

## 2. Map new files (one commit, before the merge)

Look at `## unmapped`. The preflight of `sync-upstream.mjs` only lists new **top-level** files and imported `app/*.css`; a new **folder** shows up only here (`no folder rule for lib/<x> in move.mjs`), and without a rule `move.mjs` fails mid-sync.

- New top-level file `lib/<f>.ts` / `components/<f>.tsx` → an entry in [modules.json](modules.json) (`"lib/<f>.ts": "<module>"`). Pick the module of its name-siblings (`grep '"lib/<prefix>' .claude/skills/sync-upstream/modules.json`) or of what it imports: `lib/mcp-chat.ts` went to `mcp`.
- New folder `lib/<x>/` or `components/<x>/` → a line in `FOLDERS` in [move.mjs](move.mjs): `"lib/<x>": ["<module>", false]` (false: the folder name is dropped, `lib/calls/a.ts` → `modules/calls/a.ts`; `components/…` lands in `modules/<module>/ui/`).
- `app/<name>.css` that upstream components import → `"app/<name>.css": "<module>"` in `modules.json`; it moves to `modules/<module>/ui/<name>.css`.
- New feature area: folder and `lib/<x>*.ts` files form a new module named after the folder; it needs no `scripts/modules/layers.json` entry (feature is the default layer).
- A part of a new area that changes for its own reason becomes a module of its own, even where upstream keeps it in an existing folder: the sync of `f8bbb720` made `collect`, `office` and `webdav` from new folders, and cut `encrypted-folders` out of upstream's folders and auth files (`7dcbe119e`). Whole files go there through `modules.json`; exports cut out of a file after the merge, through `redirects.json`. List each new module in `docs/architecture/modules.md`.
- `rename needed: add it to renames.json` (a new upstream file whose name `anti-slop/test-file-names` rejects, e.g. `tests/image-providers-mock.ts`) → an entry in [renames.json](renames.json): `{ "from": "tests/image-providers-mock.ts", "to": "tests/image-providers.test-utils.ts", "note": "anti-slop/test-file-names: …" }` (a helper or mock is `<subject>.test-utils.ts`, test data `<subject>.fixture.ts`). Nothing to rename in the fork: the moved trees bring the file under its new name and upstream's imports of it already re-pointed.

```bash
node .claude/skills/sync-upstream/port-list.mjs --only unmapped    # must show unmapped 0
git add .claude/skills/sync-upstream/modules.json .claude/skills/sync-upstream/move.mjs .claude/skills/sync-upstream/renames.json
git commit                                             # chore: map upstream <area> to modules (cf. 01921b5f)
node .claude/skills/sync-upstream/sync-upstream.mjs --dry-run       # needs the commit (clean tree); previews the conflicts
```

**Done when** `unmapped` is 0 and every new area has a module or a reason why it joins an existing one.

The dry run changes nothing. It must get past "add these upstream files"; its `CONFLICT` lines are the files step 4 will make you resolve.

## 3. Read the port list

Every category, what to do with it, and the `pageShielded` worked example: [reference.md § Port list categories](reference.md#port-list-categories). Short form:

| Category | Do |
|---|---|
| `auto` | The merge carries it. Inspect UI changes under step 3a even when Git reports no conflict. |
| `moved` | Apply the diff in the `→ fork` file by hand; the old file usually conflicts (HEAD deleted the code there). |
| `new-in-split-file` | Decide: belongs with the moved code (the `hint` file) → port it there and add the name to `redirects.json`; unrelated → leave it, the merge carries it. |
| `rewritten` | Port the behaviour into the fork's own version (`to`, `note`); never paste upstream's version over it. |
| `unmapped` | Step 2 (also `rename needed`). Must be 0 before merging. |
| `gone` | Find where the code went; record it ("When the fork changes code") and port, or ask the owner. |
| `converted-class` | Upstream TSX uses a class whose style the fork moved into Tailwind utilities; the merge is clean and the style is lost. After the merge, give that element the utilities the entry's `to` file puts on the class (`git grep -n '<class>' -- <to>`), keep the class name, and record the declaration in `rewrites.json`. `also on upstream's old line`: check the merged line kept the fork's utilities. |
| `other` | Neither code nor CSS; merged as is. `package-lock.json` → step 5. |

Write down, before merging, the list of items that need a hand: every `moved`, `rewritten`, `gone`, `converted-class`, and each `new-in-split-file` you assign to the hint file.

## 3a. Identify affected screens before merging

Use the same base and tip as the port list. Inspect changed components, stylesheets, tokens, assets, loading states, route imports and browser tests. Include consumers of changed shared selectors and tokens even when their TSX is unchanged. Compare the actual fork paths and inspect pending local UI work or relevant PRs for overlap. Integrate a PR only when authorized.

For each affected surface note the existing K-Note control, the upstream behaviour to preserve, its destination and how to exercise it. Capture the pre-sync state before changing it, or reproduce it from `main` in isolation. Keep evidence outside tracked files. Use the repository's seeded fixtures, fixed clock, viewport, locale, theme and motion settings. Compare the corresponding upstream screen at the pinned tip. Its committed visual baselines are useful references when available. Label different locales, fixtures or platforms and avoid treating their pixel differences as regressions.

## 4. Merge

```bash
node .claude/skills/sync-upstream/sync-upstream.mjs     # --ref <ref> for anything other than upstream/main
```

- **Warnings** (also with `--dry-run`): each `warning (tip only): …` line is a path or glob this sync brings that `move.mjs` left as is; fix it by hand where it says (for a glob over a whole root: the fork's own line in that file). Warnings on both the base and the tip are only counted.
- **No conflicts**: the script commits the merge (parents HEAD and the upstream tip, `Upstream-Reviewed:` trailer, both co-author trailers), fast-forwards the branch and updates `upstream-moved`. Port the items from your list in follow-up commits (`fix: port upstream <name> into <file>`).
- **Conflicts**: it prints `CONFLICT …` lines, `conflicts – nothing was changed` and the shas of the moved base and moved tip (their scratch worktrees are removed, the commits stay in the object store until gc). Merge by hand with those shas, or rebuild them if they are gone: [reference.md § Hand merge](reference.md#hand-merge). That recipe ends with the same merge commit the script would make.

While resolving:

1. Resolve each conflicted file by its recipe in [reference.md § Conflict recipes](reference.md#conflict-recipes); port the `moved`/`rewritten` items from your list into their fork files in the same merge.
2. A name you ported into another file goes into [redirects.json](redirects.json) (that split's `names`; for a facade-preserving cut, also the fork path of a new upstream caller you re-point by hand in that entry's `importers`); a re-implemented one into [rewrites.json](rewrites.json). Fix the import lines of new upstream callers of that name by hand (this merge's trees were built without the entry).
3. Stage exactly the paths you resolved (`git add <path>`, `git rm package-lock.json`), never `git add -A`.
4. Grep the tree you are about to commit. Last sync, a merge was committed with markers because the resolved files were never staged:

   ```bash
   git grep -nE '^(<<<<<<<|>>>>>>>)' $(git write-tree)    # must print nothing
   ```

Merge commit message (what the script writes, plus your conflicts):

```
Merge upstream/main (<tip 8>) into the modules layout

<n> upstream commits, moved with .claude/skills/sync-upstream/move.mjs
before the three-way merge (.claude/skills/sync-upstream/sync-upstream.mjs).

<k> conflicts, resolved by hand:
- <fork path>: <cause>; <what you did>.

Upstream-Reviewed: <full 40-char tip sha>

<the two Co-Authored-By trailers from CLAUDE.md>
```

`Upstream-Reviewed` is how `port-list.mjs` finds the next range: full sha, its own paragraph.

## 4a. Reconcile the UI before accepting the merge

New screens get K-Note's Notion-style design, written down in `DESIGN.md`: ui-kit controls (`modules/ui/ui/ui-kit/`), Tailwind utilities and the scale tokens, the product name "K-Note" in interface texts ("Flowplan" stays in `docs/`). Convert each new `modules/<m>/ui` folder in this sync: its upstream style sheet goes, and the records of the row "converts a module's styles to Tailwind" ([below](#when-the-fork-changes-code)) are made. **Done when** no new UI folder has a style sheet of its own without a reason in `rewrites.json`, and each new screen has a gallery scene.

1. Separate data, permissions, accessibility and input behaviour from presentation. Map each new action onto the fork's current menu, panel, shortcut or touch equivalent. Keep existing defaults, focus, Escape/back, undo and per-view draft ownership. Check reading mode and read-only permissions separately. Preserve saved personal filters independently of shared filters.
2. Reuse fork controls, tokens, icons and responsive conventions for new UI. Check `modules/ui/ui/tailwind.css`, the lint overrides, `css-partials.json` and `rewrites.json` for each affected element. Conversion is incremental. Restore emitted utilities on converted controls, including controls added to existing screens. Avoid a second CSS implementation. Keep genuinely shared, dynamic and feature-specific CSS scoped to its consumers. Check for dead selectors after renames, imported global resets, duplicate layout rules, desktop window insets and touch-only overrides.
3. Review the complete stylesheet diff with `git diff --name-status main -- '*.css'` and `git diff main -- app/globals.css modules/ui/ui/tailwind.css src/routes/__root.tsx`. Include untracked additions. Report added, modified and deleted files separately. A file scanned by Tailwind may still use CSS. Inspect actual class names and computed styles. Keep the mappings and test ledger current in the same commit. Run `node scripts/partial-utilities.mjs --write` after partial conversions and `pnpm run cn` after changing the utility vocabulary. Tighten existing CSS limits with `node --import tsx scripts/css-scale.ts`. Never raise limits to hide regressions.

## 5. Lockfile

The fork uses pnpm; `package-lock.json` stays deleted. If the port list shows `package.json` changed:

```bash
git show upstream/main:package-lock.json > package-lock.json
pnpm import && rm package-lock.json
pnpm install --frozen-lockfile
git diff --stat pnpm-lock.yaml      # only upstream's new packages are added
```

Commit separately (`chore: pnpm lockfile gains <packages>`, cf. `fa49ce3b`). If `pnpm import` drops or bumps packages the fork pins, stop and ask.

## 5b. Database schema and the Drizzle schema

Upstream adds tables and columns in `modules/platform/db.ts` migrations and commits the regenerated `modules/platform/db-driver/postgres-schema.json` with them. The fork's Drizzle schema (`modules/*/db-schema/*.ts`, used by code converted to the query builder, `modules/platform/orm.ts`) is generated from that JSON and is not upstream's, so regenerate it after every merge:

```bash
node --import tsx scripts/db-pg-schema.mjs --check   # upstream's JSON matches its migrations; if not: run without --check
node scripts/db-drizzle-schema.mjs                   # right after db-pg-schema.mjs: writes, moves and removes modules/*/db-schema/<table>.ts
git status --short modules/*/db-schema scripts/modules/table-owners.json
```

Commit the generated files on their own (`chore: Drizzle schema takes the tables of the upstream merge`). A new table lands in `modules/platform/db-schema/` and is exported as `<camelName>Table` (`card_states` → `cardStatesTable`); `scripts/modules/table-owners.json` names the tables a module owns, and the generator fails if it names a table upstream dropped (remove the entry). A renamed or dropped column used by converted code fails `pnpm run typecheck` (step 6): port the change by hand like a `rewritten` item.

A table may leave platform (an entry in `table-owners.json`) only if converting any other module later never needs an upward or new peer import of the owner's schema. So the owner must be the only module that runs SQL on it, except modules in a higher layer (`scripts/modules/layers.json`; `app/` is above all), whose import goes down. A user in a lower layer blocks (upward import), and so does one in the same layer (a peer import, a cycle if the owner imports it anywhere). Not counted:

- SQL that stays raw by policy: `modules/platform/db.ts` (migrations), `modules/api/data-steps.ts`, `modules/platform/db-driver/`, the generated `db-schema/` files.
- What is not SQL: comments, and string or template literals without a statement keyword, such as the table-name lists of account deletion, account merge and workspace cleanup, which build `DELETE FROM ${table}` at run time.

`tests/table-owners.test.ts` fails on a blocking use and names the file, its module and layer; `node scripts/modules/table-users.mjs` lists every use. An upstream sync that adds SQL on an owned table in another module fails that test: take the table out of `table-owners.json`, regenerate, and point the owner's imports at `@/modules/platform/db-schema/`.

## 6. Verify suite

Upstream's tests are the measure of the sync: they come in with the merge as upstream wrote them, so a change the fork did not port makes one fail. First refresh the record of them, then run the ones the sync touched:

```bash
node .claude/skills/sync-upstream/upstream-tests.mjs --write    # upstream-tests.json ← tests/ of the moved tip; prints the problems
git add .claude/skills/sync-upstream/upstream-tests.json        # commit with the merge's follow-ups (chore: upstream-tests.json takes the tests of the upstream merge)
merge=$(git log -1 --format=%H --grep='^Upstream-Reviewed:')    # the merge commit; ^1 is the fork before it
git diff --name-only --diff-filter=d "$merge^1" "$merge" -- 'tests/*.test.ts' > "$TMPDIR/touched"
git grep -l -F -e <fork file of a hand item, without extension> -e <…> -- 'tests/*.test.ts' >> "$TMPDIR/touched"
sort -u "$TMPDIR/touched" | xargs node --import tsx --import ./tests/helpers/cleanup.mjs --test
```

`upstream-tests.mjs` lists the problems; `tests/upstream-tests.test.ts` fails on the same list, and when `upstream-tests.json` is not of the last `Upstream-Reviewed` sha (a short sha in that trailer fails too).

| Problem | Do |
|---|---|
| `changed`, `deleted` | The fork's file differs from upstream's without a `rewrites.json` entry. Restore upstream's version (usually a conflict resolved to the fork's side dropped upstream's new lines), or record why (`from` = `to` = the test file, `names: []`, `note`) and accept it. |
| `upstream` | This sync changed upstream's version of a recorded file. Read upstream's change in fork paths (`git diff upstream-moved~1 upstream-moved -- <file>`) and check every new upstream line is in the fork's file. Then update the note if needed and accept it. |
| `edited` | The fork's version changed since its note was checked. Update the note, then accept it. |
| `unchecked` | A new `rewrites.json` entry: check the note, then accept it. |
| `stale`, `gone` | The file is upstream's again, or upstream dropped it: remove the `rewrites.json` entry (`--write` drops the acceptance of a dropped file). |

Lint is part of the sync (owner, 2026-12-16): the merge's follow-ups fix the lint problems upstream's code brings, so no strict rule ends with more errors than before the sync. Count before the merge (on the fork's HEAD) and after, per rule: `pnpm exec oxlint --type-aware --config oxlint.strict.mjs -f json` (severity `error`). For every rule whose count rose, fix the new hits in upstream's code the way the fork's sweeps did (zod for outside and stored data, `instanceof` for the DOM, typed declarations; never a disable comment, `any`, `as T` or a guard that does not check), record each changed upstream file (`rewrites.json`, `--accept` for tests) and commit them as `fix(lint): …` follow-ups. `pnpm lint` must end at 0 errors. A hit that cannot be fixed without changing behaviour stays and goes into the report with file:line and why.

A browser spec the merge brings with a `test.setTimeout` (or `test.slow`) fails `anti-slop/no-flake-masking`: drop the line when the test runs well inside the default minute on CI, else split it or wait on its event; record and accept the file as above.

A browser spec that skips without a secret (`test.skip(!process.env.TEST_ADMIN_EMAIL, …)`) never runs on CI: let it make its own admin with `adminContext` (`tests/browser/setup-wizards.ts`, as `settings-sharing.spec.ts` does); record and accept it.

An upstream test that fails only on the fork's defaults is adapted, not the code: Japanese is the default language (send `accept-language: en` where the test asserts English), the clock is 24-hour (`clockHours` returns 24), dates read `2026-12-15 (Tue) 08:00`, and `LOCALES` is ja, en, en-US. Record and accept it.

For every affected screen, compare cropped screenshots of K-Note before the sync, upstream and the integrated build. Include desktop and phone, light and dark, narrow layouts and relevant open menus, hover, selected and focus states. Check shared navigation, settings, editor and database controls when global styles change. Inspect the actual images for clipping, overlap, stray borders, contrast and missing controls. Exercise the actions in browser tests, including keyboard, touch, view changes during pending saves and persistence after reload where applicable. Adapt outdated locators to the intended K-Note interaction while keeping assertions on the outcome. Reproduce and fix regressions, rebuild and rerun affected cases. Update only reviewed intentional screenshots on the repository's baseline platform. Preserve the original evidence.

Upstream's new browser specs and gallery scenes drive upstream's controls, so some fail on K-Note's interface: [reference.md § K-Note's controls in upstream's specs and scenes](reference.md#k-notes-controls-in-upstreams-specs-and-scenes) has the equivalents. Pictures of every scene that is new or covers a changed screen:

```bash
git diff main -- scripts/gallery/scenes.ts | grep -oE '^\+ +id: "[a-z0-9-]+"'     # the new scenes
pnpm run gallery --out "$TMPDIR/gal" --scene <id>,<id>                            # uses dist: after pnpm run build
node .claude/skills/sync-upstream/gallery-sheets.mjs "$TMPDIR/gal" "$TMPDIR/sheets"   # three scenes a sheet; look at every sheet
```

A flaw in a picture: compare with `main` (`git diff main -- <the component and its style sheets>`). The merge caused it → fix it. It was there before → name it once in the report.

If evidence is missing, identify the exact unverified surface and cause. A passing build or unchanged component alone cannot establish visual parity.

Accept: `node .claude/skills/sync-upstream/upstream-tests.mjs --accept <test file>…` stores the upstream and fork blobs the note was checked against; commit `upstream-tests.json` with the note.

Reading a failure of a touched upstream test: the test file is upstream's (or differs only as its note says), so the cause is in code. Code of a `moved`, `rewritten` or `gone` item from your list → missed port (step 4.2), the most likely case. Otherwise sort it as below.

Then the whole suite, after the last edit of step 7 too. Within a group everything runs at the same time; a group starts when the one before has exited (specs started while `dist-e2e` is still being written fail without a cause):

```bash
# 1
pnpm run typecheck; pnpm lint; pnpm run check:fast; pnpm run i18n && git status --short locales   # locales: must print nothing
pnpm run build && NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES=de pnpm run build:e2e
# 2
TZ=UTC pnpm test --test-reporter=tap > "$TMPDIR/suite.log"
pnpm run check:standalone; pnpm test:contracts
# 3: every spec file the merge touched and those of the changed screens
TEST_SERVERS=4 TEST_BASE_URL=http://127.0.0.1:4710 FLOWPLAN_DATA_DIR=/tmp/flowplan-inline-e2e.sync NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES=de \
  pnpm exec playwright test --reporter=line --output="$TMPDIR/pw" tests/browser/<name>.spec.ts …
pnpm run test:browser --build tests/browser/e2ee.spec.ts       # starts its own server
```

**Done when** every command passes apart from the known failures below, every failed spec has passed in a re-run, and every sheet has been looked at.

Known failures that are not code: `docker-user` ×2, `sheet-numbers` ×3 (pass with `TZ=UTC`), `space-git-export` ×1 on macOS/JST, `task-reminders` "quick add" (upstream test: "today 00:01 UTC" must be past, so it fails from local midnight until 00:01 UTC, i.e. 00:00–09:01 JST; with `TZ=UTC` it fails only in the first minute of the UTC day); `db-rows-383` "a cached SELECT * follows a column added later" (upstream test race, fails on pristine upstream cca7948e too: the first `db()` starts the opening data steps in asynchronous transactions, and the test's first synchronous write lands while one holds the database; passes or fails by runner timing; drop this entry once upstream fixes it); flaky under load: `text-links`, `text-backlinks`, `reactions`, `study-custom`, `document-conversion-limits` (timing), `zip-import-batches`, `affine-large-import`, `mobile-widgets` "time this week…". `properties-yjs` "formatted text merges the same in any order" is a `todo` test: it shows as todo, never as a failure. `tests/cn.test.ts` "the committed tables are current" fails when upstream TSX brings a class group the tables lacked: `pnpm run cn`, commit `modules/ui/cn-tables.ts` with the merge's follow-ups. Any other failure: rerun that file alone three times (`node --import tsx --import ./tests/helpers/cleanup.mjs --test tests/<name>.test.ts`) before blaming anything.

Then sort each real failure:

- **Layout**: the failure comes from a path, specifier or import the move changed (e.g. `298059be`: a test matched `./chat/chat-view`, the fork writes `@/modules/chat/ui/chat-view`). Fix it in its own `fix:` commit.
- **Missed port**: upstream changed code the fork moved or rewrote and the change did not arrive. Port it (step 4.2).
- **Upstream behaviour**: it fails because of upstream's own code. Leave it; report it with the failing test and the upstream commit.

## 7. Untangle the new modules

With the merge committed and the suite green, run the `kuro-untangled` skill on the new modules and the ones they share a rule with. (Without that skill: list the imports between those modules with `scripts/modules/boundaries.mjs` and make the same cuts.)

- Scan `HEAD` before the cuts and keep the JSON; scan again after each cut and compare the edges between modules: the predicted edge is gone, none is new, no runtime cycle.
- Look first for a rule or a protocol value two modules spell out (a lock key, a header name): it gets one owner in the lowest module both may import. In `f8bbb720` that was `modules/files/file-locks.ts` for `office` and `webdav`. "No cut is worth it" is a valid result; write down why.
- A bug found on the way is its own `fix(<module>)` commit with a test that fails without it.
- Decision log and report go to `tmp/untangle-<name>/`, never into a commit.
- Every cut is recorded in the same commit (`redirects.json`, `rewrites.json`; step 8 checks it).

**Done when** the report renders and the suite of step 6 has passed again on the last commit.

## 8. Mapping and boundaries baseline

Upstream code changed in steps 4 to 7 without a record is lost for the next sync. **Done when** both of these end at 0:

```bash
node .claude/skills/sync-upstream/unrecorded.mjs        # declarations and CSS rules that differ from upstream unrecorded; about a minute
node .claude/skills/sync-upstream/upstream-tests.mjs    # problems 0
```

Then the boundaries:

```bash
node scripts/modules/boundaries.mjs --write-baseline
git diff --stat scripts/modules/boundaries-baseline.json
```

A sync may add entries (new upstream code). Group the added lines by cause – files of new modules, new files in existing modules, upstream edits in existing files – with counts, and commit (`chore: boundaries baseline takes the edges of the upstream merge`, cf. `2ff3d820`). Outside a sync the baseline only shrinks.

Read upstream's change per module in fork paths: `git diff upstream-moved~1 upstream-moved -- modules/<m>`. The branch is local and created by the first sync after `6eab069f`; a hand merge updates it with the recipe's last step.

## 9. Land and clean up

1. Commit in parts: `refactor`, one `fix` per bug, `test(browser)`, `chore(sync)` for the records; both trailers of `CLAUDE.md`.
2. In the main checkout: `git merge --ff-only kuro/sync-<tip8>`, then `pnpm install --frozen-lockfile`. If `main` moved meanwhile, merge it into the sync branch first and run step 6 again.
3. Copy `tmp/untangle-<name>/` to the main checkout. Then remove what this sync made: the worktree (check that it holds nothing uncommitted), its branch, tags, `/tmp/flowplan-inline-e2e.sync*`.
4. Push only when the owner asks. "Visual regression" on GitHub then fails for every screen the sync changed on purpose. Say so, and offer new baselines: run the workflow with `update` (on `main` they arrive on the branch `visual-baselines`), look at the differences, then merge.

## 10. Report

- UI by surface, with what stayed K-Note, what was adapted, new screens, CSS additions/modifications/deletions, cropped comparisons, interactions tested and gaps. Distinguish local integration from remote PR status.
- Range: `<from 8>..<tip 8>`, commit count, merge commit sha.
- Port list counts, and every hand item: name, upstream file → fork file, what you did.
- Conflicts: file, cause, resolution.
- New modules and mappings (step 2 commit).
- Lockfile: added packages.
- Verify suite: pass/fail per command; failures sorted into layout / missed port / upstream / known flake.
- Strict lint: error count per rule before → after; every hit left in upstream code, with why.
- Baseline: before → after (runtime, type-only) and the added entries by cause.
- Untangle: the cuts, the edges gone, bugs fixed (say whether each was on `main` or came with the merge), and the path of the report.
- What was not checked, and flaws that were there before.
- Open questions for the owner.

## When the fork changes code

The next sync can only point at fork code that is recorded. Any commit that moves or re-implements upstream code records it in the same commit:

| The fork… | Record in | Effect at the next sync |
|---|---|---|
| renames a whole upstream file (any folder; e.g. a test helper for `anti-slop/test-file-names`: `tests/pexels-mock.ts` → `tests/pexels.test-utils.ts`) | [renames.json](renames.json) (`from` the upstream path, `to` the fork path, `note`), in the commit that renames it (`git mv`) and re-points the fork's importers. A content change of the renamed file still goes in `rewrites.json`, keyed by the fork path; a test file is then `--accept`ed under the fork path. `tests/upstream-tests.test.ts` fails while `upstream-tests.json` keys the old path: run `upstream-tests.mjs --write` | `move.mjs` renames it in the moved base and tip like a `modules.json` move: upstream's edits merge into the renamed file and show as `auto` under the fork path, upstream's imports and path mentions of the old path name the new one, `upstream-tests.json` keys and hashes the fork path. A collision with another path stops the move |
| moves a whole file to another module, same name | [modules.json](modules.json): the upstream path's value becomes the new module (`"lib/cell-text.ts": "shared"`, `16d7d37a`). A file in a `FOLDERS` folder gets an entry of its own, which wins over the folder rule; only the module segment changes (`"lib/restarts/history.ts": "admin"` → `modules/admin/restarts/history.ts`) | upstream's edits follow the file |
| cuts exports out of a file into another (a knot cut) | [redirects.json](redirects.json) (`from`, `to`, `names`; optional `importers`: fork paths of the production importers the cut re-pointed, only for a cut whose origin file re-exports the names as a facade – every other importer, tests included, keeps the facade) | `redirect-imports.mjs` re-points upstream callers (with `importers`: only those files; without: all); edits show as `moved`. When `to` is a wrapper or a re-export, set `implementation` to the fork file containing the declaration so the port list points there. Run `tests/port-list.test.ts` to check destinations and importer paths. |
| re-implements declarations instead of moving them | [rewrites.json](rewrites.json) (`from`, `names`, `to`, `note`) | edits show as `rewritten` with their diff |
| converts a declaration's SQL to the query builder (`modules/platform/orm.ts`; in a correlated subquery write the outer columns as `table.column`, because the builder renders them bare and the subquery then compares with itself) | [rewrites.json](rewrites.json): one entry per file and conversion commit, `from` = `to` = the file, every converted top-level declaration in `names`, `note` starting "Drizzle:" and naming what stayed raw | upstream's SQL edits to those declarations show as `rewritten`; port the change into the Drizzle query (the column names are the SQL's) |
| converts a module's styles to Tailwind (removes its rules from a style sheet, or the whole sheet) | [rewrites.json](rewrites.json): a CSS entry per style sheet (`from` the sheet's fork path; `names: ["*"]` for the whole sheet, else `selectors`; `prefixes` = the module's class prefixes; `to` the TSX that now carries the utilities; `note` starting "Tailwind:"). In the same commit: the folder as `@source` in `modules/ui/ui/tailwind.css` and as an override turning the `shadcn/*` rules on in `.oxlintrc.json` (`files: ["<folder>/**"]`; while only some files of the folder are converted, each file instead, in both places); `tests/tailwind-converted.test.ts` checks the three agree; `pnpm run cn` | upstream's edits to those rules show as `rewritten` with their diff, rule by rule; a rule upstream adds anywhere with a converted prefix too. A rule that merged cleanly back into a style sheet fails `tests/tailwind-converted.test.ts` |
| moves rules out of a shared style sheet into a fork-owned one (the facade's menus and dialogs: `app/globals.css` → `modules/ui/ui/facade.css`) | [rewrites.json](rewrites.json): a CSS entry with `from` the sheet, `names` the moved rules' keys as the port list prints them (`.modal`, `@media (max-width: 600px) › .modal`), `to` the new sheet, `note` starting "Tailwind:". No `prefixes`: the modules' own rules on those classes stay | upstream's edits to those rules show as `rewritten`; port them to the new sheet. A moved rule back in `from` (a conflict resolved to upstream's side) fails `tests/tailwind-converted.test.ts` |
| changes or deletes an upstream file under `tests/` (other texts, the fork's layout, an assertion for its own behaviour) | [rewrites.json](rewrites.json): `from` = `to` = the test file, `names: []`, `note` saying why (the layout, the fork's feature or decision, the commit), then `upstream-tests.mjs --accept <file>`; again after every later edit of that file. Fork-added lines need it too; a fork-only test file does not | `tests/upstream-tests.test.ts` fails on an unrecorded or unaccepted difference; an upstream edit of a recorded file is a problem until someone checked the merge kept it |
| replaces an npm package by a file of its own with the same API (the Base UI dropdown menu for `@radix-ui/react-dropdown-menu`) | [redirects.json](redirects.json) `packages` (`from` the package, `to` the file, `note`) | `redirect-imports.mjs` points upstream's imports of the package at the file; a new upstream menu file merges with the fork's import |

Private helpers that moved along with listed exports need no entry. Renaming an upstream file is allowed (owner, 2026-12-15): record it in [renames.json](renames.json), never as prose in `rewrites.json`. A deleted file has no record of its own, so upstream's edits to it show up as `gone`.
