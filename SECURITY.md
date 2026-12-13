# Security policy

## Reporting a vulnerability

Please **do not** open a public issue for security problems. Report them privately via [GitHub's private vulnerability reporting](https://github.com/yannicschuller/flowplan/security/advisories/new).

Include what is affected, how to reproduce it and the impact you see. You will get an answer within a few days; fixes are released as soon as possible and credited if you wish.

## Supported versions

Security fixes go into the latest release and the `latest` image. Please keep your instance up to date (`docker compose pull && docker compose up -d`).

## Scope

In scope: the Flowplan application and its Docker image. Out of scope: your reverse proxy, OIDC provider, S3 storage and other infrastructure around Flowplan – but tell us if Flowplan's documentation leads to an insecure setup.

## Malware lures in issues and comments

Accounts sometimes post "I had the same problem – press Win+X and paste this" comments that download and run a remote script. The [spam guard](.github/workflows/spam-guard.yml) checks every new or edited issue, issue or pull request comment, review comment and discussion comment by accounts without a connection to the repository (GitHub's `NONE`, `FIRST_TIMER`, `FIRST_TIME_CONTRIBUTOR`; never owners, members, collaborators, contributors or bots) with [`scripts/spam-guard.mjs`](scripts/spam-guard.mjs): download-and-execute commands (`iex`/`irm`, encoded PowerShell, `mshta`, `curl … | sh`, `certutil -urlcache`, `rundll32`/`regsvr32` with remote files, executables from foreign hosts to "run"), also when lightly obfuscated. A hit is deleted – an issue is closed, emptied and locked instead – and the job summary names the account with links to block and report it. Downloads from flowplan.org and `github.com/yannicschuller`, and Flowplan's own installer piped to a shell (the README's `curl -fsSL https://raw.githubusercontent.com/yannicschuller/flowplan/main/deploy/install.sh | sudo bash`), never count. If the guard removed something legitimate, tell us in a new comment without the command.
