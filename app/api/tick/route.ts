import { errorJson, json, preflight, withApi } from "@/lib/http";
import { tickAll } from "@/lib/live/engine";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

/** Advances every live run: poll Gmail, revert, remind, close. Safe to call often (idempotent, locked). */
const tick = withApi(async (req: Request) => {
  const secret = process.env.CRON_SECRET?.trim();
  if (secret) {
    const u = new URL(req.url);
    const got = u.searchParams.get("key") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    if (got !== secret) return errorJson(401, "E_TICK_KEY", "Tick needs ?key=CRON_SECRET or Authorization: Bearer CRON_SECRET.");
  }
  const started = Date.now();
  const r = await tickAll();
  return json({ ok: true, ...r, duration_ms: Date.now() - started, time: new Date().toISOString() });
}, { rateLimit: false });
export const GET = tick;
export const POST = tick;
export const OPTIONS = () => preflight();
