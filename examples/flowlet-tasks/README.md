# Task list – the example Flowlet

A Flowlet is a block whose code Flowplan hosts itself (see the docs page
"Flowlets"). This one shows the open tasks of a database, ticks them off and
adds new ones – always with the rights of the person reading the page.

## Try it

1. Zip the files of this folder (the manifest at the top of the ZIP):
   `cd examples/flowlet-tasks && zip -r ../flowlet-tasks.zip .`
2. Settings → Block extensions → Flowlets → "Upload ZIP".
3. In a page, type `/Flowlet` and pick "Task list". Approve its permissions.
   It can also be a widget of the start page, a tile of a dashboard, a view of
   a database and an element of a whiteboard (`surfaces` in the manifest).
4. "Data sources" in the block: choose a database and map "Title", "Done"
   (a checkbox) and optionally "Due" (a date).

## What it uses

- `flowplan-plugin.json` with `"manifestVersion": 2`, one data source
  `tasks` and the grants `records.read`, `records.subscribe`,
  `records.update`, `records.create`.
- The SDK at `/ext/sdk/1/flowlet.js` and its stylesheet: `flowlet.ready`,
  `flowlet.records.subscribe`, `flowlet.records.update`,
  `flowlet.records.create`, `flowlet.state.patch` and `flowlet.toast`.
- No network access, no inline scripts or styles: the policy Flowplan sends
  with the files allows only the bundle's own files and the SDK.
