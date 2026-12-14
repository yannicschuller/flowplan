<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Documentation (`docs/`)

The documentation of docs.flowplan.org lives in this repository: pages in `docs/content/docs` (German) and `docs/content/docs/en` (English, same file names; single pages in `fr/`, `zh/`), data in `docs/content/*.json` (`reference.json`, `anchor-map.json`, `screenshots.json`) and images in `docs/public/screenshots`. Change them in the same commit as the code they describe, German and English, with the version marker of the next server release (`{since=X.Y.Z}`; syntax and building blocks in the flowplan-docs README). Then `npm run regen:docs` (the in-app help `lib/ai/help-docs.json` and `docs/content/reference.json`) and commit the result with it; `tests/docs-content.test.ts` checks links, anchors, markers, screenshots and the reference data. The website itself (rendering, search, navigation in `lib/docs.ts`) is [flowplan-docs](https://github.com/yannicschuller/flowplan-docs): it fetches `docs/` at build time, and a push to `main` that touches `docs/` deploys it (`.github/workflows/docs-deploy.yml`). `docs/architecture`, `docs/specs` and the other Markdown files directly in `docs/` are internal design notes, not part of the site.
