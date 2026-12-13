import assert from "node:assert/strict";
import { test } from "node:test";
import { cableTypeFor, cleanCable, cleanDevice, cleanPort, cleanRack, cleanRackFields, parseRacksJson, portRows, racksJson, RACK_JSON_FORMAT, type RackPort } from "../modules/whiteboards/whiteboard-rack";
import { netboxToRacks } from "../modules/whiteboards/whiteboard-rack-netbox";
import { fetchNetbox, netboxImport } from "../modules/whiteboards/whiteboard-rack-server";
import { deviceSvg, rackContext } from "../modules/whiteboards/whiteboard-rack-svg";

const en = (_de: string, english: string) => english;

test("rack fields reject coercion, retain legacy array defaults and cap ports before deduplication", () => {
  assert.deepEqual(cleanRack([]), { u: 42, width: 19 });
  assert.deepEqual(cleanDevice([]), { kind: "other", height: 1, ports: [] });
  assert.deepEqual(cleanCable([]), { type: "other", length: 0 });
  assert.equal(cleanPort([]), null);
  assert.equal(cleanDevice(false), null);
  assert.deepEqual(cleanRack({ width: "10", u: 1.5, location: ["x"], maxWeightKg: Infinity }), { u: 2, width: 19 });
  assert.deepEqual(cleanCable({ type: "cat6", color: ["#abc"], length: "7" }), { type: "cat6" });
  const ports = Array.from({ length: 200 }, () => ({ id: "__proto__", type: "c13", ip: "::1", name: "  A  " }));
  assert.deepEqual(cleanDevice({ ports: [...ports, { id: "late", type: "rj45" }] })?.ports,
    [{ id: "__proto__", name: "  A  ", type: "c13", face: "front" }]);
});

test("missing port types from malformed connector ends do not mask fibre cable selection", () => {
  const end: Partial<RackPort> = {};
  for (const type of [null, "", false, 0]) {
    Object.assign(end, { type });
    assert.equal(cableTypeFor("sfp", end.type), "dac");
  }
});

test("rack imports remap numeric and string references by kind and keep syntactically valid missing ports", () => {
  const json = {
    format: RACK_JSON_FORMAT,
    racks: [{ id: 0 }],
    devices: [{ id: 0, rack: "0", ports: [{ id: "p", type: "rj45" }] }, { id: "x", rack: 0 }],
    cables: [
      { id: 0, a: { device: "0", port: "p" }, b: { device: "x", port: "missing" } },
      { id: 1, a: { device: 0 }, b: { device: "absent" } },
    ],
  };
  const drafts = parseRacksJson(json);
  assert.deepEqual(parseRacksJson(JSON.stringify(json)), drafts);
  assert.deepEqual(drafts.map((d) => [d.id, d.rackId]), [["r1", undefined], ["d2", "r1"], ["d3", "r1"], ["c4", undefined]]);
  const items = drafts.map((d, z) => ({ ...d, z }));
  assert.deepEqual(racksJson(items).cables, [{ id: "c4", a: { device: "d2", port: "p" }, b: { device: "d3", port: "missing" }, type: "other" }]);
  assert.equal(portRows(items, en)[0].cableId, "c4");
  const from = { id: "d2", x: 1, y: 2, port: "bad port" };
  assert.deepEqual(cleanRackFields({ from }).from, { id: "d2", x: 1, y: 2 });
  assert.equal(from.port, "bad port");
  for (const field of ["racks", "devices", "cables"]) {
    assert.throws(() => parseRacksJson({ ...json, [field]: [null] }), TypeError);
  }
});

test("device SVG rejects non-numeric dimensions and escapes device names", () => {
  const [draft] = parseRacksJson({ format: RACK_JSON_FORMAT, devices: [{ name: "<test>" }] });
  const device = { ...draft, z: 0 };
  Object.assign(device, { w: '5" onload="x', h: Infinity });
  const svg = deviceSvg(device, new Map(), rackContext([device]), en);
  assert.match(svg, /class="wb-device-body" x="0" y="0" width="0" height="0"/);
  assert.match(svg, /&lt;test&gt;/);
  assert.doesNotMatch(svg, /onload|Infinity/);
});

test("NetBox preserves interface numbering across skipped ports and overlapping source ids", async () => {
  const input = { url: "https://nb.example", token: "test-only" };
  const pages = new Map([
    ["racks", '[{"id":1}]'],
    ["devices", '[{"id":2,"position":"2","rack":{"id":1},"device_type":{"id":"4","model":"Inline"}}]'],
    ["interfaces", '[{"id":1,"device":{"id":2},"type":"virtual"},{"id":2,"device":{"id":2}},{"id":3,"device":{"id":"2"}}]'],
    ["power-ports", '[{"id":2,"device":{"id":2}}]'],
    ["cables", '[{"id":1,"a_terminations":[{"object_type":"dcim.interface","object_id":2}],"b_terminations":[{"object_type":"dcim.powerport","object_id":2}]}]'],
  ]);
  const data = await fetchNetbox(input, async (url) => {
    const endpoint = new URL(url).pathname.split("/").at(-2) || "";
    assert.notEqual(endpoint, "device-types");
    return { status: 200, body: `{"next":123,"results":${pages.get(endpoint) || "[]"}}` };
  });
  const result = netboxToRacks(data);
  assert.equal(result.devices[0].model, "Inline");
  assert.equal(result.devices[0].rack, undefined);
  assert.deepEqual(result.devices[0].ports.map((port) => port.id), ["p2", "p3"]);
  assert.deepEqual(result.cables[0].a, { device: "nb-dev-2", port: "p2" });
  assert.deepEqual(result.cables[0].b, { device: "nb-dev-2", port: "p3" });
});

test("demo restriction precedes page and NetBox input validation", async () => {
  const demo = { id: "demo", name: "test", email: "demo@example.org", created_at: "", disabled: 0, groups: [], isAdmin: false, demo: true };
  await assert.rejects(netboxImport(demo, "invalid", { url: "", token: "" }), { status: 403 });
});
