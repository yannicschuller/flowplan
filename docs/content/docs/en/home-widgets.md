---
keywords: home page, widget, focus, pomodoro, timer, focus session, time tracking, hours, Fokus
---

# Home page widgets

What each widget of the home page shows – and how **Focus & time** helps you work with focus and keep an eye on your hours.

How to add, move and set up widgets is described under [Customize your home page](/first-steps#customize-your-home-page). Every widget has a heading of its own in the gear and, where it fits, further settings.

{since=0.18.0} A record opens in the middle, over the home page, and closing it brings you back. If its database opens records beside or as a page, and on phones, it opens in its database.

## The widgets

| Widget | Shows |
| --- | --- |
| **Greeting** | Your name, the date and a line for the day. |
| **Recently edited** | Pages edited lately – or, as **Recently viewed**, the ones you opened last. |
| **Favourites** | Starred pages and records. |
| **In your workspace** | The top-level pages of all spaces or one. |
| **Inbox** | Mentions, comments and assignments. |
| **Activity** | Who changed what in the workspace lately. |
| **My activity** | Pages you created and edited – per week, month or year, visible only to you. |
| **This week** | Pages edited, records completed, open tasks and time tracked since Monday. Completed records only count if you may see them and their status. {since=0.11.5} |
| **My tasks** | Your tasks as in My tasks – add, filter, tick off and move them (see below) – or the open records of a database view. |
| **Agenda** | The next days from calendar views and connected calendars. |
| **Database view** | A view as a compact list, table or board. |
| **Habits** | Today's habits to tick off. |
| **Counter** | Count, sum or average of a view with its history. |
| **Cards for today** | What you can study today in your [flashcard](/flashcards) decks, with your streak and a start button. |
| **What are you up to today?** | Quick starts for a new page, a note or a project. |
| **Journal today** | Today's entry with your streak – and a few quick lines to add. |
| **Pinned page** | One page with a preview and its sub-pages. |
| **Quick capture** | Write an idea into the capture database. |
| **Scratchpad** | A small note just for you, on all devices.{since=0.16.1} What you write shows up on your other open devices within a few seconds. |
| **Focus & time** | Start a focus session, track time on a record, the running timer and this week's hours (see below). |
| **Links** | Your bookmarks in one place. |
| **Instance status** | Backups, error rate, background workers and storage – for administrators only. |

**Read-only and protected pages** carry the same mark after their title as in the page tree: a lock for **Read-only**, a key for **Protected with password**. This holds for every widget that names pages, such as **Recently edited**, **Favourites** and **In your workspace**. {since=0.17.1}

In the gallery they sit in four groups: **Overview**, **Plan**, **Write & capture** and **Tools**. Flowlets of the workspace add a fifth, **Flowlets**. {since=0.16.0}

## Property below the name {since=0.18.0}

**In your workspace** can show a second line below each page name, such as a description. In the gear, pick one of the pages' [properties](/properties-and-formulas) under **Property below the name**; with **None** the widget shows the name alone. Pages without a value show only their name, and long texts end after two lines. You can choose the properties of the whole workspace and, when a single **Space** is selected above, that space's own as well. As on the [cards of a space](/subspaces), you only see values of pages you may read.

## Quick capture with text {since=0.18.0}

In the **Quick capture** widget a text field appears below the title as soon as you write one. What you write there becomes the content of the new record. <kbd>Enter</kbd> in the title captures, in the text field it starts a new line; <kbd>⌘</kbd> <kbd>Enter</kbd> or <kbd>Ctrl</kbd> <kbd>Enter</kbd> captures from both fields. Then both are empty and you can write the next title.

## Flowlets {since=0.16.0}

Each block of the workspace's [Flowlets](/flowlets#on-the-home-page) can be a widget: pick it under **Flowlets** in the gallery. Its heading, size and the choice of Flowlet are set in the gear like any widget's; its data sources are bound in the widget itself.

### The menu in the heading {since=0.17.0}

The widget is the Flowlet's frame: one title, no second border, no caption. **Data sources** and **Edit** are in the **⋯** menu next to the title. It appears when you point at the widget or reach it with the keyboard; on phones it is always there. Dashboards work the same way.

The widget shows the Flowlet in the same isolated frame as in a document, with the same approval and only your rights, but without a page: a Flowlet learns no page title here. If the Flowlet was removed, switched off or blocked, the widget shows a short note and keeps its settings until it is back.

## Month and row {since=0.16.0}

Two widgets have another choice under **Display** in their gear menu. Existing start pages stay as they are.

- **Agenda** as **Month**: a month grid whose week starts as the other calendars in your language do. Today is highlighted, a dot marks days with events. The arrows go a month forward or back, **Today** goes back. A click on a day shows its events below the grid; an event opens as in the list. With the keyboard, the arrow keys move the day, Page Up/Down the month, and Enter picks it. It shows the same calendars and tasks as the list, and only what you may see.
- **Agenda** with iCal links and documents {since=0.17.1}: your [iCal calendars](/device-calendars#calendars-by-ical-link) show too, as long as no single calendars are chosen in the gear; otherwise tick them there. A click shows time, place and description. **Show due tasks too** adds your tasks from documents, which you tick off right here.
- **Recently edited** (or **Recently viewed**) as **Row**: the cards in one line that scrolls sideways – by swiping, with the trackpad or with the arrows at its edges, which appear only when there is more in their direction. A row shows up to 24 pages, cards and the list up to 12.

## My tasks {since=0.14.1}

With the source **My tasks** (the default) the widget is a compact version of [My tasks](/tasks-in-documents#tasks-with-assignee-and-date): the same tasks from documents and records from databases, the same rows and commands.

- **Add a task …**: write the task in natural language – “tomorrow”, “Friday 3 pm”, “every Monday” or “!1h” show as 📅, 🔁 and 🔔 chips before you save. **Tab** opens the search for the destination (your page “Tasks”, a task database or today's day of a journal), **Enter** adds the task.
- **Filter**: the chip next to the title shows the due range (such as **Today** or **Next 7 days**) and opens the same filters as My tasks – due date, source, person and **Show completed**. The choice applies to this widget only and is saved with it, on all your devices.
- **Rows**: box, title, the page or record the task is in, status and date – overdue first, within a day by time. How many rows the widget shows is set in the gear under **Number**; **All** opens My tasks.
- **Ticking off**: a notice then offers **Undo**. ⌘Z or Ctrl + Z brings back the task last ticked off in the widget.
- **⋯** at the end of a row opens its menu: status, **Move to …** (another date), **Edit title**, **Reminder**, **Repeat …**, **Move to page …** (to another document or a database; **Today (journal)** at the top puts it into today's journal day and creates the day if needed {since=0.14.1}), **Open** and **Delete task**. On touch screens a long press on the row opens it too.

Selecting several tasks, dragging, the search and the board are only in My tasks itself. With the source **Database view** the widget shows the open records of that view to tick off, as before; what it shows is then set in the gear.

## Focus & time

The widget combines a focus timer in the style of the Pomodoro technique with your time tracking.

### Start a focus session

Without a session running, the widget shows buttons with minutes: your own length, 25 and 50 minutes (duplicates are left out). A click starts the session. You set the length in the gear under **Focus time in minutes** – 5 to 120, default 25.

While it runs, the widget shows **Focus** with the time left (minutes and seconds). Once it is over, a **Break** of 5 minutes starts by itself with its own countdown; after that the widget shows the start buttons again. **Stop** ends the focus time or the break at once.

At the end there is no sound and no notification in the browser – the widget just switches to the break. Start it in the app for iPhone or Android and the app shows the time left as a Live Activity or ongoing notification and follows the switch to the break ([Live Activities](/mobile-widgets#live-activities-and-ongoing-notifications)).

There is one focus session per person: start it on the home page and you also see it on your other devices and in the apps' widgets – and can stop it there.

### Time tracking and hours

- **Running timer**: when [time tracking](/projects-and-tickets#time-tracking) is running on a record, the widget shows its title and the time elapsed. A click on the title opens the record, **Stop time tracking** (the stop symbol) stops it.
- **Track time on …** {since=0.14.0}: start up to three suggestions with one click – what is scheduled right now (**Now**: a record whose time range is running or whose time was a moment ago), what comes next today (with its time, all-day ones after) and what you tracked recently (**Recent**). Scheduled means today in the date of the database's calendar or timeline (else its first date property); done records are left out. For anything else, **Track time on …** opens a search over the records. Only records of this workspace are offered, from databases with time tracking that you may edit and whose time tracking you may change. Only one timer runs at a time: start a new one and the old one stops, with a notice naming both.
- **Today · This week**: at the bottom are your hours tracked today and this week (Monday to today, in your time zone) – from all your time tracking, a running timer included. A session past midnight counts for both days.

While a timer runs, a newly started focus session books to the same record – the widget says so below the buttons – and the timer stops with the focus time. {since=0.14.0} Without a running timer the focus session tracks no time: only what runs through time tracking goes into the hours.
