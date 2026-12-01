import { json, preflight, withApi } from "@/lib/http";
import { liveStatus } from "@/lib/live/engine";
import { getStore, storeUsable } from "@/lib/live/store";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const s = await liveStatus();
  const runs = storeUsable().ok ? (await getStore().listRuns({ limit: 10 })).map((r) => ({ run_id: r.id, event_id: r.event.event_id, event_name: r.event.event_name, status: r.status, started_at: r.started_at, guests: r.guests.length })) : [];
  return json({ ok: true, ...s, recent_runs: runs });
});
export const OPTIONS = () => preflight();
