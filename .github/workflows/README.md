# Shared workflows

Reusable workflows (`on: workflow_call`) that every Flowplan repository calls from here – there is no separate `.github` repository. This repository is public, so public and private repositories can call them with `uses: yannicschuller/flowplan/.github/workflows/<file>@main`. Their scripts are checked out from this repository at the input `ref` (default `main`), so a calling repository needs no copy of them. This repository calls them itself (`spam-guard.yml`, `infra-retry.yml`).

`@main` follows every change here; pin a commit SHA instead (`@<sha>`, with `ref: <sha>`) where a repository must not change by itself.

## `reusable-spam-guard.yml` – malware lures

Deletes comments and closes, blanks and locks issues by first-time or unaffiliated accounts that tell people to paste a download-and-execute command (`iex (irm …)` and the like). The decision is `scripts/spam-guard.mjs`; it never runs code from the calling repository or a pull request.

| Input | Default | |
| --- | --- | --- |
| `maintainer` | `yannicschuller` | Login whose own edits are never checked |
| `ref` | `main` | Ref of this repository whose script decides |

```yaml
# .github/workflows/spam-guard.yml
name: Spam guard
on:
  issue_comment:
    types: [created, edited]
  issues:
    types: [opened, edited]
  discussion_comment:
    types: [created, edited]
  pull_request_review_comment:
    types: [created]
permissions:
  contents: read
jobs:
  guard:
    permissions:
      contents: read
      issues: write
      pull-requests: write
      discussions: write
    uses: yannicschuller/flowplan/.github/workflows/reusable-spam-guard.yml@main
```

## `reusable-infra-retry.yml` – retry after GitHub's infrastructure failed

Looks at a completed run and re-runs its failed jobs once (`POST …/runs/{id}/rerun-failed-jobs`) when GitHub's infrastructure, not the code, failed them: annotations "The job was not acquired by Runner", "lost communication with the server", "The runner has received a shutdown signal"; a job that failed before any of its own steps ran; a job cancelled while no newer run of the same branch replaced it (siblings cancelled by a real failure do not count). Only attempt 1 of a run is ever retried. The decision is `scripts/infra-retry.mjs`, written to the job summary.

| Input | Default | |
| --- | --- | --- |
| `run-id` | (required) | `github.event.workflow_run.id` |
| `ref` | `main` | Ref of this repository whose script decides |

```yaml
# .github/workflows/infra-retry.yml
name: Infrastructure retry
on:
  workflow_run:
    # The names of the workflows to watch. Not a release workflow whose
    # jobs must not run twice.
    workflows: [CI]
    types: [completed]
permissions:
  contents: read
jobs:
  retry:
    if: contains(fromJSON('["failure","cancelled"]'), github.event.workflow_run.conclusion) && github.event.workflow_run.run_attempt == 1
    permissions:
      actions: write
      checks: read
      contents: read
    uses: yannicschuller/flowplan/.github/workflows/reusable-infra-retry.yml@main
    with:
      run-id: ${{ github.event.workflow_run.id }}
```

`workflow_run` only fires for workflows of the default branch, and the calling file must be on the default branch too.

## This repository's workflows

| Workflow | When | What |
| --- | --- | --- |
| `ci.yml` (CI) | pull requests, pushes to main | Typecheck, tests on SQLite and PostgreSQL, build, budgets; required check **`test`** |
| `browser.yml` (Browser specs) | pull requests, pushes to main, nightly, by hand | Browser specs on 12 shards of one build, on a pull request's merge ref (also when it is behind main); required check **`browser`** (skipped and passed for pull requests changing only unit tests, Markdown or `.claude/`; cancelled, not failed, when a newer push replaced the run); nightly flake report; the PR screenshots' rendering, axe-core over those scenes (a finding not in `scripts/gallery/axe-known.json` fails `browser`) and the pending status `screenshots-posted` |
| `browser-spec.yml` (Browser spec) | by hand | Chosen specs (paths or globs below `tests/browser`) on a ref, desktop, phone or both, with the same build; summary and Playwright report as artifact |
| `other-browsers.yml` (Safari and Firefox) | nightly, by hand | The core flows (`tests/browser/other-browsers.txt`) in WebKit and Firefox; not required |
| `visual.yml` (Visual regression) | pull requests, pushes to main, by hand | Screenshots against the baselines; required check **`visual`** (skipped and cancelled like `browser`); "update" makes new baselines |
| `regen.yml` (Generated files) | pull requests from this repository; main every 30 minutes and by hand | `npm run regen`; commits stale generated files to the branch, or opens an auto-merge pull request from main (batched: one per half hour at most) |
| `pr-screenshots.yml` | after Browser specs on a pull request | Posts the rendered scenes as one comment (images on the branch `pr-screenshots`) and sets the commit status **`screenshots-posted`** (success once posted or when no interface file changed) |
| `beta.yml` (Beta image) | 08:00, 13:00, 21:00 Berlin time | Builds `:beta` with docker.yml when main changed since the last beta and its required checks are green |
| `docker.yml` (Docker image) | releases, by hand | The image (`:beta` without a version) |
| `release.yml` (Release) | by hand | Version, release notes from `release-notes/unreleased/`, tag, GitHub release, image |
| `docs-deploy.yml` (Docs deploy) | pushes to main that touch `docs/`, by hand | Asks flowplan-docs to build and deploy docs.flowplan.org from this commit |
| `infra-retry.yml`, `spam-guard.yml` | completed runs; issues and comments | Callers of the shared workflows above |
| `gallery.yml`, `site-media.yml`, `helm.yml` | nightly / weekly / chart changes | UI gallery site, docs and website screenshots, Helm chart checks |
| `interface-check.yml` | only by hand (Actions → Interface check) | The gallery's sets on request: states and ways as pictures, axe-core over every scene against `scripts/gallery/axe-known.json`. Not a required check. |
