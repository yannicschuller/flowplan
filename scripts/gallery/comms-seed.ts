// Example days for the monitoring's chat and call statistics
// (#settings/instance/monitoring/chat-calls, lib/comms-stats.ts): a year of
// made-up daily counts written straight into the gallery server's
// database, the way lib/comms-stats.ts stores them – numbers only. Their
// days are real (the server keeps 365), so the scene runs in real time.
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

const DAY = 86_400_000;
const localDay = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function seedCommsStats(dataDir: string, now = Date.now()) {
  const sqlite = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  try {
    // The gallery's server writes to the same file at the same time.
    sqlite.exec("PRAGMA busy_timeout = 15000");
    const insert = sqlite.prepare(
      "INSERT OR REPLACE INTO metrics_comms_day(day,calls,call_seconds,call_people,call_guests,calls_media_server,calls_captions,calls_ice,calls_relay,peak_calls,peak_people,recordings,recording_bytes,transcribed_seconds,chat_messages,active_channels,last_relay_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    );
    for (let i = 364; i >= 0; i--) {
      const at = now - i * DAY;
      const weekday = new Date(at).getDay();
      const work = weekday !== 0 && weekday !== 6;
      // A slow rise over the year, quiet weekends, a steady wave (no
      // randomness: the screenshots stay comparable).
      const growth = 0.55 + 0.45 * ((364 - i) / 364);
      const wave = 1 + 0.25 * Math.sin(i / 3.2);
      const calls = Math.round((work ? 22 : 4) * growth * wave);
      const people = Math.round(calls * (3.1 + 0.6 * Math.sin(i / 5)));
      const reported = Math.round(calls * 0.9);
      const recordings = work ? Math.round(calls / 8) : 0;
      insert.run(
        localDay(at),
        calls,
        calls * (24 + (i % 7) * 3) * 60,
        people,
        Math.round(calls * 0.2),
        Math.round(calls * 0.35),
        Math.round(calls * 0.15),
        reported,
        Math.round(reported * 0.12),
        Math.max(1, Math.round(calls / 4)),
        Math.max(2, Math.round(people / 3.5)),
        recordings,
        recordings * 180_000_000,
        Math.round(calls * 9 * 60 * growth),
        Math.round((work ? 640 : 90) * growth * wave),
        Math.round((work ? 38 : 9) * growth),
        reported ? at - 3_600_000 : null,
      );
    }
  } finally {
    sqlite.close();
  }
}
