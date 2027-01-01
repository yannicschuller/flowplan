---
keywords: journal, review, weekly review, monthly summary, streak, heatmap, statistics
---

# Overview and review in the journal

Streak, heatmap and tracker history on the journal page, and the review of a week or a month – as numbers, as a page or summarised by AI.

## Overview on the journal page

- **Streak**: how many days in a row you have written, plus the longest streak, entries and words.
- **Heatmap**: your days as squares, the darker the more you wrote. It starts at the first entry and grows to a year; once the journal is older, the arrows take you to earlier years. A click opens the day or – as in the calendar – creates a past day without an entry. On a phone a tap shows the month as a calendar, where you open the day. With the keyboard, <kbd>↑</kbd>/<kbd>↓</kbd> go from day to day, <kbd>←</kbd>/<kbd>→</kbd> by a week, <kbd>Home</kbd>/<kbd>End</kbd> to the first and last one. {since=0.18.0}
- **On this day**: entries from a week, a month, half a year and whole years ago.
- **Last 30 days**: the course of every tracker.
- **List or calendar**: the list shows an excerpt, place, mood and the first photo of each day; the calendar shows a month with photos as backgrounds.
- **Fill in a day from the calendar:** if you may write in the journal, clicking a past day without an entry creates it (**Create entry**) – as in a [day page's month calendar](/journal#from-day-to-day). Days after today stay locked. {since=0.12.3}

### Set up the overview {since=0.18.0}

Under **Set up journal → Overview** you decide for the whole journal what its page shows. Everything is on by default:

- **Above the days**: streak, entries and words, heatmap, on this day, last 30 days. With all of them off, “Today” and the days remain.
- **Each day in the list**: excerpt, place, mood and photo.
- **Also in the list**: further trackers and up to 20 [page properties](/page-tags#tags-and-properties), relations and rollups included. Of linked records everyone sees only the titles they may read.

Anyone who may write in the journal can change this. **Set up journal → Day bar → Heatmap** (off by default) also puts the heatmap above every day: one row to unfold that takes you to any day.

### Days by month and year {since=0.18.0}

The list is grouped by month, and by year as well from the second year on. A click on a heading folds or unfolds it; at first the topmost months are open. **Jump to …** takes you to a month or year, and next to it you choose **Newest first** or **Oldest first** – the device remembers that.

## Review

**Review** sums up a week or a month: days, words, completed and still open tasks, tracker averages, places and photos. **Copy as Markdown** takes the summary along, for example into a weekly report.

### Summarise with AI

**Summarise with AI** in the review has the [AI](/ai-writing#summaries) sum up the week or month shown: highlights and achievements, a chronological overview and what is still open or needs following up – in the interface language. It works from each day's text, the completed and still open tasks, the trackers and places.

- The result appears as a **preview** first; nothing is saved. **Copy**, **Try again** and **Discard** sit below it.
- **Save as page** creates a sub-page of the journal, such as "AI summary October 2026", with a note that it was made with AI. There is one such page per journal and period: ask again for the same period and the review offers **Open** or **Create again and replace**. Replacing changes the page's content; the previous state stays in the version history.
- A journal with a [PIN](/journal#pin-lock) is closed to the AI, even while it is unlocked. Days closed to the AI ([Close pages and spaces to AI](/ai#close-pages-and-spaces-to-ai)) stay out, with everything that belongs to them.
- The button is only there when summaries are available to you and the AI may read the journal; otherwise it is greyed out or missing. The AI reads long periods in parts.

### Monthly summary

In the review of a month, **Create monthly summary** creates a normal sub-page of the journal – not a day – and opens it, such as "Monthly summary October 2026". It holds:

- days, words, completed and still open tasks in numbers,
- **Highlights**: tracker averages, places, photos and the completed tasks with a link to their day,
- **Still open**: tasks from this month that are still open today, with a link to the day they are on now,
- **Days**: every day as a link with the beginning of its text.

The page is built from your entries alone, without AI, and can be edited freely afterwards. If the month already has a summary, the review offers **Open monthly summary**; **Create a new one anyway** deliberately adds another one.
