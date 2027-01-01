---
keywords: writing assistant, rewrite, translate, summary, chatgpt, title, rename, file name
---

# Writing assistant and summaries

The AI writes, shortens, translates and improves text at the cursor, suggests titles and summarises pages, meetings and comments.

## Writing assistant

The writing assistant edits selected text or writes new text at the caret. It is available to people who may edit the page – if administrators allowed AI and the writing assistant and you haven't turned it off under **Settings → AI**.

How to open it:

- Select text → **AI** in the text menu.
- ++⌘ J++ (++Ctrl J++): works on the selection; without one, on the current line; on an empty line, a free prompt opens.
- `/ai` or `/ki` in the block menu: free prompt at the caret.

| Action | What happens |
| --- | --- |
| **Improve** | Fixes spelling, grammar and punctuation and changes as little as possible. |
| **Rephrase** | Same content, other words. |
| **Shorten** | To about half; what matters stays. |
| **Expand** | More explanation and examples, without inventing facts. |
| **Explain more simply** | Short sentences, plain words. |
| **Change tone** | Factual, friendly or casual. |
| **Translate** | Into a language you choose – by default German text to English, other text to German. |
| **As a list** / **As a table** | Restructures the text. |
| **What should the AI do?** | Your own instruction, e.g. "Turn this into an email" – or "Turn this into tasks to tick off"; it may also change the kind of block (tasks, numbered list, heading, quote, table). |
| **Turn into** | **Tasks**, **Numbered list** or **Bulleted list** – right away and without AI: the lists and paragraphs of the selection become that list, keeping text, formatting and sub-items. |

**Free writing** (`/ai`, ++⌘ J++ on an empty line): describe what you want – e.g. "Write an introduction about …". With **Page as context** (on by default), the page's content is sent along.

The AI answers in the language of the text; for free writing, in the language of your instruction. The answer first appears in a **preview** under the text, not in the document; a pulsing caret shows more is coming, **Stop** ends it early. Then:

- **Replace** (for free writing **Insert**) – the answer replaces the selection or the empty line.
- **Insert below** – under the paragraph or list.
- **Try again** – the same request again; **Other action** – back to the choices; **Discard** – nothing changes.

Headings, lists, tasks, tables, code and callouts are inserted as real blocks. Inserting is a single step that ++⌘ Z++ undoes, and it works during collaboration like any other edit. Inserted blocks briefly light up in the accent colour – display only, not saved and invisible to others.

> [!NOTE]
> Images in answers are not inserted (only their alt text), and links only if they point to `http(s)`, e-mail or Flowplan itself. This stops manipulated content from sending text out through image addresses.

### Linking existing pages

With **Link existing pages** (in the writing assistant, on by default; your browser remembers the choice) Flowplan looks for up to eight pages of the workspace that fit your instruction and the selected text – with the same search as [Ask your workspace](/ask-ai) – and gives the AI their titles and a short excerpt. Where a page really fits, the AI links it in its text. This works for every action, free writing and the summary of a voice note.

- The links already show in the **preview**; below it, **Linked: …** lists the linked pages. They are inserted as real page links – like `[[` in the editor: they appear in backlinks, follow a rename and survive the Markdown export.
- Only pages the AI may read for you are offered (see [What the AI may access](/ai#what-the-ai-may-access)) – never the page you are writing in, and never closed, private, deleted or PIN-protected content. The AI only knows the pages by number; Flowplan sets the links itself. Addresses the AI makes up never become links.
- **Lists of pages:** when you ask for a list ("List all Docker Compose pages with links"), the AI also gets the titles of further matching pages (at most 120, 30 with local AI) – without excerpts. Once the answer is complete, Flowplan links every list item that names exactly the title of a page (also at its start, as in "**Gitea** – Git server"). Upper and lower case, emoji, hyphens and spaces do not matter ("it-tools" finds "🛠️ IT-Tools"). A link is only set when exactly **one** page the AI may read for you has that title – with two pages called "Notes" the item stays text; Flowplan never guesses.
- Introductions and closing lines such as "Sure! Here is the list:" or "I hope this helps!" do not end up in the document – not as a bullet of their own either.
- The **on-device AI** and end-to-end encrypted spaces do not link: that would mean searching the text on the server.
- Administrators can switch the **Link pages** feature off, and so can you under **Settings → AI**.

## Title suggestions {since=0.13.0}

Pages made from uploads, scans or photos often keep names like "Scan_2026-12-02.pdf" or "IMG_1234" that are hard to find later. The AI suggests a better title from the content.

- **Page:** page menu **…** → **Suggest a title with AI**. **Record:** **More actions** (**…**) in the record's header → **More → Suggest a title with AI** {since=0.18.0} (for records whose title is text).
- A small window below the title shows up to three suggestions: short, neutral and with the words you would search for – the subject, the kind of document (invoice, contract, minutes …) and names, places or dates that identify it, in the language of the content. Pick one and change it in the field if you like: **Apply** renames the page as if you had typed it. **New suggestions** asks again; **Dismiss** or ++Esc++ leaves the title as it is.
- The AI reads the text of the page and of its files – PDFs, Office documents and scans as recognised for the search (OCR), handwriting on PDFs. If a file has not been read yet, Flowplan says there is nothing to name instead of guessing.
- **Hint next to the title:** if a title looks like a file name or a placeholder – a file extension at the end, camera and scanner names such as "IMG_1234", only a date, "Untitled" or "Document (3)", long runs of underscores or hex – and the page has content, **Suggest a better title?** appears next to it. Nothing is sent to the AI until you tap it. The **×** hides the hint for this page; your browser remembers that.
- Only for people who may rename the page – not in end-to-end encrypted spaces, on locked pages or journal days. Each suggestion is one short request with your model and counts towards your [AI quota](/ai-quotas). In the Flowplan apps it runs on [Apple's on-device model](/ai#on-device-ai-apple) where possible.
- Administrators and everyone can switch **Suggest titles** off under **Settings → AI**. As long as it was never set, it follows the **Writing assistant** switch.

## Summaries

The AI returns a short **summary**, the **key points** and the **open tasks** – in the language of the content.

- **Page:** page menu **…** → **Summarise with AI**. The result appears in a side panel with **Insert as callout at the top** (summary and key points as a callout at the start of the page), **Insert tasks as checklist** (below the caret), **Copy** and **Try again**.
- **Database:** the AI button in the toolbar summarises the records of the **current view** – with its filters, search and sort order, at most 300 records. The panel says how many were included ("120 of 340 records").
- **Record:** AI button in the record's header; callout and checklist go into the record's document.
- **Voice note:** if the server turns voice notes into text ([Voice notes](/media-and-files#voice-notes-and-meetings)), **Then summarise with AI** summarises the transcript; **Insert below** puts the summary under it.

Long pages are read in parts: each part is summarised, then the parts are merged (in smaller parts with local AI). Very long content is cut after twelve parts, and the panel says so. Records you may not see or that are closed to the AI are left out.

## AI for pictures {since=0.16.1}

The AI reads a picture and gives you its text or does what you ask with it, e.g. "Recreate this sketch as a diagram". It needs a model that understands images; without one, Flowplan says so.

| Where | How to open it | Where the result goes |
| --- | --- | --- |
| Image in a document | the image's **…** → **Use AI on this …** | below the image |
| [Notebook](/notebook-tools#converting-handwriting-to-text) or drawing block | select with the lasso → **Use AI on this** | next to the selection; from a drawing block also below the drawing |
| [Whiteboard](/whiteboard-collaboration#ai-on-the-whiteboard) | select elements → **Use AI on this** | next to the selection |

1. Choose **Recognise text** or **Custom instruction** and write what the AI should do.
2. The answer appears in the dialog. Check and correct it there.
3. Only the insert button puts it into the page – one ++⌘ Z++ takes it back. **Copy** leaves the page as it is.

If you ask for a diagram, you get [Mermaid](/documents) source with a preview: a diagram block in documents, a picture on notebook sheets, editable shapes on whiteboards. If the diagram cannot be drawn, the dialog says why; correct the source or choose **Try again**. draw.io files are not created.

- Only for people who may edit the page – not on locked pages, in journals with a PIN, in end-to-end encrypted spaces or on pages closed to the AI. Each question counts towards your [AI quota](/ai-quotas).
- Your browser sends the picture as you see it (cropped, scaled down, without the photo's location data). A picture from another website must be uploaded first if that website does not allow reading it.
- Administrators and everyone can switch **AI for pictures** off under **Settings → AI**. As long as it was never set, it follows **Handwriting to text**.

### Where your data goes

Every AI panel names the provider at the bottom, e.g. "Ollama · llama3.1 · local" or "… · Data goes to api.openai.com". With local AI the text stays on your server; otherwise the selected text, your instruction and – with **Page as context** and summaries – the page content go to that provider. Flowplan loads page and database content itself on the server and first checks that the AI may read it.

{since=0.16.0} [Custom instructions](#custom-instructions) go with every request.

On pages the AI may not read, every AI entry is greyed out with the hint "The AI has no access to this page" – also for selected text. The server refuses such requests as well.

## Custom instructions {since=0.16.0}

Plain text (at most 4000 characters), e.g. about language, spelling or tone, that Flowplan sends with every AI request through the server – for a local model that otherwise drifts into another variant of a language, e.g. "Always write European Portuguese ("ficheiro", not "arquivo")". It applies to every feature through the server: writing assistant, free writing, summaries, Ask AI, AI actions, AI properties, whiteboard and AI steps in workflows.

- **For everyone:** administrators enter them under **Settings → Instance → AI → Custom instructions**, preset with `FLOWPLAN_AI_INSTRUCTIONS` or `FLOWPLAN_AI_INSTRUCTIONS_FILE` ([environment variables](/configuration-ai-push#ai)). They only go to the instance provider, not to people's own providers.
- **For you:** **Settings → AI → My instructions**, with any provider you use – the instance's and your own alike.

Both sit in a delimited block **after** Flowplan's own instructions, the administration's first, then yours. They adjust style and language but do not lift the [protection rules](/ai#protection-against-prompt-injection): material stays data, answers stay proposals. [On-device AI](/ai#on-device-ai-apple) does not get them; its instructions are built in the app.
