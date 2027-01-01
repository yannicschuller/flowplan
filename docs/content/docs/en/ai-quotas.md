---
keywords: ai, quota, limit, tokens, cost, budget, usage, groups, exemption, workflows, remaining
---

# AI quotas

Administrators can limit how much AI is used through the [instance's provider](/ai#providers) – for the whole instance, as a default per person, for roles and groups and for single accounts, per day, week, month and year. Everyone sees how much they have left.

> [!NOTE]
> **Only the instance's provider counts.** A person's [own provider](/ai#for-users) with their own key and [on-device AI](/ai#on-device-ai-apple) never count and keep working when a quota is used up.

## What counts {since=0.11.0}

- **Tokens:** input and output together, as the provider reports them – otherwise Flowplan estimates them from the length of the text.
- **Or cost:** with prices per model entered under **Settings → Instance → AI → Quotas & prices** {since=0.14.1} (per million tokens, input and output separately), limits can also be set as estimated cost in the instance's currency. A model without a price then does not count – administrators see a note about it.
- **Every AI feature** with the instance's provider: writing assistant, summaries, Ask AI, AI actions, AI in databases, whiteboards, handwriting, pictures, flashcards and meeting notes. [Semantic search](/ask-ai#semantic-search-optional) counts towards the whole instance's limit, not towards a person.
- **Workflows** keep their own daily budget. Whether their AI nodes count towards the whole instance's limit is a setting (default: yes); they never count towards the person a workflow runs as.
- **Not counted** is the transcription of voice notes and meetings: it runs on its own Whisper service, not through the AI provider.

The periods are calendar periods in the time zone the administrators choose: a day starts at midnight, a week on Monday (or Sunday), a month on the 1st, a year on 1 January.

## For admins {since=0.11.0}

Under **Settings → Instance → AI → Quotas & prices → Quotas** {since=0.14.1}:

::: steps

1. Choose the **unit**: **Tokens** or – with prices per model – **Cost**. Changing the unit clears the limits entered.
2. Set the **time zone** and **Week starts on**.
3. **Note from** (default 80 %): from this share people see a note; for the whole instance you get a notification.
4. Switch **Workflows count towards the instance ceiling** on or off.
5. Enter the numbers per day, week, month and year under **Limits**. Empty means: no limit for that period. Several periods apply at once, for example 50,000 tokens a day and 1 million a month.

:::

The levels:

| Level | Applies to |
| --- | --- |
| **Whole instance** | Everyone together – a ceiling so the bill cannot run away. It always applies on top. |
| **Default per person** | Everyone without their own limit and without a group with a limit. |
| **Roles** | **Administrators** and **Guests** (people who only have guest access). |
| **Groups** | Workspace groups – also those filled from SSO, SCIM and LDAP groups through the [SSO group mappings](/sso-oidc#map-sso-groups-to-workspaces). Also **directory groups** directly by their name – a SCIM, LDAP or SSO group without a workspace or mapping, also for accounts with e-mail and password that the directory lists as members ([Limits per group](/account-limits#limits-per-group)). {since=0.11.1} |
| **Single people** | More, less or **exempt**. |

Which limit applies to a person: their own, else the **highest** of their groups and roles (per period; if one of their groups leaves a period open, there is no limit for it), else the default. **Exempt** – a person or a group – lifts the personal limits; the whole instance's limit stays.

**Afterwards – once the quota is reached:** {since=0.11.1} In the **Afterwards** column (and in a person's **AI** section under **Once the quota is reached**) you choose per row what happens when the personal limit is used up: **AI off** (the default – requests are refused as before) or **go on with …** a model of the instance's provider (the default model, the models of the price list and of the model rules). Requests then go on with that model – counted, but no longer limited; the whole instance's limit still applies and refuses once it is reached. So a group can, for example, keep working with a small, inexpensive model after its monthly quota, while AI is off for everyone else until the next month. If a person belongs to several groups with a model for afterwards, the most capable one applies (as for the [model](#model-per-person-and-group)); their own limit without a model means: AI off. If the instance switches to another provider, a model chosen for the old one no longer applies (the choice shows “other provider – does not apply”).

**At most … for afterwards:** {since=0.11.3} Next to **go on with …**, **at most** limits the continuation per person – in the quotas' unit per day, week, month or year, for example 20,000,000 tokens a month; empty = unlimited as before. Only what ran with the model for afterwards counts. Once that is used up as well, AI is off until a period starts again (“AI off until …”); the instance's limit still applies on top. Which limit applies follows the other rules: the person's own rule, else the most generous of their groups and roles that go on (if one of them leaves the period open, it is open), else the default. When the unit changes, the limit starts empty. In the [export / import](/en/account-limits#export-import) it is `aiAfterTokens` (and `defaultAfterTokens`).

**Right at the person or group:** under **Settings → Instance → Users** every person has, in the section **AI**, their **Quota** – **Inherited** (with what applies now), **Custom limits** per day, week, month and year, or **Exempt** – and below it their usage per period with what is left. Groups have the same in the workspace's **Groups & permissions → Manage** dialog (administrators only). These are the same limits as in the table here, no second store. There you also set the [model](#model-per-person-and-group); the **Limits** table shows it in the **Model** column, the **By person** table the model that applies to each person. {since=0.11.0}

Under **Usage and limits** you see, for the chosen period, the usage of the whole instance, per person (sortable by usage, what is left or name, with the limit and where it comes from), per group and per model. The [AI statistics](/administration#monitoring) show the instance's limit as a line.

**Notifications:** when the whole instance reaches the note share and later 100 %, every administrator gets one message per period (kind **AI quota of the instance** under **Settings → Notifications**).

## Model per person and group {since=0.11.0}

The model under **Instance provider** is the **instance default**. You can give single people, groups or roles another model of the same provider – for example, the whole instance uses a small, inexpensive model such as Claude Haiku, but certain people use Claude Opus.

- **For a person:** **Settings → Instance → Users**, click the person, section **AI** → **Model**. You can choose **Instance default**, the models of the price list and – with the arrow next to it – every model the provider reports. If the person belongs to a group with its own model, the first entry is **As group …**; **Instance default** then still applies to them.
- **For a group:** in the workspace settings under **Groups & permissions → Manage** (visible to administrators only) or in the **Limits** table under **Settings → Instance → AI → Quotas & prices → Quotas** {since=0.14.1}, column **Model**. The roles **Administrators** and **Guests** are there as well.

Which model applies to a person:

1. their **own** model (or the **instance default**, fixed),
2. else the **most capable** of their groups and roles – the one with the highest price per million tokens (input and output) by the [price list](/ai-quotas#what-counts); models without a price rank below priced ones, and among equals the name decides,
3. else the **instance default**.

This holds for every AI feature and is decided on the server. [Workflows](/workflows) use the model of the person they run as (the role **Administrators** does not count there, since workflows never run with administrator rights). A person's [own provider](/ai#for-users) and [on-device AI](/ai#on-device-ai-apple) choose their own model. If the instance switches to another kind of provider (say from Anthropic to OpenAI), the models set so far no longer apply until you choose them again – the table marks them **other provider – does not apply**. Every change is in the log under **Monitoring**.

### Up to … – your choice {since=0.11.6}

For a group or role you can choose **Up to Opus – your choice** (or **Up to Sonnet …**) instead of a fixed model. Its members may then use that model or a smaller one of the instance: the Haiku, Sonnet and Opus models that cost no more by the price list (for providers without these families, all models of the price list that cost no more). Whoever may use more than one model through groups and roles picks it in the AI panel or under **Settings → AI → Default model**. What they start with is set next to the rule: **Default: smallest model** (the cheapest allowed by the price list) or **Default: most capable model**; new rules start on the smallest, older ones stay on the most capable. If several such rules apply, a person gets the smallest only when all of them say so. A person's own model still applies as fixed. The server checks every choice; if the plan no longer allows the chosen model, the default applies again. [Workflows](/workflows) always use the most capable allowed model. The quota counts the chosen model. In the [limits file](/account-limits), `"aiModels": "all"` means “Up to Opus – your choice”.

## Several providers {since=0.17.1}

**Add provider** saves up to 10, for you or in the instance settings. **Use** switches to another one without entering anything again; running answers finish with the old one. The active one can only be deleted after switching. Models set for people or groups apply to every provider of the same kind. For the instance, switching may rebuild the index of semantic search.

## For users {since=0.11.0}

- **Settings → Storage & AI** shows a bar per period: “1,500 of 10,000 left” and when it starts again – in tokens or, if the administrators chose cost, in money –, plus your models ([Storage & AI](/account-limits#storage-ai-in-the-settings)). Up to 0.11.2 this was under **Settings → AI → AI quota**; there is only a line with a link there now. {since=0.11.3}
- **Notice at 80 %:** when your personal quota reaches the note share and then 100 %, a notice with **View storage & AI** appears at the top once per period. {since=0.11.3}
- **In the AI panels** (Ask AI, writing assistant, summary) a small note appears once less than 20 % is left (or what the administrators set).
- **Going on afterwards:** if the administrators set a model for afterwards for you, **Storage & AI** says “After that, AI goes on with ….” – and AI keeps working with that model until the whole instance's limit is reached. If the continuation has a limit of its own, what is left of it is shown too (“then goes on with Haiku – 12M tokens left this month”); once that is used up as well, AI is off until the time shown. {since=0.11.1}
- **Choose the model:** if the administrators allow you several models, the model line in the AI panel becomes a picker: “most capable”, “balanced”, “fast & low-cost”. If your quota counts cost, smaller models make it last longer. The choice applies at once to every AI feature on all your devices. {since=0.11.6}
- **Used up:** a request that would cross a limit is refused before it reaches the provider – with the time it works again and the alternatives: your own provider (if allowed) or on-device AI. Every AI feature shows the same message.

Scripts and AI assistants read the same with `GET /api/ai/quota` (API token with the permission **AI and transcription**, see [OpenAPI](/openapi)).

## Frequently asked questions

**How exact is the estimate beforehand?**
Before sending, Flowplan counts the length of the request and the longest answer allowed. If that no longer fits the quota, the request is refused. Afterwards it counts what the answer really used.

**Do earlier requests count?**
Counting starts with this version. It is separate from the usage statistics under Monitoring and runs even when those are switched off.

**What happens to the usage of deleted accounts?**
It stays in the whole instance's usage, without a person.
