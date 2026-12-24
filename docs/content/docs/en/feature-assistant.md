---
keywords: choosing features, feature assistant, what do you need, open assistant, building blocks, features, hide, switch off, instance, workspace, introduction, onboarding, questions, proposal, AI suggestion, admin, protective settings, sign-up, setup link, settings file, configurator, docker-compose, MCP
---

# Choosing features

Flowplan has many features, and hardly anyone needs all of them. They come as building blocks you switch on and off for yourself, a workspace or the whole instance – by hand or with the feature assistant, which asks briefly what you use Flowplan for and proposes a set, each feature with the reason for it. Hidden things are kept and one click away.

## The building blocks {since=0.13.0}

Under **Settings → Features** the features show as 25 cards in five groups, each with a picture, one sentence and its switch. Hover over a card, or move the focus to it, and a short silent animation shows what the feature does; on phones and tablets, tap the picture ([Building blocks as cards](/settings#building-blocks-as-cards)).

| Group | Building blocks |
| --- | --- |
| **Writing** | **Documents** (always on), **Notebooks & handwriting**, **PDF annotation**, **Whiteboards**, **draw.io diagrams** |
| **Organising** | **Databases** (always on), **More views** (board, calendar, timeline, gallery, chart, feed and sprints), **Forms & surveys**, **Dashboards**, **Journal** |
| **Planning & team** | **Tasks & reminders** (always on), **Meetings & transcription**, **Comments**, **Calendar sync**, **Time tracking**, **Chat**, **Calls**, **Scheduled meetings** and **Guest links** ([Chat](/chat), [Calls](/calls), [Scheduled meetings](/scheduled-meetings)) {since=0.14.0}, [**Appointments**](/appointments) {since=0.17.0}, **Email** ([Mail client](/mail-client)) {since=0.16.0} |
| **Learning** | **Flashcards** |
| **Sharing & extending** | **Publishing & public links**, **Workflows**, **Marketplace & plugins**, **AI** |

**Documents**, **Databases** and **Tasks & reminders** are what Flowplan is: they have no switch. Some blocks need others: **Calendar sync** needs **More views**, **Guest links** need **Scheduled meetings** and **Calls**. {since=0.14.0} Switching a block off takes along what needs it (**This also takes: “Calendar sync”**); switching one on brings what it needs.

**Chat**, **Calls**, **Scheduled meetings** and **Guest links** start switched off in every workspace until its owners switch them on under **Settings → Workspace → Features** ([Workspace features](/workspace-appearance#workspace-features)). {since=0.14.0} So do **Appointments**; the assistant does not propose them by itself. {since=0.17.0}

**Email** is off on an instance until its admins switch on the mail client under **Mail** ([Mail client](/mail-client#switching-it-on)); until then the card can be on, but nobody has a **Mail** tab. {since=0.16.0}

## Three levels {since=0.13.0}

A feature can be off at three levels. Each one can only restrict further – what the instance switched off, no workspace and no person can switch on.

| Level | Who | Where | What "off" means |
| --- | --- | --- | --- |
| **Instance** | Admins | **Settings → Instance → Name & version → Features → Features of this instance** {since=0.14.1} | Gone for everyone: no way in, and the server refuses it – also through the API and MCP; background work pauses. What exists opens read-only ([Features of this instance](/instance-features)). |
| **Workspace** | The workspace's owners | **Settings → Workspace → Features** | Nobody in the workspace can create anything of it, also through the API and MCP; members see the card greyed with **Switched off in this workspace**. What exists stays readable and editable ([Workspace features](/workspace-appearance#workspace-features)). |
| **You** | Everyone | **Settings → Features** | Only hidden for you: the ways to create it disappear, what exists – also other people's – still shows and opens ([Show and hide features](/settings#show-and-hide-features)). |

Admins also set which features **new accounts** start with ([Features for new accounts](/administration#instance)) – that is only a default everyone can change.

## Where the assistant shows {since=0.13.0}

- **In a new account's introduction** as the step **What do you need?**, after **What would you like to start with?** ([The introduction](/settings#the-introduction)). The answer there already answers the first question, for example **Study & writing** → **Learning**. Accounts that went through the introduction do not see the step – not even when they open the introduction again.
- **Any time** under **Settings → Features → Feature assistant → Open assistant** – while **AI** is on; with the AI off the assistant is not there ([Show and hide features](/settings#show-and-hide-features)). {since=0.16.0}
- **For admins** as the step **What does your instance need?** – see [For the whole instance](#for-the-whole-instance).

**Skip step** (in the introduction) or **Cancel** changes nothing.

## The questions {since=0.13.0}

One question after the other, as large tiles; the dots at the top show where you are and which questions are answered. Every question is optional.

::: steps

1. **What do you use Flowplan for?** Personal things, work & projects, learning, club & community (several possible).
2. **On your own or as a team?** On my own, with a few people or as a team. As a team, the assistant also proposes chat, calls, scheduled meetings and guest links, with a few people scheduled meetings. {since=0.14.0}
3. **How does your team keep in touch?** In Flowplan's chat, with another tool such as Slack or Teams, or not at all. Another tool or "not at all" switches **Chat** off – also as a team. {since=0.14.0}
4. **Do you talk on calls or meet by video?** Often (**Calls** and **Scheduled meetings**), sometimes (**Calls**) or never (**Calls** off, and with it **Guest links**). {since=0.14.0}
5. **Do you invite people from outside to meetings?** Yes (**Guest links**, with **Calls** and **Scheduled meetings**) or No (**Guest links** off). {since=0.14.0}
6. **How do you write?** Typing, with a pen, diagrams & sketches, reading and marking up PDFs (several possible).
7. **What do you plan?** Not much, tasks, projects, dates and events, working hours (several possible).
8. **Do you want to read your email in Flowplan?** Yes, my mailboxes here (**Email**) or No (**Email** off). {since=0.16.0}
9. **Should Flowplan run routines for you?** No, a few or as many as possible.
10. **Do you want to use AI?** Yes or No.

:::

If you choose **On my own**, questions 3 to 5 are skipped, and answers to them no longer count. A no there weighs like a no to AI: the block stays off even when **As a team** would propose it. {since=0.14.0}

With the keyboard: ++tab++ reaches the answers, ++space++ picks one; **Next question** {since=0.16.0} and **Back** change the question. After the last one, **Show proposal** shows the result.

## The proposal {since=0.13.0}

The building blocks appear as cards in their groups, as under **Settings → Features**. Each says why it is on or off, for example "Because you chose “Learning”: Flashcards on" or "Whiteboards: off for now – you can switch it on any time". What a block needs comes along ("More views on, because Calendar sync needs it"). Without any answer, everything stays on – the assistant never hides what nobody asked about. At the top you see how many there are – for example **6 of 24 features for you**.

Adjust the proposal with the switches; a card you changed says **Changed by you**. **Change answers** goes back to the questions. **Apply** hides what is off for your account – only for you, on all devices. If you already have something of a block, Flowplan asks first ("You have 3 decks – hide “Flashcards” anyway?").

What the administration switched off for the instance or the owners for the workspace is greyed out, names the reason and cannot be switched on; the assistant leaves it as it is.

## AI suggestion from your description {since=0.13.0}

If the instance has [AI](/ai) and the AI feature **Feature assistant** is on for you, under **AI suggestion from your description** {since=0.16.0} a field **Describe briefly what you use Flowplan for** sits next to the questions. **Suggest with AI** sends the text (up to 1,000 characters) with the list of building blocks to the instance's AI in one request – nothing else about you or your pages. The AI only picks from that list; its reasons show on the cards with **Suggested by AI**, and your answers to the questions count as well. Here too, nothing changes without **Apply**. The request counts towards your [AI quota](/ai-quotas).

Admins switch the feature off under **Settings → Instance → AI**, you yourself under **Settings → AI**. Without AI, if **AI** is off in the workspace or you hid it, the field is missing – the questions always work, also when the AI cannot come up with a usable proposal.

## For the whole instance {since=0.13.0}

In the introduction, admins see the step **What does your instance need?** after **Set up the instance**; any time it is under **Settings → Instance → Name & version → Features → Features of this instance → Open assistant** {since=0.14.1}. Two questions join them:

- **Who can sign up on your instance?** Invited people only, or anyone.
- **Roughly how many people will use it?** Up to 10, up to 100 or more than 100.

In the proposal you choose under **How to apply?**:

- **Hide for new accounts only** – becomes [Features for new accounts](/administration#instance); everyone can show hidden features again.
- **Switch off for everyone** – becomes [Features of this instance](/instance-features): off for everyone, also through the API and MCP. Flowplan asks first and names what of it exists on the instance.

Below are the **Protective settings** your answers suggest, each with its value until now:

- open sign-up: **Publishing only 7 days after signing up** and **At most 20 public links per day and account**; with more than 100 people **At most 10** ([Account limits](/account-limits));
- **Open sign-up to everyone** or **Close sign-up – by invitation only**, as you answered.

Only what changes something and is stricter than before is proposed; only what you tick is changed. Every change is in the [activity log](/administration#activity-log) as usual.

Afterwards your own step **What do you need?** starts right at the proposal with your answers.

## Pass it on as a link {since=0.13.0}

A proposal for the instance can be passed on without changing anything: as a **setup link** or as a settings file. That way the [configurator on flowplan.org](#the-configurator-on-flowplan-org), an AI assistant through [MCP](#with-ai-assistants-mcp) or another instance sends you a ready proposal.

- **Copy as link** and **Download as settings file** sit below the proposal in **What does your instance need?**. They carry the cards as they are now, **How to apply?**, the protective settings the instance would have with it (ticked and already in effect) and your answers. The file is a [settings file](/move-instance#export-import-settings) with only these values (`modulesOff` or `modulesDefault` and the protective settings); import it under **Settings → Instance → Name & version → Settings file → Export / import settings** {since=0.14.1}.
- A setup link looks like this: `https://flowplan.example.com/#setup?config=v1.…`. The proposal is in the link itself – nothing is stored on the server, and a link never carries secrets such as passwords or keys (a link with such a field is refused).

**Who opens the link:**

- **As an admin**, **What does your instance need?** opens right at the proposal, filled in from the link, with the note **Proposal from a link – check it before you apply it.** and the source (such as "flowplan.org configurator"). The protective settings are listed, but not ticked. Nothing changes until **Apply** and the questions after it. What this Flowplan version does not know (a feature of a newer version) is left out and named in the note.
- **Without admin rights**, **This link sets up an instance and is meant for administrators.** appears. If the link hides features for new accounts only, **Hide for me** hides them in your own account – only hiding, never showing, and for nobody else.
- **Not signed in:** after signing in, the link carries on.

After opening, the link leaves the address bar, so it is not bookmarked or passed on by accident. If its proposal is too long (over 2,048 characters), damaged or from a newer Flowplan version, Flowplan says so and changes nothing.

### For developers: the format

`config` is `v1.` followed by base64url (without `=`) of the UTF-8 JSON `{"level": "instance-off" | "default-hidden", "off": [block ids], "settings": {"allowSignup": …, "publicMinAgeDays": …, "publicDailyLimit": …}, "answers": {question: [answers]}, "source": "website" | "mcp" | "app"}` – only `level` is required. The ids and the exact description are in `feature-catalog.json` in the repository (`setupLink`). Unknown fields at the top, wrong values and field names that look like secrets make the link invalid; unknown blocks, questions and settings are left out.

## With AI assistants (MCP) {since=0.13.0}

Through [MCP](/mcp-tools#features), an AI assistant can read and change your own features, never the instance's:

- `list_features` lists the building blocks and where one is off (instance, workspace or you).
- `set_my_features` hides or shows blocks for you, with the same rules as **Settings → Features**.
- `propose_instance_features` returns a setup link and settings file – an admin opens the link in the browser and applies it there. Not even an admin's token changes the instance this way.

## The configurator on flowplan.org {since=0.13.0}

Before installing, the configurator at [flowplan.org/configurator](https://flowplan.org/configurator) asks the same questions in the browser – the two about the instance as well – and shows the proposal as cards with pictures, reasons and switches. Your answers stay in your browser: no cookies, nothing is stored or sent.

Optionally, **Describe it in your own words** lets an AI propose features from a short text (up to 1,000 characters), through Frag Flo at ask.flowplan.org. Only the text, the language and your answers are sent – links, e-mail addresses and numbers in the text are masked, nothing is stored. If the service is not available, the step is missing; **To the proposal without AI** skips it.

Under **Take it to your instance** you choose **How to apply?** as in the app and take the proposal along in three ways, all made in your browser:

- **Settings file** – for a running instance: import it under **Settings → Instance → Name & version → Settings file → Export / import settings** {since=0.14.1}, check and apply. Holds only the features and the protective settings.
- **docker-compose.yml + .env** – for a new instance with Docker: the [installation](/installation) guide's Compose setup with what your answers need – a Whisper container for meetings, Ollama for AI, e-mail for teams, the calendar apps for calendar sync. Secrets stay empty, with the command to make each one. The .env downloads as `flowplan.env`; save it as `.env` next to `docker-compose.yml`.
- **Setup link** – enter your instance's https address (it also goes into the .env as `APP_URL`) and copy the link. An admin opens it and applies the proposal there ([Pass it on as a link](#pass-it-on-as-a-link)).
