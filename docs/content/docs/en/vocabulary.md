---
keywords: vocabulary, glossary, terms, term, definition, explanation, synonyms, aliases, jargon, abbreviations, dictionary, mark, underline, tooltip, terminology
---

# Vocabulary

A vocabulary collects your team's terms and explains them where they stand: Flowplan marks them in documents, records and whiteboards and shows the explanation on hover.

The first step is always to turn a database into a vocabulary. Only then can you also add terms straight from a text.

## Create a vocabulary {since=0.17.0}

Any database can be a vocabulary. In the database, open **⋯ → Vocabulary** and switch on **This database is a vocabulary** (editing rights needed). Every record is then a term:

- **Title:** the term.
- **[Aliases](/properties-and-formulas#aliases):** synonyms, abbreviations and inflected forms, such as “contracts” for “contract”. They are marked in the same way.
- **The record's content:** the explanation, with formatting, links and pictures. If it is empty, the first text property with something in it is shown.

The **Glossary** template from the [marketplace](/marketplace) is quicker: it brings a definition, an area and aliases and already is a vocabulary. A workspace can have several vocabularies.

## Look of the marks {since=0.17.0}

In the same dialog you choose for each vocabulary:

- **Mark:** a dotted, dashed, solid or wavy line, or a coloured background. The default is a thin dotted line.
- **Colour:** one of the option colours, or none.
- **Colour of each term by:** a select property, such as **Area**. Each term then takes the colour of its option; terms without a value keep the vocabulary's colour.

## Mark plurals with an -s {since=0.18.0}

Switch on **Also mark with an -s at the end** in the same dialog: “APIs” then belongs to “API” and “Teams” to “Team”, without aliases of their own. It covers every title and alias of the vocabulary and is off at first.

- **One small s at the end of the word:** “LTS” stays another abbreviation than “LT”.
- **No automatic -s** for names that end in s, ß, x, z, a sign or a number on its own, such as “Box”, “C++” or “Version 3”, and names in other scripts. “MP3s” is recognised.
- **Names of their own come first:** if “News” is itself a title or alias, also in another vocabulary that applies there, that record is shown, not “New”.

Other forms, such as “companies”, are still added as aliases.

## Mark only in certain spaces {since=0.17.1}

A vocabulary applies in the whole workspace. If it is meant for one team only, choose **Only in chosen spaces** under **Applies** in the same dialog and tick the spaces. Sub-spaces are included.

- **What counts is the space of the page the text belongs to.** For a record, that is its database's space. With two pages side by side, or one embedded in the other, each follows its own. A synced block follows the page that shows it.
- **When you move a page** to another space, the marks change with it.
- **Deleted spaces:** while a chosen space is in the trash, nothing is marked there; once restored, it counts again. If all chosen spaces are deleted for good, the vocabulary marks nothing until you choose again.
- **Spaces you cannot see** are not named in the dialog. It only says that there are others, and saving keeps them.
- **Encrypted spaces** cannot be chosen.

The choice only changes where terms are marked. Who may read them is still up to the database's permissions. When the database moves to another workspace, in templates, and in an import without the chosen spaces, the vocabulary applies in the whole workspace again.

## See an explanation {since=0.17.0}

Hover over a marked term, or tap it on a phone or tablet. The card shows the term, its aliases and the explanation; you can click the links in it, and page links open in the same window. **Open record** takes you to the term. A link to the record, in a relation for example, shows the same card {since=0.18.0}. On read-only pages, <kbd>Tab</kbd> also reaches the first place of each term: <kbd>Enter</kbd> goes into the card, <kbd>Esc</kbd> closes it.

## Add a term from a text {since=0.17.0}

For this, the workspace needs [a vocabulary](#create-a-vocabulary) first: a database with **This database is a vocabulary** switched on. Without one, the entry is missing from the text menu.

Then select a word or a short phrase in the document and choose **Add to vocabulary** in the text menu. You can write the explanation right there, or continue in the record with **Add and open**. With several vocabularies you pick one; those that apply in the text's space come first. If the term already exists, the entry reads **Open in vocabulary**. If the entry is missing although there is a vocabulary, you may not add records to any of them.

The explanation goes into the first text property that everyone may read. If the vocabulary has none, you write it in the record.

## What is marked {since=0.17.0}

- **Whole words, everywhere:** every occurrence, whatever its case or accents. “API” in “APIs” is not marked unless you switch on [plurals with an -s](#mark-plurals-with-an-s); aliases are there for other forms. In scripts without spaces, such as Chinese, Japanese or Thai, and in Korean, also inside a run of characters.
- **The longest term wins:** “Definition of Done” comes before “Definition”.
- **Titles before aliases** {since=0.17.1}: if a name is one record's title and another's alias, the record with the title is shown. Two records can therefore name each other as aliases.
- **Not marked** are links, code, formulas and mentions, the term's own record, and presentations.
- **Whiteboards:** sticky notes, text elements and the text of shapes.

The marks are display only. They are never part of the document or the whiteboard, so they are missing from the history, from exports, in print and on published pages and share links. [Encrypted spaces](/encrypted-spaces) have neither vocabularies nor marks.

## Who sees the terms {since=0.17.0}

Everyone who may read the database. Restricted records and properties count here too: anyone who may not read a term sees neither the mark nor the name. Guests only see vocabularies shared with them.

If the marks distract you, switch them off for yourself: **Settings → Appearance & language → Mark vocabulary**. Nothing changes for others.

## Limits {since=0.17.0}

- 5,000 terms per workspace, over all vocabularies.
- Terms and aliases of 2 to 100 characters.
- 5,000 marks per document.
- The card shows the first 20 blocks of the explanation; the record has the rest.

New and changed terms appear in open documents after a moment, without reloading.
