// What the administration measures while the snapshot runs – requests per
// hour, the database's bytes, the server's CPU and memory – differs from run
// to run and from state to state: the settings' sparklines, the storage
// figures and the server's charts. Pinned to numbers that depend only on
// where they stand in the answer: the summary's series (`charts`, the push
// deliveries per hour) and its storage; /api/admin's database and upload
// bytes; every `bytes` of /api/admin/storage; the server's series and
// measurements (`server`, `system`) of /api/admin/monitoring, its endpoints
// by name. Times and limits stay as they are.
import { z } from "zod";
const KEEP = /^(at|since|startedAt|seenAt|lastAt|checkedAt|bucketMs|limit|total|version|index)$/;
const FRACTION = /^(cpu|memory|disk|cores|loop|share)$/;
function fixed(path) {
  let h = 2166136261;
  for (let i = 0; i < path.length; i++) h = Math.imul(h ^ path.charCodeAt(i), 16777619) >>> 0;
  return h;
}
const pinned = (path, key, value) => {
  const h = fixed(path);
  if (FRACTION.test(key)) return 0.1 + (h % 600) / 1000;
  if (/bytes$|^rss|rss$|^heap|^external$|^arrayBuffers$|^free$|^database$|^uploads$|Cache$|^rest$|Mb$/i.test(key)) return key.endsWith("Mb") ? 100 + (h % 400) : (1 + (h % 64)) * 1048576;
  return value === null ? null : h % 7;
};
const jsonObject = z.object({});
const routeList = z.array(z.object({ route: z.string() }));
function pinTree(value, path, key) {
  // Lists by a measured order (the endpoints taking the most time): by name.
  if (routeList.safeParse(value).success)
    return [...value].sort((x, y) => (x.route < y.route ? -1 : x.route > y.route ? 1 : 0)).map((v) => pinTree(v, `${path}.${v.route}`, key));
  if (Array.isArray(value)) return value.map((v, i) => pinTree(v, `${path}.${i}`, key));
  if (jsonObject.safeParse(value).success) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, KEEP.test(k) ? v : pinTree(v, `${path}.${k}`, k)]));
  return z.number().safeParse(value).success || (value === null && FRACTION.test(key)) ? pinned(path, key, value) : value;
}
const series = (values, path) => (Array.isArray(values) ? values.map((_, i) => fixed(`${path}.${i}`) % 40) : values);
export function pinLiveAdmin(pathname, json) {
  if (!Array.isArray(json) && !jsonObject.safeParse(json).success) return json;
  if (pathname === "/api/admin/summary") {
    const charts = Object.fromEntries(Object.entries(json.charts ?? {}).map(([k, v]) => [k, series(v, `charts.${k}`)]));
    const storage = json.storage && { ...json.storage, databaseBytes: 6 * 1048576, uploadBytes: 2 * 1048576, bytes: 8 * 1048576 };
    const push = json.push && { ...json.push, hourly: series(json.push.hourly, "push.hourly") };
    return { ...json, charts, ...(!!storage && { storage }), ...(!!push && { push }) };
  }
  if (pathname === "/api/admin") {
    const metrics = json.metrics && { ...json.metrics, databaseBytes: 6 * 1048576, uploadBytes: 2 * 1048576 };
    const userUsage = Array.isArray(json.userUsage) ? json.userUsage.map((u, i) => ({ ...u, bytes: (1 + i) * 1048576 })) : json.userUsage;
    return { ...json, ...(!!metrics && { metrics }), userUsage };
  }
  if (pathname === "/api/admin/storage") return pinTree(json, "storage", "");
  if (pathname === "/api/admin/monitoring")
    return { ...json, ...(!!json.server && { server: pinTree(json.server, "server", "server") }), ...(!!json.system && { system: pinTree(json.system, "system", "system") }) };
  return json;
}
