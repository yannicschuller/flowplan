// The records of a data source, for the official Flowlets that have one
// (after kit.js).
(function () {
  "use strict";
  const MAX_PAGES = 10;
  // The records of a data source, up to 1,000, kept current. `error`: why
  // there are none; `more`: records beyond the 1,000; `colors`: what the
  // values of its selects look like in the database (Flowplan 0.18).
  kit.follow = (source, sort) => {
    const list = { source, loading: true, error: null, rows: [], more: 0, colors: {} };
    // Changes on their way (id → values): older answers do not undo them.
    const open = (list.open = new Map());
    let run = 0;
    const show = (records) => records.map((r) => ({ id: r.id, values: { ...r.values, ...open.get(r.id) } }));
    async function take(first) {
      const mine = ++run;
      let records = first.records;
      let cursor = first.cursor;
      const colors = {};
      const learn = (answer) => {
        for (const [key, names] of Object.entries(answer.colors || {})) colors[key] = { ...colors[key], ...names };
      };
      learn(first);
      for (let page = 1; cursor && page < MAX_PAGES; page++) {
        const next = await flowlet.records.query(source, { sort, limit: 100, cursor });
        records = records.concat(next.records);
        learn(next);
        cursor = next.cursor;
      }
      if (mine !== run) return;
      Object.assign(list, { loading: false, error: null, rows: show(records), more: Math.max(0, first.total - records.length), colors });
      kit.draw();
    }
    const failed = (error) => {
      Object.assign(list, { loading: false, error: kit.errorText(error) });
      kit.draw();
    };
    list.start = async () => {
      Object.assign(list, { loading: true, error: null });
      kit.draw();
      try {
        // Asked once by itself: a subscription that fails says nothing.
        await take(await flowlet.records.query(source, { sort, limit: 100 }));
        flowlet.records.subscribe(source, { sort, limit: 100 }, (result) => take(result).catch(() => {}));
      } catch (error) {
        failed(error);
      }
    };
    // The CSS colour a value has in the database, null when not known.
    list.colour = (key, value) => (Object.hasOwn(list.colors[key] || {}, value) ? `var(--fp-color-${list.colors[key][value]})` : null);
    return list;
  };
})();
