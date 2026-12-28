---
name: changes
description: Explain what is new in Flowplan since the last release – one short table per product with title, issue number, what changed and how and where to test it, plus one large test prompt for the maintainer's local session (everything on that computer: a throwaway server, browsers, simulators; edge cases) – so the maintainer can try every change on the beta before releasing. Only reads and writes text; changes nothing. Use when the user types /changes (e.g. "/changes", "/changes desktop", "/changes app", "/changes 0.12.4..0.12.5", "/changes since the last test") or asks "was ist seit dem letzten Release dazugekommen", "was muss ich vor dem Release testen".
---

# /changes – what is new since the last release, and how to test it

The maintainer is anhdd-kuro. Answer in **Vietnamese**. This skill only reads – it never commits, pushes, comments or builds.

## 1. Which range

- Nothing or `server` → `/home/user/flowplan`: `git fetch -q origin main --tags`, the newest remote `vX.Y.Z` tag (`git tag --sort=-v:refname | head -1` after the fetch) up to `origin/main`.
- `desktop` → `/home/user/flowplan-desktop`, `app` → `/home/user/flowplan-app`: same, with that repo's newest tag.
- A range like `0.12.4..0.12.5` → between those tags.
- "Since the last test" → from the commit named in the last test **report** anhdd-kuro pasted (a prompt that was only sent does not count) up to the commit in the `:beta` image. The prompt then also has a part with every finding of that report, what must be true now, and what the report left untested.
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

- **Was du vorher einrichten musst:** new env vars or admin settings that features need (e.g. an API key anhdd-kuro enters themselves), one line each. Never write secret values.
- **Nicht lokal testbar:** what needs a real device, a real account (Google, Microsoft, iCloud, an app store, a mail provider), push, a public address or a release, one line each with the reason. This list is for anhdd-kuro only and never becomes a block of the test prompt.
- One line: where the beta runs (`:beta` image) and whether `main` is green (CI, Visual, Docker – `gh api repos/anhdd-kuro/flowplan/commits/<sha>/check-runs` or the runs list).

## 5. The test prompt for the local session

Always the last part of `/changes`: one large, self-contained prompt in Vietnamese that anhdd-kuro pastes into a Claude session on their own computer. That session tests every new feature from start to finish, with edge cases, and writes a report the next session can fix from. It knows nothing of this conversation.

**The prompt tests local things only** (anhdd-kuro's decision of 2026-12-26): a throwaway Flowplan server in Docker on that computer, local helpers (mail catcher, PostgreSQL, CalDAV, office server, webhook receiver) and, for the apps, the desktop app and the iOS simulator and Android emulator with builds from the source code. Never app.flowplan.org, beta.flowplan.org or another real instance, never TestFlight or store builds, never real devices, never accounts at other services. A block that cannot be done that way is rewritten with a local stand-in, or it goes to "Nicht lokal testbar" in section 4.

1. Start from [test-prompt.md](test-prompt.md) and replace every `{{…}}`; the fixed parts (rules, method, general edge cases, report format) stay as they are.
   - `{{VERSION}}`: the next version. `{{RANGE}}`: one line with the last tag, the commit in the `:beta` image, and what is merged but not in the image yet.
   - `{{PREREQS}}`: what the blocks need on the local server, as bullets: the environment variables and settings from "Was du vorher einrichten musst" with local values, and which local helper each one uses. The session sets them up itself; look the names up in `.env.example` and `compose.yaml`.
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
4. Only devices a block can really differ on. For the apps name the branch or commit the local build is made from. What a simulator cannot show (push, camera, pencil pressure, biometrics of a real device, App Store) is not a step.
5. No secret values, no addresses of private instances, no names or mail addresses of people. Test accounts are made up on the local server (`a@test.local`), so the prompt needs none of them.
6. `desktop` and `app` ranges use the same template with their devices only.

## 6. Deliver

- Save two Markdown files to the scratchpad and send both (SendUserFile): `changes-<product>-<from>-<to>.md` with the complete tables, `testprompt-<product>-<version>.md` with the prompt ready to paste.
- In the chat: the range line, the table(s) and section 4. With more than about 30 rows show only ⚠️, 🔒 and ✨ in the chat, name the number of the others and point to the file.
- Don't print the prompt in the chat; say in one or two lines what it covers and what must be installed on the computer (Docker, Xcode, Android Studio).
- Offer: English version, a checklist version (`- [ ]`) to tick off, or only one group.
