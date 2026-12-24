# sync-upstream reference

Read from [SKILL.md](SKILL.md) when a step points here.

## Port list categories

`node .claude/skills/sync-upstream/port-list.mjs [--from <sha>] [--to <ref>] [--json] [--only <category,…>]`. Each changed hunk of an upstream code file is attributed to its top-level declaration, and of a style sheet to its rule (selector, inside its at-rules: `@media (max-width: 600px) › .x`; [css-rules.mjs](css-rules.mjs)); each declaration gets one category from `modules.json`, `redirects.json`, `rewrites.json`, `css-partials.json` and the fork files at HEAD. `sync-upstream.mjs` prints the same list (without `auto`) before merging.

A `rewritten` or `moved` item of a code file whose destination list has several files, or whose declaration spans 150+ base lines, also gets `at` (JSON) / `at: -a,b +c,d → <file>:<line>` lines (Markdown), one per hunk (`locateHunks`): the hunk's removed lines and up to six non-trivial base lines on each side, whitespace collapsed, are looked up in the destination files (code files only), each hit weighted by how rare the line is there; where the removed lines are found, that place wins, an addition is placed by its nearest context line (the line it goes before). Nothing found in the destinations → the fork file's folder is searched (`(outside the destinations, in …)`); still nothing → `not found`. Up to three near-equal places → `(ambiguous)`. Measured on `8bd47cba..2a23996b` against the split `WorkspaceApp`: 127 of 137 hunks in one place, 10 ambiguous, none lost. A line the fork rewrote (`model.x` for `x`) does not match; the context around it usually still does.

| Category | Means | Do |
|---|---|---|
| `auto` | The declaration still lives in the fork file the merge writes to, or upstream removed it, or the file is new. | Nothing. The rendered list only counts these per fork file. |
| `moved` | `redirects.json` lists the name, or (private helper, marked `private helper, found there`) it is gone from the fork file and present in a redirect's `to` file. | Apply the diff in the `→ fork` file. The old file conflicts when the hunk touches lines HEAD deleted: keep HEAD's side there. |
| `new-in-split-file` | Upstream added a declaration to a file the fork split, and it uses or sits next to moved declarations. The `hint` names the destination and why (`uses …`, `next to …`). | Belongs with the moved code → port it into the hint file, add the name to that redirect's `names`, fix its new callers' imports. Unrelated → nothing; it stays in the split file. Say which in the report. |
| `rewritten` | A partial selector matches in `css-partials.json`, or `rewrites.json` lists the name, or (a CSS rule) a CSS entry covers its sheet (`"*"`), its selector or a class prefix it uses: the fork has its own implementation (`to`, `note`). | Read the upstream diff, port its behaviour into the fork's version. Keep the fork's code in any conflict. |
| `unmapped` | No fork path: a new top-level file not in `modules.json`, a file in a folder with no `FOLDERS` rule in `move.mjs`, or an imported `app/*.css` not in `modules.json`; or `rename needed`: a new upstream file whose fork path the lint rule `anti-slop/test-file-names` rejects (`tests/x-mock.ts`), not yet in `renames.json`. | Map it (SKILL.md step 2) before merging. |
| `gone` | The fork deleted the file or declaration and no provenance file says where it went. | Search the fork for the name (`git grep -n '<name>' -- modules`). Found → add the missing record (`redirects.json` or `rewrites.json`) and port. Not found and the change matters (a bug fix, a behaviour change) → ask the owner. |
| `converted-class` | An upstream `.tsx`/`.jsx` file the range adds or changes writes, on an added or changed line, a class whose style the fork moved into Tailwind utilities, and no style sheet the fork ships (tracked `*.css` in the working tree) still has a bare `.class` rule outside `@media`, `@container`, `@supports` and `@scope`. Converted: a CSS entry's `classes` (exact) and `prefixes`, the class of each `names` key and `selectors` entry that styles one class on its own (`.x`, `.x:hover`; not `.a .x`, `.x.on`, `button.x`), every such class of a sheet converted whole (`"*"`, read from upstream's version of the sheet), and each `css-partials.json` selector, reported although its rule is kept (it lost properties to JSX). Classes are read from string and template literals in a `className`, `class` or `…ClassName` attribute and in `cn`, `clsx`, `cx`, `classNames` and `twMerge` calls. `also on upstream's old line`: the hunk removed a line with the class too, so the fork's copy of that line may carry the utilities already. | Give the element the utilities the entry's `to` file puts on that class, keep the class name, record the declaration in `rewrites.json`. Not seen: a class held in a variable or a constant (`className={PUSH_ACTIONS}`), one built from parts (`` `admin-${kind}` ``; `` `x${on ? " on" : ""}` `` is read), one whose base rule a style sheet still has while the fork moved only some rules of it, and a class styled only in a scoped selector. Found the Settings → Sharing case of `1a492f9f..ae7c54eb` (#1232: `admin-search`, `admin-user-filters`, `admin-user-filter`, partials of `app/globals.css` carried by `users.tsx`) and 22 more in that range. |
| `other` | A file that is neither code nor CSS: its fork path, and a note when it has one (also a style sheet postcss cannot read). | Nothing, except: `package-lock.json` → lockfile step; a file "the fork deleted" → check it should stay deleted; `locales/*` → `pnpm run i18n` must leave `locales/` unchanged after the merge. |

### CSS rules ported to JSX

Use standard utilities in JSX first, then arbitrary values where needed. Keep complex unsupported selectors in plain CSS. Never use `@apply`. For conflicting overrides, use the project's shadcn-ui helper `cn("px-2", className)` from `@/modules/ui/cn`. Keep legacy CSS, JS and test hooks outside `cn` so merging cannot drop them.

- **Entire rule moved.** Record the stylesheet (`from`), rule keys (`names`) and JSX files (`to`) in `rewrites.json` with `"inlineUtilities": true`. The original rule must stay removed.
- **Selector retained.** Add one entry per exact `selector` in `css-partials.json` with the fork stylesheet (`from`), JSX paths (`to`) and moved `properties`. On edits or removals, check both the remaining CSS and every JSX target, including matches in grouped selectors and at-rules. For bulk updates, run `node .claude/skills/sync-upstream/update-css-partials.mjs <complete-array.json>` and review dropped mappings.

After changing migrated classes, mappings or Tailwind source directories, run `node scripts/partial-utilities.mjs --write` then `pnpm run cn` to regenerate inline sources and merge tables. Verify with `node scripts/partial-utilities.mjs` and `node scripts/cn-tables.mjs --check`.

### Worked example: `pageShielded` (sync `bb114088`, range `231d5488..5967a7e5`)

Knot cut `3706b8dd` had moved the page lock guards from `modules/journal/journal-extras.ts` to `modules/page-locks/page-locks.ts` and listed their names in `redirects.json`. Upstream then added a function in the middle of that region. With the `redirects.json` of that time, the port list said:

```
## moved
- `SHIELDED_FILE` (changed) in `lib/journal-extras.ts` → fork `modules/page-locks/page-locks.ts`

## new-in-split-file
- `pageShielded` (added) in `lib/journal-extras.ts` → fork `modules/journal/journal-extras.ts`
  hint: `modules/page-locks/page-locks.ts` (uses pageShields; next to shieldsCover; next to SHIELDED_FILE)
  +export async function pageShielded(pageId: string) {
  +  return (await pageShields(pageId)).size > 0;
  +}
```

`pageShielded` uses `pageShields` and sits between two moved guards, so it belongs with them. What the merge did:

1. `modules/journal/journal-extras.ts` conflicted (upstream added lines where HEAD had deleted the guards): kept HEAD's side.
2. Copied `pageShielded` verbatim into `modules/page-locks/page-locks.ts`, next to `shieldsCover`, and applied the `SHIELDED_FILE` hunk there.
3. Added `"pageShielded"` to the `journal-extras.ts → page-locks.ts` entry of `redirects.json`.
4. Upstream's new caller `chat.ts` imported it from `journal-extras`; pointed it at `@/modules/page-locks/page-locks` by hand.

With today's `redirects.json` the same range reports both names as `moved` (`node .claude/skills/sync-upstream/port-list.mjs --from 231d5488 --to 5967a7e5 --only moved`).

## Hand merge

When `sync-upstream.mjs` reports conflicts it changes nothing and prints the shas of the moved base and moved tip; if `git cat-file -e <sha>` still finds them, set `MB`/`MT` to them and skip the rebuild. Otherwise rebuild them the way its `moved()` function does, then let `git merge-recursive` write the three-way merge with the moved base into the checkout. Run from the repository root on a clean tree:

```bash
REPO=$(git rev-parse --show-toplevel)
TIP=$(git rev-parse upstream/main)            # or the --ref you synced
BASE=$(git merge-base HEAD "$TIP")
SCRATCH=$(mktemp -d)
moved() { # <rev> <name> → sha of <rev> after move.mjs and redirect-imports.mjs
  dir="$SCRATCH/$2"
  git worktree add -q --detach "$dir" "$1"
  git ls-tree -r --name-only "$1" > "$dir.files"
  # modules.json and renames.json filtered to files this revision has (move.mjs refuses entries for missing files)
  node -e 'const fs=require("fs");const [m,r,f,o,ro]=process.argv.slice(1);const t=new Set(fs.readFileSync(f,"utf8").split("\n"));const a=JSON.parse(fs.readFileSync(m,"utf8"));fs.writeFileSync(o,JSON.stringify(Object.fromEntries(Object.entries(a).filter(([k])=>t.has(k)))));fs.writeFileSync(ro,JSON.stringify({renames:JSON.parse(fs.readFileSync(r,"utf8")).renames.filter((x)=>t.has(x.from))}))' \
    "$REPO/.claude/skills/sync-upstream/modules.json" "$REPO/.claude/skills/sync-upstream/renames.json" "$dir.files" "$dir.map.json" "$dir.renames.json"
  (cd "$dir" && node "$REPO/.claude/skills/sync-upstream/move.mjs" --repo . --map "$dir.map.json" --renames "$dir.renames.json" --all >/dev/null \
    && node "$REPO/.claude/skills/sync-upstream/redirect-imports.mjs" --repo . --map "$REPO/.claude/skills/sync-upstream/redirects.json" >&2 \
    && git add -A && git -c user.name=sync -c user.email=sync@invalid commit -q --no-verify -m "moved $1" \
    && git rev-parse HEAD)
}
MB=$(moved "$BASE" base); MT=$(moved "$TIP" tip)
git worktree remove --force "$SCRATCH/base"; git worktree remove --force "$SCRATCH/tip"
echo "BASE=$BASE TIP=$TIP MOVED_BASE=$MB MOVED_TIP=$MT"   # keep these four

git merge-recursive "$MB" -- HEAD "$MT"       # exit 1 with CONFLICT lines; everything else is staged
git diff --name-only --diff-filter=U          # the files to resolve
```

Check the `CONFLICT` lines match what `sync-upstream.mjs` printed. Resolve (next section), stage each resolved path, then:

```bash
TREE=$(git write-tree)                         # refuses while a path is unmerged
git grep -nE '^(<<<<<<<|>>>>>>>)' "$TREE"      # must print nothing
COMMIT=$(git commit-tree "$TREE" -p HEAD -p "$TIP" -F "$SCRATCH/msg")   # message: SKILL.md step 4
git merge --ff-only "$COMMIT"
git log -1 --format='%h %p'                    # two parents: old HEAD and $TIP
# mirror branch, as the script does it
PREV=$(git rev-parse --verify -q refs/heads/upstream-moved || git commit-tree "$MB^{tree}" -m "moved $BASE")
git update-ref refs/heads/upstream-moved "$(git commit-tree "$MT^{tree}" -p "$PREV" -m "moved $TIP")"
```

The second parent is the real upstream tip, never `$MT`: the next sync's merge base depends on it.

## Conflict recipes

The kinds seen so far (`bb114088`; the JSON and catalogue rows: the syncs of 2026-12-16/17):

| Conflict | Cause | Resolution |
|---|---|---|
| Content conflict in a file the fork split (`journal/journal-extras.ts`) | Upstream edited or added code inside the region HEAD moved out. | Keep HEAD's side in that file. Port the upstream lines verbatim into the redirect's `to` file; update `redirects.json` and the new callers' imports (worked example above). |
| Content conflict next to a fork-only edit (`feature-modules/feature-media.ts`, `scripts/feature-media/check.ts`) | Upstream changed lines next to ones the fork changed (npm → pnpm wording). | Keep both: upstream's change with the fork's wording. |
| `CONFLICT (modify/delete): package-lock.json deleted in HEAD` | The fork uses `pnpm-lock.yaml`. | `git rm package-lock.json`; new dependencies come in with the lockfile step. |
| `package.json` conflicts on a `@radix-ui/*` line | Upstream bumped or added a Radix package; the fork dropped Radix for Base UI (`tests/no-radix.test.ts`). | Keep the fork's side (no Radix). A new Radix package upstream uses: map it like the dropdown menu (`packages` in `redirects.json`) or ask the owner. What the dropdown menu facade leaves out: [below](#radix-dropdown-menu-what-the-facade-leaves-out). |
| Conflict in a JSON record (`rewrites.json`, `modules.json`, `redirects.json`, `upstream-tests.json`), mostly when the sync branch is merged into a `main` that moved meanwhile | Both sides added or edited entries. | `node .claude/skills/sync-upstream/json-merge3.mjs <file>`: keys merge one by one, list entries added on either side stay, entries removed on one side go. It lists the values both sides changed (ours kept): resolve those by hand. An entry both sides edited ends up twice: keep one with both notes. Then `node -e 'JSON.parse(require("fs").readFileSync("<file>"))'` and `git add <file>`. |
| `modules/i18n/catalog-parts.json` or `locales/*.json` | Both sides added texts. `pnpm run i18n` (`scripts/i18n.mjs`) writes `catalog-parts.json`, `locales/en.json` and `locales/reference/de.json` from the code; every other `locales/<code>.json` holds translations it only keeps in step (new keys as `""`). | Generated file: take either side (`git checkout --theirs <file>`), run `pnpm run i18n`, `git add` what it wrote. A translation catalogue: keep both sides' entries (`json-merge3.mjs` above), then `pnpm run i18n`. |

Any other conflict: take upstream's change and keep the fork's change. If both cannot hold at once, stop and ask the owner with both sides quoted. `rewritten` declarations always keep the fork's code; the upstream change is ported into it.

### Radix dropdown menu: what the facade leaves out

`redirect-imports.mjs` points upstream's `@radix-ui/react-dropdown-menu` imports at the Base UI facade `modules/ui/ui/dropdown-menu.tsx`, which has only the part of Radix's API the app uses.

- **Names it does not export** fail the typecheck after the merge. The sync prints each as `PORT BY HAND – <names> from @radix-ui/react-dropdown-menu`. Today these are: `Arrow`, `createDropdownMenuScope`, the `DropdownMenu*` component aliases (`DropdownMenuItem` …) and the props types of `Label`, `Group`, `Separator` and `Arrow`. Port by hand: use the short name (`Dropdown.Item`), or add the export to the facade if it maps 1:1 onto Base UI.
- **Props it accepts but ignores** merge and type-check silently. When upstream starts relying on one, implement it in the facade or ask the owner:
  - `Root`: `dir`.
  - `Content`: `hideWhenDetached`, `forceMount` (use `forceMount` on `Portal`).
  - `SubContent`: `hideWhenDetached`, `forceMount`, `loop`, `onPointerDownOutside`, `onFocusOutside`, `onInteractOutside`.
  - `asChild` on `CheckboxItem`, `RadioItem`, `Label`, `Separator` and `Group`.
- **Props it does not have** (`Content`: `arrowPadding`, `collisionBoundary`, `updatePositionStrategy`, `asChild`) fail the typecheck on the call site.

## K-Note styles and text kept beside upstream

Retained rules can still be `auto` even when another fork rule overrides them; the Tailwind guard checks recorded moves, not these overrides. When upstream changes `app/globals.css`, compare the affected selectors and declarations with the fork before accepting the merge. Examples: `.command-search` and `.palette-option` still live there, while `modules/app-shell/ui/command-palette.css` adds scoped `.command-palette .command-search` and palette overrides. The sidebar rules (including `.main-nav > button`) and the `:root` typography tokens in `app/globals.css` also have K-Note changes. `app/scrollbars.css` adds global scrollbar rules alongside the retained component-specific scrollbar rules in `app/globals.css`; check their cascade when upstream changes either kind. Search both sheets and their component callers, then check the affected UI at desktop and phone widths. Do not record retained rules as moved Tailwind rules: the guard expects a recorded move to have removed the original.

When upstream adds or changes the English word `Record`, check its context before updating translations or running `pnpm run i18n`. A database item uses `Record||database noun` (for example `modules/import-export/export-content.ts`, `recordWord`); the recording action uses `Record` as a verb. Keep the contextual key for the noun and verify the generated locale entries instead of replacing every occurrence alike.

### Upstream's design token sweep (#1354), left out

Sync `ee1381b1` did not take upstream's token sweep of v0.16.0 (`3a344f0bb`, `29152d6c8`, `bea4448f4`, `bbf15edc1`, `3090bafbb`: `app/palette.css`, `--display-*`, `--badge-text`, `--caption-text`, new sizes in every style sheet): K-Note owns its look. For that merge the commits were reverted on a scratch branch of the tip before it was moved, so the sweep never met the fork's CSS. The merge's second parent is the real tip, so the next range starts after the sweep: its CSS lines read as already merged, and an upstream edit of a swept rule conflicts on the old value. Resolve such a conflict to the fork's value plus the behaviour the edit adds, and replace a sweep-only token in new code by the fork's.

## Declarations the fork keeps twice

A cut sometimes copies a small private declaration instead of moving it, because the file it left still uses it. An upstream edit of it arrives only in the upstream file (`auto`); port it to the copy too.

| Declaration | Upstream file (fork path) | Copy |
|---|---|---|
| `type Cells` | `modules/contacts/contacts.ts` | `modules/record-access/contact-writable.ts` (cut of `assertContactWritable`, U20) |

## A folder whose files went to several modules

`lib/scheduling/` keeps its folder rule (`FOLDERS` in [move.mjs](move.mjs): module `scheduling`, folder name dropped), but since U23 ten of its files have entries of their own in [modules.json](modules.json): `call-context`, `call-guest-link`, `guest-call`, `guests`, `ics`, `live`, `meetings`, `tokens` → `calls`, `presence` → `chat`, `time` → `shared`. A new upstream file `lib/scheduling/<new>.ts` follows the folder rule to `modules/scheduling/<new>.ts`, and its imports of those ten are re-pointed (`./meetings` → `@/modules/calls/meetings`). That is right for a file like the five that stayed (commands, free/busy, polls, public answer links, reminders): it imports `calls`, and only higher layers import it (`screens`, `settings`, `app-shell`, `api`, `app/`), except the reminder worker: `modules/notifications/page-reminders.ts` loads `reminders.ts` with `import()` (`schedulingDueRound`), an upward edge from `notifications` that the baseline lists. It is wrong when `calls` or `chat` will load it: an `import()` or import from `lib/calls/*`, from one of the eight files now in `calls`, or from `lib/chat-presence.ts`. The boundary check then reports `calls → scheduling` (or `chat → scheduling`) as peer-cycle edges, and `scheduling` is back in the feature cycle. Map such a file like the files that load it (`"lib/scheduling/<new>.ts": "calls"`, `chat`, or `shared` for a pure helper) before the merge, and say so in the report.

## Hosts and slots

The two host screens sit in their own layer, `screens` (`modules/screens/ui/editor.tsx`, `modules/screens/ui/database-view.tsx`; upstream `components/editor.tsx`, `components/database-view.tsx`, whole-file moves in `modules.json`), above the features. Feature files load them through `loadHost()` of `modules/ui/host-slots.ts`, and the hosts take shell code through `slot()` ([docs/architecture/modules.md](../../../docs/architecture/modules.md), "Hosts and slots"; the five loaders, `SidePanel` and `useSoftKeyboard` are in [rewrites.json](rewrites.json)).

- Upstream adds a lazy load of a host in a feature file (`dynamic(() => loadView(() => import("…/editor")))`, `lazy(() => import("./database-view"))`): `tests/host-loads.test.ts` fails and names the file. Replace only the `import(…)` with `loadHost("editor")` or `loadHost("databaseView")` (import it from `@/modules/ui/host-slots`), keep `dynamic()`, `lazy()`, `loadView()`, `ssr`, `loading` and a `.then((m) => m.X)` as upstream wrote them, and add the declaration to `rewrites.json` like the five there. An upstream edit of one of the five loaders is ported the same way at that caller; the shared loader in `modules/app-shell/ui/host-registration.ts` changes only when the host itself moves or is renamed.
- Upstream adds an import of `settings`, `app-shell` or `api` to a host (the boundary check reports it as upward): move the import or value into `modules/app-shell/ui/host-registration.ts` verbatim (a component as its `lazy()`, a hook as the function itself), add its key to the `Slots` interface and to the `registerSlots({ … })` object there, read it in the host once at module level (`const X = slot("X")`, not in a render; a hook keeps its `use…` name), and record the host's declaration or import in `rewrites.json`.
- Upstream adds a type or value import from a host in a feature file (an upward edge into `screens`; `tests/host-loads.test.ts` fails on a runtime one): a type or small pure declaration is cut verbatim into a lower module and recorded in `redirects.json`, as `DatabaseData` and `ContactsData` were (`modules/database-model/database-data.ts`); `redirect-imports.mjs` then re-points upstream's import lines. A component or anything big: ask the owner.
- An import of a feature in a host is a downward edge: nothing to do.

## K-Note's controls in upstream's specs and scenes

A new upstream spec (`tests/browser`) or gallery scene (`scripts/gallery/scenes.ts`) that times out on a control: change the locator to K-Note's control and keep what it asserts. A changed spec is recorded and accepted (SKILL.md step 6).

| Upstream | K-Note |
|---|---|
| Share dialog, tab "Links" | tabs "Share" and "Publish"; links and "Collect files" open with the button "Advanced" |
| Share dialog, button "Add" | "Invite" |
| quick search, kind as radio buttons; phone "Search options" | "Add filter" → "Type" → the kind; phone: the filter row and "Sort order" |
| click on a table column opens "Edit property" | the column's menu first, then "Edit property" (`editProperty` in the scenes) |
| "Property" → menu → "New property …" | the dialog "New property" opens at once while the page has none |
| settings search, region "Search results" | desktop: links in the dialog's side list; phone: the region |
| a menu's `menuitemcheckbox` | `menuitem` in the Base UI dropdown |
| a scene patches `"onboarding":false` in the page's HTML | the server writes JavaScript, not JSON: `onboarding:!1` |

- A route with its own HTTP methods or headers is tested behind `createStartServer` (`scripts/start-server.mjs`), not a plain `node:http` server: the production adapter builds requests from `rawHeaders`, and WebDAV passed its tests while production answered 405 (`4bdacf79c`).
- Upstream's American English comes from `en-US`, whose catalogue holds only the spellings that differ; a page that hydrates with other texts misses a head part (`modules/i18n/catalog-parts-server.ts`).

## Known limits of move.mjs

Found in review, not on upstream today, left as they are. If a sync shows one, fix the fork's line by hand and say so in the report.

- A character class directly after the root (`./lib/[jp]*.ts`) is rewritten by the folder rule instead of being rejected.
- A shell glob ending in `?` before a space or the end of the file (`./lib/workers/job-worker.t?`) follows the folder rule, also when the file it names is overridden.
- A glob that names no tracked file is rewritten as a plain path, so after the move it may match a file it did not match before.
- The exact-match rule may stop the run on a shell glob (the shell skips hidden files) or on a negated pattern.
- Sync compares the mover's warnings of base and tip as text: a warning in a file upstream renamed shows as new.
- A file `renames.json` renames outside `lib/`, `components/` and `app/` is found by specifier (`./pexels-mock`, resolved) and by its full path (`tests/pexels-mock.ts`, with or without the extension, after `./`, `../`, `/` or `@/`); a bare file name (`pexels-mock.ts` in prose) stays.

## Known limits in upstream's tests

Measured on `cca7948e` (`upstream-tests.mjs`): these layout differences stay in the fork's copies of upstream tests and are recorded in `rewrites.json` ("Layout:" notes). An upstream edit of such a line conflicts or merges next to the fork's; keep the fork's layout part.

- A list of source roots (`["app", "components", "lib"]`, `walk("lib")`, `files("components")`): `move.mjs` leaves a whole root as is (it cannot tell a server-only `lib` from all of `modules`). 13 files.
- A member of a namespace import whose declaration moved (`core.circled` → `cites.circled`, `wb.*`, `live.*`): `redirect-imports.mjs` re-points named imports only. 7 files.

## Known limits of port-list.mjs

Found in review of `1b8a213a`. Read the diff of each item, not only its category.

- An upstream rename of a cut declaration shows as two items: `moved` (removed, old name) for the cut file, and `auto` or `new-in-split-file` (added, new name) for the file it was cut from. The new name belongs in the cut file (`to` of the `moved` item) and in that split's `names` in `redirects.json`; left where the merge puts it, the lower file imports upward or names a missing export.
- A leading comment is counted to the declaration that follows it in the upstream file. Where the fork cut that declaration and kept the comment with the code after it (the desktop connection comment above `DesktopHistory`, `modules/settings-kit/history-nav.ts`), an upstream edit of the comment shows as `moved` to the cut file; apply it where the fork keeps the comment.
- A hunk that changes only the last line of a declaration can be counted to the next declaration as well, marked `derived`. Seen in U24: an edit of `isPdfName` (`components/pdf-viewer.tsx`) showed as `auto` and again as `moved` for `library`, the private helper below it that U21 cut to `modules/ui/ui/pdf-loader.tsx`. Port the hunk where its own declaration lives.

## Known limits of boundaries.mjs

Found in review of `3cbb81d7` and `a21f6f2a`, left as they are (no file has any of these forms today). If a sync adds one, count the edge by hand.

- `import("./x")` is read as a type edge when `typeof` stands before it, also at run time (`typeof import("./x") === …` in an expression), and as a runtime edge in a type position without `typeof` or `.Name` after it (`type M = import("./x")`). The kind comes from the 12 characters around the call (`scanImports`, `DYNAMIC`), not from whether it sits in a type.
- A runtime `import("./x")` followed by a member access other than `.then`, `.catch` or `.finally` (`const ctor = import("./x").constructor`) is read as a type edge (the same `.Name` rule), and `tests/host-loads.test.ts` judges only the first argument, which is a literal: the file loads at run time and neither check sees it. Measured on `a21f6f2a` + U22 with the TypeScript 7 parser (`typescript/unstable/sync`: an `import()` call whose parent is a property access other than those three, or `typeof`; an `import("…").Name` in a type is an `ImportType` node, not a call): 237 files under `modules/` and `app/` with `import(`, 676 calls, 123 import types, no such call. An exact check in `tests/host-loads.test.ts` would take about 20 lines with that parser; not added.
