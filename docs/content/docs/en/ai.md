---
keywords: ai, ollama, openai, anthropic, gemini, provider, set up, privacy
---

# Setting up AI

Optional AI for writing, summaries, questions to your workspace and databases – off by default, completely local with Ollama if you like, or with a key for OpenAI, Anthropic, Gemini or any OpenAI-compatible service. In the apps for iPhone, iPad and Mac optionally also [right on the device with Apple Intelligence](#on-device-ai-apple).

> [!NOTE]
> **AI in Flowplan is always optional.** After installation it is off. Administrators decide whether it is available, which provider is used, who may use it and which features are allowed. Everyone can switch it off again for themselves and decide which pages the AI may read. With [Ollama](#ollama-completely-local) your text never leaves the server. The one exception to “off by default”: [on-device AI (Apple)](#on-device-ai-apple) is allowed because nothing leaves the device – administrators and everyone can switch it off too.

**More on this topic:** [Writing assistant and summaries](/ai-writing) · [Ask your workspace](/ask-ai) · [AI actions, databases and workflows](/ai-actions) · [Flashcards with AI](/flashcards-ai) · [Meetings](/meetings) · [AI quotas](/ai-quotas)

## Principles

- **Off until someone switches it on** – on the instance and for every person. The one exception is [on-device AI (Apple)](#on-device-ai-apple): it is allowed because nothing leaves the device, and it can be switched off just the same.
- **Every feature separately:** writing assistant, {since=0.13.0} [title suggestions](/ai-writing#title-suggestions), summaries, asking the workspace, AI in databases, AI actions, AI on whiteboards, {since=0.10.0} flashcards, {since=0.16.0} [dashboards](/dashboards#create-with-ai) and [Flowlets](/flowlet-editor#write-with-ai) – each allowed or switched off by administrators and everyone.
- **Only with your permissions:** the AI never reads more than you may see yourself – and only what you allow it ([What the AI may access](#what-the-ai-may-access)).
- **You see where your text goes:** every AI feature names the provider and whether data leaves the server.
- **Keys stay secret:** API keys are stored encrypted and never shown again ([Security of keys](#security-of-keys)).

## Providers

| Provider | Data leaves the server | Typical address |
| --- | --- | --- |
| **Ollama** | no (when Ollama runs on your own server or network) | `http://ollama:11434` |
| **OpenAI-compatible** | yes, to the chosen service – except for local servers such as LM Studio, vLLM or LocalAI | `https://api.openai.com/v1`, `https://api.mistral.ai/v1`, `https://openrouter.ai/api/v1` |
| **Anthropic** (Claude) | yes, to Anthropic | `https://api.anthropic.com` |
| **Google Gemini** | yes, to Google | `https://generativelanguage.googleapis.com` |

You enter the model freely – any model ID the provider knows. **Fetch models** next to the model field asks the provider for its models, also before you save; without a typed key Flowplan uses the saved one, but only for exactly the same provider and address. The list can be searched (arrow keys, <kbd>Enter</kbd>, <kbd>Esc</kbd>); picking a model puts it in the field, which stays free text. This works for the instance provider and for your own. {since=0.9.7} **Test connection** checks address, key and model with a short request.

{since=0.14.2} **OpenAI-compatible** providers also have an optional **Reasoning effort** (`reasoning_effort`, e.g. `none` or `low`), sent with every request – in chat, workflows and actions. Empty: not sent. Values depend on provider and model.

### Ollama: completely local

[Ollama](https://ollama.com) runs open models on your own server. Flowplan's `compose.yaml` includes a matching service that only starts on request:

```bash
docker compose --profile ai up -d
```

In `.env`:

```env
OLLAMA_URL=http://ollama:11434
```

Then choose the provider **Ollama** under **Settings → Instance → AI**. **Load installed models** shows what is there; **Download model** fetches more models with a progress bar, such as `llama3.1`, `qwen2.5` or `mistral`. For [search by meaning](/ask-ai), also download an embedding model such as `nomic-embed-text` and enter it under **Embedding model**.

> [!TIP]
> How well and how fast local models answer depends on the server. Small models (3–8 billion parameters) run on current CPUs; a graphics card makes them much faster. If Ollama runs on another machine in your network, enter its address – addresses in your own network are allowed for the instance provider.

## On-device AI (Apple)

> [!NOTE]
> **Optional and can be switched off at any time.** In the Flowplan apps for iPhone, iPad and Mac, Flowplan can use **Apple Intelligence right on the device**. **The text does not leave the device** – it goes neither to the Flowplan server nor to an AI provider. AI through the server is not affected and stays available.

**What you need:**

::: tabs
== iPhone and iPad
The Flowplan app for iPhone or iPad with **iOS/iPadOS 26** or later, on a device that supports Apple Intelligence (such as iPhone 15 Pro or later, iPad with an M chip).
== Mac (desktop app)
The desktop app 1.2.0 or later on a Mac with an M chip and **macOS 26** or later.
== Android
The Android app on a device with **Gemini Nano** (Google's AICore, such as Pixel 9 or later). {since=0.16.0}
:::

On iPhone, iPad and Mac, **Apple Intelligence must be switched on** (Settings → Apple Intelligence & Siri).

**What runs on the device** – the light actions on an open page:

- the [writing assistant](/ai-writing#writing-assistant) for selected text (improve, rephrase, shorten, expand, explain more simply, change tone, translate, as a list/table, your own instruction) and free writing at the cursor,
- the [summary](/ai-writing#summaries) of the open page, a record or a voice note – with key points and **open tasks** that the model extracts in a structured way.

**What stays on the server:** questions to the workspace, AI in databases, AI actions and summaries of database views. They still need an instance provider.

Results from the device carry the label **On this device**, and the bottom line reads “Apple Intelligence · only on this device”. The answer appears piece by piece as usual, and **Stop** cancels on the device too.

**Limits:** the on-device model is small and has little room (about 4,000 tokens for instruction, text and answer together). For the writing assistant that is enough for a few paragraphs; longer pages are summarised in parts. What is too long is taken over by the server if you may use AI there – otherwise Flowplan says the text is too long, or summarises only the beginning. If the model declines a request under its safety rules, it is not sent to the server instead.

**Switching it on and off:**

- **Everyone** under **Settings → AI → On this device**: **When possible (default)** – on the device when it can, otherwise on the server; **Only without AI on the server** – the device only when the server offers no AI; **Off** – Flowplan never asks the device. It also shows whether the device's model is **available**, **turned off in Settings** or **not supported**. Switching off **Use AI features** turns off on-device AI too.
- **Administrators** under **Settings → Instance → AI → On-device AI (Apple, Android)** for the whole instance (or with `FLOWPLAN_AI_DEVICE=off`, [configuration](/configuration-ai-push#ai)). The main switch **Turn on AI** applies to AI through the server; on-device AI has its own switch and is allowed by default – also without a provider.
- **On the Mac** also in the desktop app under **Settings… → Apple Intelligence (optional) → Use Apple Intelligence on this Mac** – on by default where it is available. Off, the app never starts the model and the instance cannot reach it. This switch applies to this Mac only.
- **Pages and spaces closed to the AI** stay closed, as do your own rules, the switches of the individual features, **Selected people** and **Guests too**.

**Encrypted spaces:** in [end-to-end encrypted spaces](/encrypted-spaces) there is otherwise no AI, because the server does not know the text. On the device there is: the writing assistant (AI button in the toolbar) and the summary work with the decrypted text on the device – nothing goes to the server, not even as a fallback.

> [!TIP]
> Apple's **Writing Tools** (proofread, rewrite, summarise in the text menu) also work right in the editor in the app for iPhone and iPad. They are part of the system and run independently of these settings.

## For admins

Under **Settings → Instance → AI**:

::: steps

1. **Turn on AI.**
2. Choose the **instance provider** (or **No provider**, see below), enter address, model and – if needed – the **API key**. **Test connection.**
3. **Who may use AI:**
   - **All** or **Selected people** – enable the latter per person under **Settings → Instance → Users**: click the person, then **More → AI features**.
   - **Guests too** – when off, guests have no AI features.
   - **People may add their own provider/key** – then everyone can set up their own provider with their own key in their settings. This also works with no instance provider at all: people use AI with their own account at a provider, without the instance paying for it.
4. **Features:** allow or forbid each one separately. Optionally turn on [semantic search](/ask-ai#semantic-search-optional).
5. **On-device AI (Apple, Android):** allowed by default, independently of the switch in step 1 ([on-device AI](#on-device-ai-apple)). Switch it off if there should be no AI on the instance at all.
6. **Save.**

:::

This covers three typical setups:

| Setup | Settings |
| --- | --- |
| Everyone uses the same AI | Instance provider, **All** |
| Only certain people | Instance provider, **Selected people**, enable them under Users |
| Everyone with their own solution | **No provider** (or one as well), **People may add their own provider/key** |

[Environment variables](/configuration-ai-push#ai) can preset all settings, e.g. for automated installations, until someone saves them here.

How much AI may be used through the instance's provider – for everyone together, per role, per group and per person, per day, week, month and year – you set under [AI quotas](/ai-quotas). {since=0.11.0}

Which model a person or group uses is set under [AI quotas](/ai-quotas#model-per-person-and-group).

### Close pages and spaces to AI

Owners of a workspace or a space can mark a **page** (under **Share → People**) or a **space** (in the space settings) **Closed to AI**. This applies to everyone and to everything below – sub-pages and database records. No AI feature reads this content, even if a person allowed it in their own rules.

New [contacts databases](/contacts) start closed to the AI; whoever manages the page can open them.

## For users

Under **Settings → AI**:

- **Provider in use:** which provider works for you and whether your text leaves the server ("Your text is processed on this server and does not leave it." with Ollama).
- **Use AI features:** switch AI off for yourself entirely – or single features.
- **On this device:** whether the device's model is available here and whether Flowplan should use it – **When possible (default)**, **Only without AI on the server** or **Off** ([on-device AI](#on-device-ai-apple)).
- **Set up your own provider** (if administrators allow it): provider, address, model and your key. Your own providers need public `https` addresses. If there is an instance provider too, choose under **Which provider to use** between **The instance's** and **My own**.
- **Add provider** saves several and switches with one click, for you or the instance ([details](/ai-quotas#several-providers)). {since=0.17.1}
- **My instructions** ([details](/ai-writing#custom-instructions)). {since=0.16.0}

**Model:** below **Provider in use** you see the model that works for you. If the administrators set it for you or your group, it says **Set by the administration** ([model per person and group](/ai-quotas#model-per-person-and-group)). {since=0.11.0}

**AI quota:** when the administrators set [quotas](/ai-quotas), **Settings → Storage & AI** shows how much AI through the instance's provider you have left and when it starts again; **Settings → AI** names it at the top in one line with a link. {since=0.11.3}

### What the AI may access

You decide which content the AI may read:

- **Everything I may see** (default) – with exceptions you exclude.
- **Only selected** – only workspaces, spaces, pages and databases you allow.

With **Add rule** you pick a workspace, space, page or database and **allow** or **exclude** it. Rules apply to sub-pages and records too; the closest rule wins. For example, allow a whole workspace and exclude a page with salary data in it.

The AI **never** reads:

- pages and records you may not see,
- other people's private records,
- the trash,
- journals with a PIN lock (even when unlocked),
- pages and spaces closed to AI.

On a page the AI may not read, AI features are greyed out with a note saying why.

When you ask the AI about a journal day (**This page**, the writing assistant, summaries), it also gets the "Completed this day" list – as you see it, and only what it may read. In workflows, the step [Read journal day](/en/workflow-nodes) hands a day to the AI. {since=0.9.6}

## Security of keys

- **Stored encrypted:** API keys – the instance's and everyone's – are only stored encrypted in the database (AES-256-GCM, bound to their owner; a copied value can't be decrypted elsewhere). The key for this comes from `FLOWPLAN_ENCRYPTION_KEY`, `FLOWPLAN_SECRETS_KEY` or the file `secrets.key` in the data folder ([Stored secrets](/configuration-storage#stored-secrets)).
- **Write-only:** a stored key is never shown again – not in the interface, the API, exports, backups or logs. Only "stored · ends in …abcd" with **Replace** and **Remove** is visible.
- **Bound to the address:** if the provider or address changes, the stored key is deleted. A key therefore never goes to a server other than the one it was entered for. Keys are only sent in headers, never in addresses; redirects are not followed.
- **No internal addresses for own providers:** people's own providers only reach public `https` addresses – no addresses in the internal network or of the server itself.
- **From environment variables:** a key from `FLOWPLAN_AI_API_KEY` is never stored in the database and only used for the provider from the variables.
- **Error messages** from providers are cleaned of keys before they are shown or logged.
- **No access with API tokens or in the demo:** API tokens can neither read nor change AI settings and cannot use AI features; in the demo, AI through the server is off (on-device AI is there with the default settings).
- **Limits:** at most 30 requests per minute, 300 per hour (`FLOWPLAN_AI_REQUESTS_PER_HOUR`) and 3 at once per person.
- **Backups:** `secrets.key` is not part of the instance backup. After restoring on another server without this file, Flowplan shows "stored but unreadable – please replace", and the keys are entered again.

## Protection against prompt injection {since=0.10.0}

Texts the AI reads – pages, records, e-mails, form answers, transcripts – can contain instructions someone hid there. Flowplan treats such material as data and does not let it decide recipients, targets or notifications:

- **Material stays in its block:** in the prompt, outside text sits between markers it can neither close nor open anew. So a page cannot pass for a source of the Flowplan help; AI properties get their task and the record's values apart; in **Ask this meeting** and the summary, the transcript and notes are data next to the question, not part of the rules.
- **Workflows:** an AI answer or outside data choose recipients, approvers and targets only when the [workflow setting](/workflows#workflow-settings) allows it; targets always stay in the workflow's workspace. E-mail to addresses from placeholders and the hosts of HTTP requests are restricted ([node reference](/workflow-nodes#notify)).
- **Meetings:** tasks from the AI summary notify their owners only once someone confirms **Notify assignees** ([Meetings](/meetings)).
- **MCP:** workflow tests are dry runs without outside connections, other people's content comes back marked as data, and Markdown written through MCP keeps no remote images ([MCP](/mcp#security-notes)).

## Frequently asked questions

**Do I have to use AI?** No. AI through the server is off until administrators switch it on, and everyone can switch it off for themselves. On-device AI is allowed because the text does not leave the device, and it is just as optional: **Settings → AI → On this device → Off**.

**Does anything go to the server with on-device AI?** No. The text is processed on the iPhone, iPad, Mac or Android device; the server only learns which setting you chose.

**Does it work without any cloud?** Yes, with Ollama on your own server. Then no text leaves the server.

**Does the provider train on my data?** That depends on the provider's terms. Flowplan only sends what a request needs, and only content the AI may read. If you want to be sure, use Ollama.

**Are conversations stored?** Flowplan does not keep requests and answers permanently; whatever you insert into pages is normal content with version history.

**Can the AI change things by itself?** No. AI actions are proposals; only when you select them and press **Run** are they created with your permissions.

**What about the MCP server?** The [MCP server](/mcp) is a different route: an external assistant such as Claude Desktop works with your Flowplan. It is independent of the settings here.
