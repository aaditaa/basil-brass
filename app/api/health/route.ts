import { aiConfigured, providerName } from "@/lib/ai/provider";
import { configuredModel } from "@/lib/ai/gemini";
import { json, preflight, withApi } from "@/lib/http";
import { VERSION } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const GET = withApi(
  () => json({ ok: true, version: VERSION, ai_configured: aiConfigured(), provider: providerName(), model: configuredModel(), time: new Date().toISOString() }),
  { rateLimit: false },
);
export const OPTIONS = () => preflight();
