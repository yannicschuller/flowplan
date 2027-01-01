---
keywords: sizing, ram, cpu, disk space, number of users, hardware
---

# Sizing

How many people a Flowplan instance carries, what runs out first and what hardware to plan for small, medium and large teams – based on the load tests.

## Active people, not accounts

What matters is not how many accounts an instance has, but how many people work **at the same moment**: opening pages, typing, searching, changing records. An account that is doing nothing costs the server nothing.

The figures below count **active people** the way the load test simulates them: each sends a request every 1.5 seconds on average, or types continuously in a shared document. Real people read, think and switch to other apps – they create far less load. So the figures are a cautious limit: an instance that carries 20 such people copes with noticeably more real people signed in at the same time.

The instance settings show how many are active at once on your instance: **people active now** in the live strip of **Instance at a glance** and the **Active people** per hour chart under **Settings → Instance → Monitoring** (see [Operations](/en/monitoring#settings-instance-monitoring)). Take the peaks, not the average.

## What one instance carries

Measured up to the first load step where things slow down: 95 % of reading requests above 500 ms, of writing requests above 1 s, or more than 1 % errors. "Carries" is the step before.

| Setup | Carries about | Note |
| --- | ---: | --- |
| Single container with SQLite | 20 active people | One process, no other services |
| PostgreSQL, 1 instance with one dedicated core | 30 active people | Beyond that, read times rise steeply |
| PostgreSQL, 2 instances with one core each (cluster) | 40–50 active people | Still error-free at 60, but slow |

The **rule of thumb** for planning: **25–30 active people per instance with one dedicated CPU core.** For more people, add instances in [cluster mode](/en/cluster) – this grows roughly linearly as long as PostgreSQL has headroom. An instance does its main work essentially on one core (Node.js); more cores per instance mostly help side work such as text recognition, and exports and imports, which run in [worker threads](/en/configuration#operations) of their own (`FLOWPLAN_WORKERS`) and no longer hold up other requests; more instances help with more people.

Measured on 4 vCPU (Intel Xeon, 2.1 GHz) with 16 GB RAM, PostgreSQL 16 and Redis 7 on the same machine. On a server running nothing else, and with faster cores, the figures are higher.

## What runs out first

- **The instance's CPU** – on reads: loading the sidebar with its permission checks page by page, opening large databases (all records) and search. These requests slow down first.
- **Writes and live editing stay fast for long.** At 60 active people on two instances, document changes (95 %) went through in 182 ms, and one person's change reached co-editors on the other instance through Redis in 195 ms.
- **PostgreSQL** was not the bottleneck in the test: writing requests stayed below 500 ms everywhere.

How you notice it in production: under **Settings → Instance → Monitoring** the response time (p95) rises, one core of the instance runs at full load all the time, and the **System** section shows connections "waiting".

## Large databases {since=0.14.1}

From 10,000 records (those a person may see), tables and lists no longer load a database's records with the page: they load 200 at a time as you scroll, filtered, sorted and searched on the server. The count, column calculations, **Select all** and the CSV export still cover every record of the view. Boards, calendars, timelines, galleries, charts, feeds and grouped views load all records once and then only what changed; databases with a relation to themselves always load all records.

The records show first, the column calculations below the table follow shortly after: computed over every record they take longer, and the table no longer waits for them. {since=0.16.0}

When someone changes records, other open tabs fetch only the changed, added and removed records instead of the whole database – also below 10,000 records. `FLOWPLAN_ROWS_PAGE_THRESHOLD` changes the limit of 10,000.

Tables with 1,000 records or more draw only the rows in the visible part and just above and below it; the scrollbar still spans every record, and the end is reached at once with <kbd>End</kbd> or the scrollbar. When the table loads its records from the server, the missing ones follow as you scroll there. Printing the page includes up to 1,000 rows, with a line below that says how many are missing. {since=0.16.0}

A timeline with 1,000 records or more draws only its visible rows as well, which makes opening it several times faster. The scrollbar spans every record, arrows still lead to records far outside the visible part, and printing includes all rows. {since=0.18.0}

Measured with 70,000 records of 12 properties (SQLite): opening a table sends about 14 KB (compressed) instead of about 4 MB, each further 200 records take about 30 ms on the server, and a change reaches the other tabs as about 1.5 KB instead of the whole database.

{since=0.15.0} The search in a large database reads an index of its cells instead of every record: with 65,000 records it finds an order number on the server in under 100 ms instead of 2–3 seconds (SQLite and PostgreSQL). The index is built at the first search or ahead of it in the background and then follows every change; see [Search in a database](/search-and-notifications#search-in-a-database).

### Repeating large imports {since=0.15.0}

When you repeat a large import – an order overview of 60,000 rows you are still trying out, say – take the ways in this order:

- **Update by a key column**: in the [CSV or Excel import](/import-export-versions#import) into a database with records, choose **Update existing ones (by a key column)**. The database does not grow; only changed values are written, new rows are added.
- **Deleting the records and importing again**: deleted records sit in the [trash](/pages-and-spaces#trash) and keep taking space until it is emptied or their period (30 days by default) runs out. The [version history](/import-export-versions#version-history) also keeps the state before the import for as long as versions are kept.
- **Deleting a whole test database** is the cleanest reset: it goes to the trash with all its records and versions, and **Delete permanently** frees the space at once. So try things out in a database of their own instead of filling the real one several times.

How updating works: the **Key column** is a column that goes into a text, number, date, select, URL, e-mail or phone property. The text is compared without formatting and without spaces at the ends; letter case counts. When a key matches exactly one record, the row changes only that record's mapped properties; its content and other properties stay. An empty cell keeps the value unless **Clear empty cells** is on. Rows without a match become new records as long as **Add new ones** is on. Nothing is guessed: when a key appears more than once in the file or several records have it, those rows are skipped, as are rows without a key and records that are read-only for you; records you may not see do not count as matches. Before, the dialog shows how many records are updated, added and skipped, with the duplicate keys; afterwards a notice says the same. Large files go in steps of 5,000. Ticket numbers and a content column go only into new records. Changed records show “imported” in their activity, rules and workflows run as for a change by hand.

## Recommendations

Guide values for people active at the same time at peak. Plan memory generously for imports, exports and text recognition of scanned PDFs.

| | Small | Medium | Large |
| --- | --- | --- | --- |
| Active at the same time | up to about 20 | about 20–60 | more than 60 |
| Setup | one container with SQLite | [PostgreSQL](/en/postgresql), one container – from about 30 active people, or for updates without downtime, a [cluster](/en/cluster) of 2–3 instances | cluster with one instance per 25 active people, plus a spare |
| Flowplan | 2 vCPU, 2–4 GB RAM | 1–2 vCPU, 2 GB RAM per instance | 1–2 vCPU, 2 GB RAM per instance |
| Database | SQLite on a local SSD (no NFS) | PostgreSQL with 2 vCPU, 4 GB RAM, SSD | PostgreSQL with 4+ vCPU, 8+ GB RAM, SSD, own server or managed service |
| Other services | optional S3 | in a cluster: Redis (small, no persistence), S3 | Redis, S3 |

**Database connections:** set `FLOWPLAN_PG_POOL` to 10–20 per instance, and PostgreSQL's `max_connections` to at least `instances × (FLOWPLAN_PG_POOL + 2)` plus a reserve. Example: 4 instances with pool 20 need 88 connections; with a reserve, `max_connections=150` fits.

**Plan a spare:** in a cluster, run at least one instance more than the load needs – during an update or when a node fails, the others carry on.

**Calls:** without a media server, sound and picture go straight from browser to browser; the instance only connects them. A [media server](/media-server) for large calls needs CPU of its own and above all bandwidth – see [Planning the size](/media-server#planning-the-size). {since=0.14.0}

## Several processes on one host {since=0.11.1}

One process uses essentially one core for requests. With `FLOWPLAN_PROCESSES=auto` (or a number), the container runs several processes behind the same port; the background jobs run once, in process 1. Measured on 4 vCPU with 200 busy load-test users, the slowest 5 % of reads went from 1.6 s to 0.5 s and throughput from 174 to 245 requests per second; with up to about 100 users, one process is just as fast.

- **When:** a host with spare cores and more than about 100 people working at the same moment. Below that, keep the default `1`.
- **Memory:** about 300–450 MB more per process.
- **SQLite and Litestream** stay safe: the processes share the database file; backups work as before.
- **In a cluster**, each process counts as an instance of its own, with its own PostgreSQL pool and Redis connection.
- **Moving an instance** to another server: switch back to one process for it.
- **Monitoring** shows a table with each process's memory, CPU and restarts. A crashed process is restarted after 1 s, waiting up to 30 s if it keeps failing.
- **Memory per process:** **Settings → Instance → Monitoring → Server** shows every process with its RSS, the JavaScript heap used and reserved, the native memory outside the heap (Node.js and libraries, thread stacks, memory freed but not yet given back – roughly), uptime and live connections. The container counts once for all processes, with its file cache apart. The processes' RSS added up is a little higher than their share of the container, because shared memory counts with each of them. {since=0.12.3}
- **Freed native memory:** the Docker image sets `MALLOC_ARENA_MAX=2`, so memory that large imports and uploads freed goes back to the system instead of staying fragmented in the process. You can override it in the environment; leave it unless you know why. {since=0.12.3}
- **What grew native memory:** **Settings → Instance → Monitoring → Server** lists the background tasks of the last 24 hours after which a process's native memory grew most – kind of task, process, time, growth and how much was still held a minute later. Text recognition and reading PDFs for the search run in a short-lived process of their own that gives its memory back when it ends. {since=0.14.2}

## Measure it yourself

The load tests are in the source code under [`scripts/loadtest`](https://github.com/yannicschuller/flowplan/blob/main/scripts/loadtest/README.md): for a single container and for cluster mode (`scripts/load-test-cluster.mjs`, 1, 2 … instances against PostgreSQL and Redis). A measurement on the hardware Flowplan will run on tells you the most.

> [!WARNING]
> Never measure against an instance people use: the test creates hundreds of accounts, pages and thousands of records and slows the instance down for everyone. Use a fresh, separate instance and delete it afterwards.
