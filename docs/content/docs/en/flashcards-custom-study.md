---
keywords: flashcards, custom study, forgotten cards, review ahead, study early, preview, look at new cards, cram, exam, without rescheduling, card list, search, learning state, due, interval, stability, difficulty, leech, Anki search, prop, is:due
---

# Flashcards: custom study and search

Besides your daily study you can practise on purpose: review forgotten cards, review ahead before an exam, look at new cards or cram part of a deck – if you like, without changing your learning state. In the card list you search and sort cards by their learning state. The basics of decks are under [Flashcards](/flashcards).

## Custom study {since=0.13.0}

In the study view, **Custom study** opens a dialog. You pick a kind, how many cards may come at most (up to 200) and start the session in the usual [focus mode](/flashcards#studying-in-focus-mode).

| Kind | Which cards | Scheduling |
| --- | --- | --- |
| **Review forgotten cards** | cards you rated **Again** in the last days (you choose how many) | reschedules, as in normal study |
| **Review ahead** | reviews that only come due in the next days – before an exam, say | reschedules, as in normal study |
| **Preview new cards** | new cards in the order they were added – beyond the daily limit too | never: they stay new |
| **Cram** | the cards of a [search](#search-by-learning-state), such as `tag:biology` or `is:review prop:lapses>2` | never |

Suspended and buried cards stay out; cramming takes buried cards, and suspended ones only with `is:suspended` in the search.

**Reschedule or practise only.** When you review forgotten cards or review ahead, every rating counts as in normal study: FSRS schedules the card again and the rating counts toward today's reviews. When you review early, FSRS takes the shorter time into account – the interval then grows less. **Practice only – don't reschedule cards** turns this off. **Preview new cards** and **Cram** are always practice only: due dates, intervals, stability and daily limits stay as they are, and your ratings never leave the device. A note below the progress bar says so during the session.

When you practise, the buttons show what happens in the session instead of intervals: **Again** and **Hard** bring the card back **again soon**, after a few others; **Good** and **Easy** mark it **done**. In a session that reschedules, a forgotten card also comes back after three others. **Undo** (<kbd>Z</kbd>) works as always. Custom study needs a connection.

## Search by learning state {since=0.13.0}

The search field of the [card list](/flashcards#card-list-and-card-actions) and the kind **Cram** understand the learning state as well as words – much like Anki's search. Several terms apply together, a minus in front excludes (`-is:new`), and quotes keep words together. **Search by learning state** below the field folds out an overview.

| Search | finds |
| --- | --- |
| `cell` | cards with the word on the front or back |
| `is:due` | due cards (today or overdue) |
| `is:new`, `is:learning`, `is:review` | cards by state |
| `is:suspended`, `is:buried`, `is:leech` | suspended and buried cards, leeches |
| `is:flagged`, `flag:1` | flagged cards; 1 red, 2 orange, 3 green, 4 blue, 0 none |
| `tag:biology`, `tag:bio*`, `tag:none` | a tag, tags that start like this, cards without one |
| `type:cloze` | a card type: `basic`, `cloze`, `typed`, `choice`, `occlusion` |
| `prop:due<=3` | due within three days (0 today, negative overdue) |
| `prop:ivl>=30` | an interval of at least 30 days |
| `prop:lapses>2` | forgotten more than twice; `prop:reps` counts all ratings |
| `prop:s<10`, `prop:d>7` | stability in days, difficulty from 1 to 10 |

Comparisons take `=`, `!=`, `<`, `<=`, `>` and `>=`. New cards have no due date, interval, stability or difficulty yet. The searches understand German words too, such as `ist:fällig` or `schlagwort:biologie`.

## Card list columns {since=0.13.0}

The card list shows the state, due date, interval and how often a card was forgotten. Under **Columns** you add stability, difficulty, reviews and tags; your device remembers the choice. A click on a heading sorts by that column, a second one descending, a third back to the order the cards were added. New cards always come last when sorting.

Through the [API](/api-and-webhooks), `study.cards` with `query` runs the same search, and `study.custom` returns the cards of a custom session.
