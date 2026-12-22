---
keywords: flowlet, editor, draft, version, publish, rollback, pin, preview, ai
---

# Flowlet editor

You can write a [Flowlet](/flowlets) right in Flowplan: files and code on the left, a live preview on the right. What you type is your own draft. Everyone else keeps the active version until you publish yours.

The editor is for the workspace's owners and members of a group with the permission **Create Flowlets**. Groups can change the Flowlets they created themselves, owners all of them.

## Write a Flowlet {since=0.16.0}

::: steps

1. Under **Settings → Block extensions → Flowlets** choose **New Flowlet** and give it a name. It starts as a small list that reads one database.
2. Change the code. A moment after you stop typing, the draft is saved and the preview runs it. ⌘/Ctrl + S does it at once.
3. Under **Manifest** you set the name, the description and the permissions. Everything else, such as data sources and blocks, is in the JSON below ([manifest](/flowlets#the-manifest)).
4. **Publish …** makes it a version.

:::

An existing Flowlet opens with **Edit** in its card, or with **Edit** below one of its blocks in a page. Files are added with **New file** or **Upload**, for pictures and fonts too. They are checked like an uploaded ZIP; if something does not fit, the editor says what and keeps your text.

Tab indents in the code. To leave the field with the keyboard, press Escape and then Tab.

## Drafts {since=0.16.0}

- Each person has one draft per Flowlet. Nobody else sees it, owners and administrators included.
- A Flowlet that was never published exists only for you, with at most five of them at a time per workspace. **Discard** removes it for good.
- If the draft was changed in another tab, the editor does not overwrite it: **Reload** fetches the newer one.
- Drafts do not count to the 50 versions of a Flowlet.

## The preview {since=0.16.0}

The preview runs your draft in the same isolated frame as a block, with **sample records** made from the manifest. With **Data sources** you bind a real database: its records are then read with your rights, but never changed. Requests to the network are always blocked in the preview, even if the manifest asks for them. [Events](/flowlet-development#events) start no workflow there.

## Publish, activate and go back {since=0.16.0}

**Publish …** shows what you are about to release: the permissions, new ones in bold, and the files that changed since the active version. Give it a version number and, if you like, a note about what is new.

With **Activate at once** all blocks load the new version. If it asks for more permissions than the last one, they wait for a [new approval](/flowlets#insert-approve-and-bind).

In the settings each version shows its note, date, author and whether the AI wrote on it. To go back, choose **Activate** on an older version. **Open** starts a new draft from it.

## Keep a block on one version {since=0.16.0}

A block follows the active version. To keep one as it is, choose **Version** below the block and pick a version. You can choose versions whose permissions were approved before, or that ask for none. If the version is deleted later, the block runs the active one and says so. So a version that should stop running everywhere has to be deleted, not just replaced. Widgets on the home page always follow the active version.

## Write with AI {since=0.16.0}

If the administrators allow [AI](/ai) and its feature **AI for Flowlets**, the editor has the area **Change with AI**. Describe what the Flowlet should do and choose **Change**. If it should fit one of your databases, pick it.

- The AI sees your description, the code of the draft and of the database only the names and types of the properties you may see. It never sees records or the options of a selection.
- The result is checked like an upload and becomes your draft. The AI cannot publish or approve anything, and **Undo the change** brings the earlier files back.
- Requests to the network are taken out of the AI's draft. If you want one, add it to the manifest yourself.
- Up to 60,000 characters of code fit into one request. It counts to your [AI quota](/ai-quotas).

Read the code before you publish it: it will run with the rights of everyone who opens the block.
