---
name: changes
description: Explain what is new in Flowplan since the last release – one short table per product with title, issue number, what changed and how and where to test it, plus one large test prompt for the maintainer's local session (all devices, edge cases) – so the maintainer can try every change on the beta before releasing. Only reads and writes text; changes nothing. Use when the user types /changes (e.g. "/changes", "/changes desktop", "/changes app", "/changes 0.12.4..0.12.5") or asks "was ist seit dem letzten Release dazugekommen", "was muss ich vor dem Release testen".
---

# /changes – what is new since the last release, and how to test it

The maintainer is Yannic Schuller. Answer in **German** (informal "du"). This skill only reads – it never commits, pushes, comments or builds.

## 1. Which range

- Nothing or `server` → `/home/user/flowplan`: `git fetch -q origin main --tags`, the newest remote `vX.Y.Z` tag (`git tag --sort=-v:refname | head -1` after the fetch) up to `origin/main`.
- `desktop` → `/home/user/flowplan-desktop`, `app` → `/home/user/flowplan-app`: same, with that repo's newest tag.
- A range like `0.12.4..0.12.5` → between those tags.
- Say the range in one line at the top (e.g. "Seit v0.12.5 · 34 Commits · Stand `:beta` vom 3.12.").

## 2. Sources (never invent features)

1. **Curated notes first:** server: the fragments `release-notes/unreleased/*.json` (one item each, with `section`, `de` and `issues`); desktop `release-notes/<next version>.json` (`breaking`, `security`, `features`, `improvements`, `fixes`, each with `de` and `issues`); app `store/app-store/de-DE/release_notes.txt`. Each entry becomes one row.
2. **Commits** `git log <tag>..origin/main --no-merges --format='%h %s'` – for changes the notes don't cover (leave out tests, CI, help-docs, visual baselines, budgets, dependency bumps).
3. **Issues** named in notes or commits (`gh api repos/yannicschuller/<repo>/issues/<n> --jq '.title'`) – for the title and who asked.
4. **Where and how to test:** the docs pages marked `{since=<next version>}` in `docs/content/docs/*.md` of `flowplan` (German) give the exact menu path and names; the code (`components/…`, the i18n catalogue `locales/de.json`) for button and menu labels. Never guess a menu path – look it up.

## 3. The table

One table per product (Server, Desktop, App) that has changes, grouped in this order: ⚠️ Breaking, 🔒 Security, ✨ Neu, 🛠️ Verbessert, 🐛 Behoben. Columns:

| Titel | Issue | Was ist neu | So testest du es |
|---|---|---|---|

- **Titel:** 2–5 words.
- **Issue:** `#834` (several: `#820, #822`); none → `–`.
- **Was ist neu:** one sentence, what a user notices.
- **So testest du es:** where to find it (menu path in **bold**, exact German UI labels) and one concrete check with an expected result, e.g. "Schnellerfassung (⌥⇧Space) in eine Kalender-DB: `Meeting morgen 15:00 for 2h` → Chips **Start** und **End: … 17:00**". Mention preconditions (admin only, env var, desktop version, AI switched on, a second account). Max ~35 words.

Keep cells short – no line breaks, no code blocks inside cells. Security rows say *what* was fixed, not how to exploit it.

## 4. Below the table

- **Was du vorher einrichten musst:** new env vars or admin settings that features need (e.g. an API key Yannic enters himself), one line each. Never write secret values.
- **Nicht testbar auf der Beta / nur mit Release:** e.g. desktop or app changes that need their own release, migrations that only run once.
- One line: where the beta runs (`:beta` image) and whether `main` is green (CI, Visual, Docker – `gh api repos/yannicschuller/flowplan/commits/<sha>/check-runs` or the runs list).

## 5. The test prompt for the local session

Always the last part of `/changes`: one large, self-contained prompt in German that Yannic pastes into a Claude session on his own computer. That session tests every new feature from start to finish on all devices, with edge cases, and writes a report the next session can fix from. It knows nothing of this conversation.

1. Start from [test-prompt.md](test-prompt.md) and replace every `{{…}}`; the fixed parts (rules, method, general edge cases, report format) stay as they are.
   - `{{VERSION}}`: the next version. `{{RANGE}}`: one line with the last tag, the commit in the `:beta` image, and what is merged but not in the image yet.
   - `{{PREREQS}}`: the "Was du vorher einrichten musst" list from section 4, as bullets.
   - `{{BLOCKS}}`: the test blocks, see below.
2. **Blocks:** group the table's rows by area, the riskiest first (data, rights, money, outside visitors, encryption), fixes last. **Every row of the table is in exactly one block**; compare the issue numbers before delivering. Each block:

   ```
   ### B1 · <Bereich> (#1, #2)
   Geräte: WEB, IPH, AND
   Weg: <menu path in bold, then the steps from setting up to cleaning up, with the expected result>
   Randfälle:
   - <what this feature in particular can get wrong, and what must happen instead>
   ```
3. **Edge cases come from the sources, not from imagination:** limits, "Was nicht geht" and "Wenn es nicht klappt" in the docs pages marked with the version, permission checks and limits in the code, and what earlier issues and fixes were about. State the expected result from there. Don't repeat the general list of the template.
4. Only devices a block can really differ on. Say when a real device is needed instead of a simulator, and which app version it takes.
5. No secret values, no addresses of private instances, no names or mail addresses of people. The prompt asks Yannic for them.
6. `desktop` and `app` ranges use the same template with their devices only.

## 6. Deliver

- Save two Markdown files to the scratchpad and send both (SendUserFile): `changes-<product>-<from>-<to>.md` with the complete tables, `testprompt-<product>-<version>.md` with the prompt ready to paste.
- In the chat: the range line, the table(s) and section 4. With more than about 30 rows show only ⚠️, 🔒 and ✨ in the chat, name the number of the others and point to the file.
- Don't print the prompt in the chat; say in one or two lines what it covers and what the local session will ask for.
- Offer: English version, a checklist version (`- [ ]`) to tick off, or only one group.
