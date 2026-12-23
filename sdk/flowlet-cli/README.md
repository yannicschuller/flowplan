# flowlet

Command line tool for Flowlets, Flowplan's block extensions. No dependencies; Node.js 20.15 or later. It is not on npm yet: run it from a checkout of the Flowplan repository.

```sh
node sdk/flowlet-cli/bin/flowlet.mjs init my-flowlet
node sdk/flowlet-cli/bin/flowlet.mjs dev my-flowlet
```

| Command | What it does |
| --- | --- |
| `init [folder] [--name]` | A small working Flowlet in an empty folder. |
| `dev [folder] [--port]` | Runs it in a sandboxed frame with Flowplan's policy and sample records. |
| `check [folder]` | The server's rules, and hints about what the policy blocks. |
| `pack [folder] [--out]` | The ZIP for **Settings → Block extensions → Flowlets**. |
| `publish [folder] --server --workspace` | Uploads it as a new Flowlet or, later, as a new version. |

`publish` needs a personal API token with write access (Settings → API & Webhooks) in `FLOWPLAN_TOKEN`; without it, it asks and does not show what you type. A token as an argument is refused. It goes only to the server you name with `--server` or `FLOWPLAN_URL`, only over HTTPS (or to this computer). `.flowlet.json` remembers the workspace and the Flowlet per server, never the token.

`dev` listens on 127.0.0.1 only and refuses other origins.

Guide: https://docs.flowplan.org/en/flowlet-development. For coding agents: [SKILL.md](SKILL.md).

## Where the rules come from

`dist/` is bundled from the server's own code (`modules/flowlets/flowlet-rules.ts`, `modules/shared/flowlet-manifest.ts`, `modules/flowlets/flowlet-protocol.ts`, `modules/flowlets/flowlet-sdk.ts`) by `scripts/flowlet-cli.mjs`; `npm run regen` writes it and `tests/flowlet-cli.test.ts` checks that it is current. Do not edit it.
