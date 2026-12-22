---
keywords: flowlet cli, flowlet action, flowlet event, workflow, mcp, developer, coding agent
---

# Develop Flowlets

How a [Flowlet](/flowlets) works together with workflows and AI assistants, and the command line tool to build, check and publish it.

{since=0.16.0} The basics – manifest, permissions, SDK – are under [Flowlets: for developers](/flowlets#for-developers-build-a-flowlet).

## Actions {since=0.16.0}

An action creates or changes **one record**. It is data in the manifest, not code: Flowplan runs it itself, without the Flowlet being open anywhere.

```json
"actions": {
  "add": {
    "name": "Add an item",
    "source": "items",
    "op": "create",
    "inputs": { "title": { "name": "Title", "type": "text", "required": true } },
    "values": { "title": { "input": "title" }, "done": { "value": false } }
  }
}
```

| Field | Rule |
| --- | --- |
| `name`, `description` | What people read when they choose the action. |
| `source` | One of the manifest's `dataSources`. |
| `op` | `create` or `update`. Needs `records.create` or `records.update` in `grants`. |
| `inputs` | Up to 20 values the caller passes, each with `name`, `type` and `required`. |
| `values` | What is written, per property of the data source: an input (`{ "input": "title" }`) or a fixed value (`{ "value": false }`). An optional input left out leaves its property as it is. |

A manifest holds at most 10 actions. None can delete.

### In a workflow

The step **Flowlet action** in a [workflow](/workflows) runs an action:

::: steps

1. Choose the Flowlet and one of its actions.
2. Choose the database and, for each property the action writes, a property of that database. Properties of the same name are suggested.
3. Fill in the inputs, with placeholders if you like. Actions that change a record take the triggering one, or the one you name.

:::

It runs with the rights of the person the workflow runs as. The output is the `record`. A dry run only shows what would be written.

### For AI assistants

Through [MCP](/mcp), `list_flowlet_actions` lists a workspace's actions and `run_flowlet_action` runs one, with a write token and the rights of the person it belongs to. The call names the database, the properties, the inputs and, for changes, the record.

## Events {since=0.16.0}

A Flowlet reports an event, a workflow starts. Declare it in the manifest, together with the permission `workflow.trigger`:

```json
"events": {
  "completed": {
    "name": "Item completed",
    "values": { "title": { "name": "Title", "type": "text", "required": true } }
  }
}
```

```js
await flowlet.emit("completed", { title: "Order paper" });
```

The trigger **Flowlet event** of a workflow names the Flowlet and the event, and where it counts: the whole workspace, a space or below a page. An event from the home page has no page, so only the whole workspace fits. The trigger's outputs are `event`, `values`, `page` and `actor`.

- At most 10 events with up to 20 values each; an event's values together at most 10 KB.
- At most 10 events per minute, person and place. More are refused with an error.
- Only people who may edit the page (on the home page: the workspace) report events, never viewers and guests, and never from an [encrypted space](/encrypted-spaces).
- The Flowlet does not learn whether a workflow started.
- The values come from the Flowlet's code. A workflow treats them like data from outside: they may fill texts and properties, but not choose which record is changed or who gets a message, unless the workflow's settings allow it.

**Avoid loops.** Report an event when somebody did something, not from a subscription or on load. A workflow never starts itself through its own changes, but a Flowlet that hears of a change and reports it as an event again starts a new run. Only the limit of 10 per minute holds that up.

## What always applies {since=0.16.0}

Actions and events need an active, switched-on Flowlet whose permissions somebody [approved](/flowlets#insert-approve-and-bind) for exactly this version. After an update that asks for more, they fail until it is approved again. Nothing goes beyond the rights of the person: hidden properties and private records stay out of reach, encrypted spaces and pages behind a PIN are closed.

## The command line tool {since=0.16.0}

`flowlet` needs Node.js 20.15 or later and nothing else. It is part of the repository and not on npm yet:

```sh
git clone https://github.com/yannicschuller/flowplan
alias flowlet="node $PWD/flowplan/sdk/flowlet-cli/bin/flowlet.mjs"
flowlet init my-flowlet
flowlet dev my-flowlet
```

| Command | What it does |
| --- | --- |
| `flowlet init [folder]` | Starts a working Flowlet with records, two actions and an event. `--name` names it. |
| `flowlet dev [folder]` | Shows it on `http://127.0.0.1:4870` with sample records and reloads when a file changes. `--port` takes another port. |
| `flowlet check [folder]` | Checks it with the server's own rules and points out what the frame will block. |
| `flowlet pack [folder]` | Writes the ZIP to [upload](/flowlets#upload-a-flowlet). `--out` names the file. |
| `flowlet publish [folder]` | Uploads it directly. |

`dev` uses the same sandbox, policy and SDK as Flowplan. At the top you switch between light and dark, high contrast, read only and not bound; on the side you run the actions and see every message. It listens on your computer only and answers no other website.

Hidden files, `node_modules`, `package.json`, ZIPs and links never go into the bundle.

### Publish

```sh
flowlet publish my-flowlet --server https://flowplan.example.com --workspace <workspace ID>
```

`publish` needs a personal [API token](/api-and-webhooks) with write access, of somebody who may create Flowlets. It is read from `FLOWPLAN_TOKEN`; without it the tool asks and shows nothing you type. **As an argument it is refused**, because it would stay in your shell's history. It is sent only to the server you name, only over HTTPS (or to your own computer).

The first call creates the Flowlet, which is active right away and waits for its approval. Every later one adds a version that you activate under **Settings → Block extensions**. Which Flowlet the folder belongs to is kept in `.flowlet.json`, without the token. `--flowlet <ID>` names another one, `--new` creates a new one.

### With a coding agent

`sdk/flowlet-cli/SKILL.md` explains all of this to coding agents such as Claude Code: the steps, the rules of the frame and how to treat the token. Copy it into your project's skills, or have the agent read it.
