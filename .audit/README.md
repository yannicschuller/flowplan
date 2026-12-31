Working lists of the interface audit of 2026-12-31, for the sessions that fix them.
Not for `main`: this branch is never merged.

`<topic>.json` holds every finding of a topic, `<topic>.<share>.json` a part of it for one agent.
Each finding: where, now, impact, fix, tryIt, and `verifier` with the verdict of a second reader,
whose `corrected` text wins over the first description. `fix-web-topic.js` is the workflow that
fixes one topic: args {topic, title, branch, worktree, lists, guide, shares: [[key, what], ...], first?}.
