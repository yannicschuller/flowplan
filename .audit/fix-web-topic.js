export const meta = {
  name: 'fix-web-topic',
  description: 'Fix one topic of the web audit in its own worktree: shares in parallel, each reviewed, then translations, docs and checks',
  phases: [
    { title: 'Fix', detail: 'one agent per share of the topic, separate files' },
    { title: 'Review', detail: 'read each share with fresh eyes and correct it' },
    { title: 'Finish', detail: 'translations, docs, generated files, fast checks' },
  ],
}
const W = args.worktree
const RULES = `
You work in the git worktree ${W} (branch ${args.branch}, Flowplan's web app, Next.js/React). Up to three agents work in this SAME worktree at once, each on its own share of one topic. Change only what your findings need. Never run git add, commit, checkout, restore, stash or reset. Another agent may have changed a file since you read it: make small targeted edits and read the place again right before editing; never write a whole existing file back.
Tools: export PATH=/opt/node24/bin:$PATH first (Node 24). Unit tests: node --import tsx --test tests/<name>.test.ts. Type check: flock /tmp/tsc.lock npx tsc --noEmit -p . (one at a time on this machine, so run it once at the end of your work and not after every edit; errors in files you did not touch belong to others). Do NOT run next build, next dev, the gallery, Playwright or npm run check: the machine has no memory for it, and the browser specs run later in CI. Stop only processes you started, by exact PID, never pkill.
Read .claude/rules.md, and DESIGN.md where your findings concern it. Decisions that bind you: existing interface is not rearranged (no new menu order, no moved or new buttons, no new settings) beyond what a finding needs; whatever goes to the trash says "Move to trash"; a menu entry names the action; red only for real loss; Delete last. A finding whose fix would add a feature or rebuild a menu: leave it and report it as "needs a decision" with one sentence on what to decide.
Reuse what exists before you write something new: components/confirm-dialog.tsx (confirmDanger, confirmAsk, promptText), components/menu-keys.ts and lib/menu-keys.ts (arrow keys), lib/announce.ts (live region), components/dialog-focus.ts if it is there (focus), components/toast.tsx and lib/undo.ts (undo), components/ui.tsx (Modal), components/settings-ui.tsx.
Code style: match the surrounding code (dense, few comments, comments say why, plain English, no model or tool names). UI texts are written as t("Deutsch", "English") (British English, German with "du", proper plurals); reuse existing wordings, grep for them. Do NOT touch locales/ or generated files: the last step of this run adds the translations for everybody. New CSS uses the tokens (no hard-coded colours; the css-scale allow-list may only shrink). A <label> inherits a column layout and a margin globally, override it in rows. No new dependencies.
Tests: every fix that can be checked gets a regression test: pure logic as a unit test in tests/*.test.ts, visible behaviour as a browser spec in tests/browser/*.spec.ts (extend a fitting existing spec file, or add one per group of findings; read two existing specs of that area first for how they sign in, create data and name buttons, the interface is German there; never depend on today's date; the projects are "desktop" and "mobile"; keep them short, group several findings of one screen into one test). Do not write a test that only repeats the implementation. Search tests/ and tests/browser/ for tests that assert the old behaviour and update them with it. Where a test is not feasible, say why.
Keep each fix as small as the problem allows.`
const REPORT = {
  type: 'object', required: ['done', 'files', 'newTexts', 'notes'],
  properties: {
    done: { type: 'array', items: { type: 'object', required: ['id', 'state', 'what', 'test'], properties: { id: { type: 'string' }, state: { type: 'string', enum: ['fixed', 'not fixed', 'not a bug', 'needs a decision'] }, what: { type: 'string', description: 'what was changed and why it is right, 1-3 sentences' }, test: { type: 'string', description: 'file and name of the regression test, or why there is none' } } } },
    files: { type: 'array', items: { type: 'string' } },
    newTexts: { type: 'array', items: { type: 'string' }, description: 'the English side of every new UI text' },
    notes: { type: 'string', description: 'what the person merging this must know; docs pages whose text is no longer true; other bugs noticed (file:line)' },
  },
}
const REVIEW = {
  type: 'object', required: ['problems', 'verdict'],
  properties: {
    problems: { type: 'array', items: { type: 'object', required: ['where', 'problem', 'fixed'], properties: { where: { type: 'string' }, problem: { type: 'string' }, fixed: { type: 'boolean' } } } },
    verdict: { type: 'string' },
  },
}
const FINISH = {
  type: 'object', required: ['checks', 'translations', 'docs', 'specs', 'open'],
  properties: {
    checks: { type: 'string', description: 'every check that ran, with its result; failing output verbatim' },
    translations: { type: 'string' }, docs: { type: 'string' },
    specs: { type: 'array', items: { type: 'string' }, description: 'tests/browser spec files that must run in CI: new, changed, and existing ones that cover the changed screens' },
    open: { type: 'string', description: 'anything not done or doubtful' },
  },
}
const list = (key) => `${args.lists}/${args.topic}.${key}.json`
const fix = ([key, what]) => agent(`Topic: ${args.title}. ${args.guide}\nFix the findings in ${list(key)} (JSON; each has where, now, impact, fix, tryIt and "verifier" with the verdict of a second reader, whose "corrected" text wins over the first description). Your share: ${what}. Several findings can describe the same cause: fix the cause once and report every id.\n${RULES}\nTrace each finding in the code yourself, then fix it at its cause. Finish with the type check and the unit tests you touched, and report every id.`, { label: `fix:${key}`, phase: 'Fix', schema: REPORT })
const review = (report, [key, what]) => report && agent(`Review one share of the change in the worktree ${W} with fresh eyes, as if it came from someone else: git -C ${W} diff -- <files of the report>, plus new untracked files from git status. Topic: ${args.title}. ${args.guide}\nShare: ${what}. The findings it should fix: ${list(key)}. The author's report: ${JSON.stringify(report)}.\nLook for: a finding that is not really fixed; a new bug (a question that appears although nothing would be lost, or twice; a dialog that cannot be closed any more; the phone's back key and swiping down; Escape reaching a layer below; focus stolen while someone types; effect loops, lost clean-ups, races; keys that now do two things); interface that changed beyond the finding; behaviour existing tests assert that changed; specs that cannot pass (wrong German labels, selectors that match twice, a dependence on today's date, on the desktop or phone layout); English that is not British, German that does not fit; needless code. Correct what you find directly in the files, small and in the project's style.\n${RULES}\nFinish with the type check and the touched unit tests.`, { label: `review:${key}`, phase: 'Review', schema: REVIEW }).then((review) => ({ key, report, review }))

let results = []
if (args.first) {
  const lead = args.shares.find(([key]) => key === args.first)
  const [one] = await pipeline([lead], fix, review)
  results = [one, ...(await pipeline(args.shares.filter((s) => s !== lead), fix, review))]
} else results = await pipeline(args.shares, fix, review)
results = results.filter(Boolean)
phase('Finish')
const finish = await agent(`Finish the change in the worktree ${W} (branch ${args.branch}, topic: ${args.title}); the fixes are written and reviewed, nobody else works there now. Reports of the shares: ${JSON.stringify(results.map((r) => ({ key: r.key, done: r.report.done, newTexts: r.report.newTexts, notes: r.report.notes, review: r.review })))}\n1. Translations: run npm run i18n (adds the new texts to locales/*.json, writes the American English), then translate every new text in all catalogues (es, fr, hi, ko, pl, pt, pt-BR, ru, zh, zh-Hant and whatever else locales/ holds), from the German and English and in the wording each catalogue already uses for these terms (grep it); keep {0} placeholders and plural forms; tests/ has style guards for French. Edit the JSON with a script that keeps the key order and formatting, and run npm run i18n -- --check. Also for texts of a share whose newTexts list missed one: compare against origin/main.\n2. Docs: search docs/content/docs (German) and docs/content/docs/en (English) for statements the change made untrue, or a place where people look this behaviour up, and adapt both languages in the same words the interface uses, short. A new section or a new sentence about behaviour that is new carries the version marker {since=0.17.2} the way existing pages do it; a corrected statement needs none. No docs change where nothing a reader could look up changed. Then npm run regen:docs if docs changed.\n3. Generated files: npm run regen if check:fast says something is stale.\n4. Checks: npm run check:fast, the type check, every unit test file that is new or changed or that covers a changed file (grep tests/ for the names), and tests/account*.test.ts only if the schema changed. Fix what fails at its cause; never weaken or skip a test.\n5. Read the whole diff once (git diff --stat, then the parts): leftovers, debug output, unrelated changes, the same helper written twice by two shares (merge them into one).\n${RULES.replace('Do NOT touch locales/ or generated files: the last step of this run adds the translations for everybody.', 'You are the last step: locales/ and the generated files are yours.').replace('npm run check:', 'npm run check (check:fast is fine):')}`, { label: 'finish', phase: 'Finish', schema: FINISH })
return { topic: args.topic, results, finish }