import { aiConfigured, providerName } from "@/lib/ai/provider";
import { configuredModel } from "@/lib/ai/gemini";
import { json, preflight, withApi } from "@/lib/http";
import { VERSION } from "@/lib/types";
import { liveStatus } from "@/lib/live/engine";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const GET = withApi(
  async () => {
    const live = await liveStatus().catch((e) => ({ enabled: false, error: String((e as Error).message) }));
    return json({ ok: true, version: VERSION, ai_configured: aiConfigured(), provider: providerName(), model: configuredModel(), live, time: new Date().toISOString() });
  },
  { rateLimit: false },
);
export const OPTIONS = () => preflight();
