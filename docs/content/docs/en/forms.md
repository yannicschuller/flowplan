---
keywords: form, survey, questionnaire, typeform, google forms, public
---

# Forms

A form view collects answers directly as records in the database – from members or, if enabled, from anyone with the link.

## Design a form

{{screenshot:database-form-desktop}}

::: steps

1. Create a view of the type **Form** in the database.
2. **Design form** opens the editor:
   - title, description and the label of the submit button,
   - questions: order, hide, **required**, help text per question,
   - question type: short or **long text**, **radio buttons** instead of a list, a **linear scale 1–10** for numbers; long text with **Formatting and pictures** (see [Long text with formatting and pictures](#long-text-with-formatting-and-pictures)),
   - **Enter fixed suggestions** and **Suggest earlier answers** for short text questions (see [Fixed suggestion lists](#fixed-suggestion-lists) and [Earlier answers as suggestions](#earlier-answers-as-suggestions)),
   - **Only show if …** per question (see [Conditions and pages](#conditions-and-pages)),
   - **Text block before**, **Text block at the end** and **New page from here** for explanations and several pages,
   - **title after submitting** and **confirmation text**,
   - what happens **after sending** (see [Settings](#settings)).
3. **Save form**.

:::

Flowplan checks required fields and input types in the browser and on the server. {since=0.16.0} Number questions take a decimal comma or point, whatever the browser's language (“199,99” stays 199.99, see [Properties](/database-properties#properties)); what is not a number is marked and not sent. Files properties allow uploads in the form. Flowplan does not take a completely empty answer, even when no question is required; a form that shows only checkboxes can be sent with none ticked {since=0.16.1}.

**Formatted descriptions** {since=0.9.8}: the form's description and the questions' help texts are small editors. Selected text gets **bold**, *italic*, underline, strikethrough, `code`, a link (http, https or mailto) or a text colour from a small bar; ++⌘ B++, ++⌘ I++, ++⌘ U++, ++⌘ ⇧ X++, ++⌘ E++ and ++⌘ K++ work too. <kbd>Enter</kbd> starts a new line. It shows like that in the form in Flowplan and on the published form; existing descriptions stay as they are.

### Long text with formatting and pictures {since=0.16.0}

A long text question can take formatted text and pictures, like a record's document. Switch on **Formatting and pictures** at the question in **Design form**; new long text questions have it on, existing forms keep their plain text field until you switch it on.

- The field gets a small toolbar: **bold**, *italic*, bulleted and numbered lists, a link (http, https or mailto) and `code`; ++⌘ B++, ++⌘ I++, ++⌘ E++ and ++⌘ K++ work too, and `- ` or `1. ` at the start of a line starts a list. It works with the keyboard, on phones, in public and anonymous forms and in the [customer portal](#customer-portal).
- **Pictures** (PNG, JPEG, GIF or WebP) come from **Insert picture**, the clipboard or by dropping them in: up to 10 per answer, at most 10 MB each. They follow the rules of [file uploads](#share-a-form) – the 25 MB per answer, the storage limits and, in anonymous forms, the daily budget and the [spam protection](#spam-protection) – and become files of the database.
- **Save the answer in**: **the record's document** shows the answer with its lists and pictures as blocks; the question's property then stays empty. **Property** keeps bold, italic, code and links in the text property; list items become lines and pictures links to their files. The title holds plain text only.
- Flowplan cleans every answer on the server: only these formats, only safe links and only the pictures uploaded with the answer. A [draft](#continue-later) keeps the text but not the pictures; add them again before sending.
- Surveys keep their plain long text questions.

### Conditions and pages

Every question, text block and page break can **Only show if …** an earlier answer matches – for example “Kind **is** Bug”, “Topics **includes** Billing”, “Subject **contains the text** invoice”, “Importance **is greater than** 7” or “E-mail **is answered**”. A hidden page break hides its whole page.

- Hidden questions are not required, and their answers are not saved – not even when they are sent anyway. The server checks the same rules as the browser.
- A question that depends on a hidden question stays hidden as well.
- With several pages a **progress bar** shows how far along you are (can be switched off); **Back** and **Next** change the page, and required questions are checked per page.

### Settings

Under **After sending**, **Confirmation by e-mail** and **Notify the team** – in the form editor and in a survey's settings:

- **Then redirect to**: an `https://` address the thank-you page leads to after 0–60 seconds (default 3). **Stay here** stops that. With the [customer portal](#customer-portal) the address is a button. {since=0.17.2}
- **Placeholders**: `{Name of the question}` inserts the answer to that question – in the title and text after submitting, in the redirect (there only after the domain name, e.g. `https://example.com/thanks?name={Name}`) and in the e-mail. Unknown names stay as they are; people, relations and files are not inserted.
- **Confirmation by e-mail to the people answering**: subject and text are up to you. The e-mail contains the text and the answered questions as a list – without hidden and internal properties – and, with the [customer portal](#customer-portal), the link to the request (then only this one e-mail is sent). It goes to the first answered e-mail question; in forms that are not anonymous, otherwise to the signed-in account's address. Anonymous forms only write when the person types their address. E-mail must be set up ([Configuration](/en/configuration)); at most 5 e-mails per hour go to an address, 10 per sender and 300 per form.
- **Notify the team**: the chosen members get a notification of the kind “Guest comments and guest records” for each new answer – if they may see the record.

### Fixed suggestion lists {since=0.11.0}

For a short text question that should offer set answers – places, departments, items –, enter them in **Design form** at the question with **Enter fixed suggestions**, **one per line**. While typing, the matching entries appear under the field from the first letter on: those starting with the typed letters first, then those containing them, each in your order. In an empty field, <kbd>↓</kbd> shows the list from the top. The answer stays free – anyone who needs something else just types it.

- The list works in **every** form, public and anonymous ones too: it only holds what you entered yourself, no answers of other people.
- Spaces at the start and end and empty lines are dropped, duplicate entries (also in other upper and lower case) count once.
- At most 200 suggestions per question, each at most 200 characters long. Below the field it says how many there are; with too many or too long ones the form cannot be saved.
- The published form only gets the lists of the questions it asks – not those of hidden questions.

If [earlier answers](#earlier-answers-as-suggestions) are switched on for the same question too, the fixed suggestions come first, earlier answers after them, without duplicates.

### Earlier answers as suggestions {since=0.11.0}

For questions that get the same answers again and again – a shopping or order list, a room, a project – Flowplan can suggest earlier answers while typing. Switch on **Suggest earlier answers** for a short text question in **Design form** and choose where they come from:

- **Own answers**: only values from records the person answering created.
- **All answers**: values from all records the person answering may see.

From two letters on, up to eight distinct values appear under the field – those starting with the typed letters first, then those containing them, the frequent and recent ones first. <kbd>↑</kbd> and <kbd>↓</kbd> choose, <kbd>Enter</kbd> or a tap takes one, <kbd>Esc</kbd> closes the list.

Privacy comes first:

- Suggestions from the server exist only in forms that are **Members only** and not **Anonymous** – otherwise anyone with the link could read other people's answers. In other forms the switch cannot be turned on; the reason stands right next to it, together with **Switch to “Members only”**. The button makes the form one for members and turns anonymous answers off (like the two switches under **Share form**); then the switch can be turned on. If the form should stay public, use a [fixed suggestion list](#fixed-suggestion-lists).
- They only come from records the person answering may read, with all permissions: the database's sharing, private records and properties with a read rule. A member who may send the form but not read the database gets no suggestions.
- Only the asked question's values are sent, nothing else of the records; very long values are not suggested.

In anonymous and public forms the browser can still offer what was typed **on this device** before (its own form history, if switched on in the browser). Flowplan stores nothing for that.

### Continue later

In forms and surveys that are not anonymous, **Save and continue later** keeps your answers so far as a draft for you (without files, and without the pictures of [formatted answers](#long-text-with-formatting-and-pictures)). When you open the link again, you continue on the same page; after sending, the draft is gone. Drafts unchanged for half a year are deleted.

## Share a form

Under **Share form**, switch the form on and copy the link.

{{screenshot:form-public-desktop}}

**QR code** next to it shows the link as a QR code – to download as SVG or PNG, or with **Print** on a sheet with the title and the link, e.g. to put up on a wall. {since=0.11.1}

- **Members only**: answering requires signing in; the answer carries the person's name. Anyone who opens the link without being signed in gets **Sign in**: it leads to the sign-in page with every way the instance offers – password, passkey, directory (LDAP) or single sign-on – and back to the form afterwards. {since=0.11.1}
- **Anonymous**: anyone with the link can answer, without an account and without a name. Files from anonymous answers count against a daily budget: 200 MB per form and `FLOWPLAN_ANONYMOUS_UPLOAD_MB` for the whole instance ([Configuration](/en/configuration)). How anonymous forms are protected against spam is described below.

Under public forms (not **Members only**), there is the link **Report content**, for instance for forms that ask for passwords. If the administration closes a form after a report, it is switched off and you get a statement of reasons ([Reports of public content](/content-reports)). {since=0.12.4}

### Spam protection {since=0.13.0}

Anyone with the link can fill in an anonymous form – programs that send answers in bulk too. Flowplan therefore protects them without a captcha, without cookies and without third-party services:

- **Computing task**: when the form opens, the page fetches a small task from the server, which the browser solves unnoticed while the person fills in the form (about half a second on a phone). Without a solved task Flowplan takes no answer; each task is valid for ten minutes and for one answer. Scripts or API clients that answer the form have to solve it as well.
- **Hidden field**: a field people never see. If a program fills it in, the answer is dropped – with the normal thank-you page.
- **Minimum time**: answers that arrive less than three seconds after the form was opened are refused ("Please wait a moment and send again"). The form waits out this time itself; only programs get the message.
- **Limits**: per form at most **5 answers per person in 10 minutes** and **200 answers per hour** in total (forms with sign-in: 1000). The person is recognised by a key derived from their address; Flowplan never stores the address itself, and the key only for ten minutes.

Under **Share form**, anonymous forms have **Spam protection**: set both limits there (per person 1–100, per hour 1–1000) and see the **blocked answers** of the last seven days by reason – failed security check, hidden field, too fast and limit reached. Forms for **Members only** are not affected.

Person and relation questions only exist in forms for members, because they would reveal members and records.

> [!NOTE]
> Copied or imported forms start switched off and for members only. In the demo, forms can be designed but not made public, and confirmation e-mails cannot be switched on.

## Answers

Every answer is a normal record: it appears in all views and can be filtered, assigned and commented on.

## Surveys

**Turn into a survey** makes a form a survey – or create a new page from the **Survey** template. The builder has five tabs: **Questions**, **Preview**, **Settings**, **Share** and **Results**.

On the left is the flow with numbered questions, text blocks and page breaks; on the right you edit the selected item. **Add question** shows the question types grouped into choice, rating, and text and details. Everything is **saved automatically**; the dot at the top right shows the state. {since=0.17.2} A new question is saved once it has text and answers; closing before that asks first. If a saved question lacks something, or a redirect its `https://`, saving waits and says why.

### Question types

Surveys have {{facts.questionTypes}} question types:

- **Text**: short answer, long text, e-mail, phone, website, number, date, time
- **Choice**: single choice, multiple choice, dropdown, yes / no – optionally with “Other” and a text field, a random order and a minimum or maximum number
- **Rating**: stars (3 to 10), Net Promoter Score (0–10), a scale with labels at both ends, a slider
- **Matrix (Likert)**: several statements with the same answers
- **Ranking**: put items in order
- **File upload**
- Also **text blocks** for explanations and **page breaks** for several pages.

Pasting several lines into an answer field adds several answers at once.

### Conditions

Every question, text block and page break can **Only show if …** an earlier answer matches – with the same comparisons as in [forms](#conditions-and-pages). Example: “What should we improve?” only appears for a recommendation score up to 6. Hidden questions are not required, and their answers are not saved.

### Survey settings

- a welcome page, a progress bar for several pages, a thank-you text with placeholders
- redirect, confirmation e-mail and team notification as for [forms](#settings)
- **Closes on** and **At most this many answers** – after that the survey takes no more answers
- **One answer per person** – signed-in people by their account, anonymous ones by their connection
- an accent colour
- **Turn back into a form** {since=0.17.0}: questions and answers stay

### Sharing and results

**Share** opens the survey. It can be public, so anyone with the link can take part, and anonymous, so without signing in and without names.

Every answer is a record of the database. Each question is a property, a matrix one property per row. So you can filter and sort answers, export them as CSV and process them with automations.

**Results** shows:
- the answers per day,
- per question the count and share of every answer,
- averages, minimum and maximum,
- the NPS score with promoters, passives and detractors,
- matrix tables, the average places of rankings (options nobody has ranked yet show “–” and come last) and the latest text answers.

> [!NOTE]
> Renaming a question keeps its answers. Changing the type so that the stored kind changes (e.g. from text to number) creates a new property – earlier answers stay in the old one.

## Customer portal

The customer portal turns a form into a service desk: whoever sends it can follow their request afterwards.

::: steps

1. Under **Share form**, switch on the **customer portal**.
2. Choose which properties are visible in the portal – for example **Status** or a due date. A select property named “Status” is preselected when you switch it on. People, relations and files always stay internal.

:::

After sending, the person sees a private link to their request. If they answered an e-mail question and e-mail is set up, the link also arrives by e-mail – in their language; with the confirmation e-mail switched on, it is part of that one e-mail. The page shows the status, their answers and a conversation with the team.

The team replies in the record under **Customer request**. Replies go to the person by e-mail; when they write back, the people on the record, everyone who already replied and whoever created the database get a notification. **Copy customer link** passes the link on when there is no e-mail address.

> [!NOTE]
> The link is the key: anyone who has it sees the request and can reply. Switching off the customer portal or the form stops all links from working; switching it back on restores them.

## Processing form answers

The workflow trigger **Form answer** starts a [workflow](/workflows) for every answer – for example with the template **Form → AI category → assignment**: the AI puts the answer into a category, the person responsible is set and notified.
