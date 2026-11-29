import { classifyReplies } from "@/lib/ai/provider";
import { errorJson, json, preflight, withApi } from "@/lib/http";
import { ClassifyRequestSchema } from "@/lib/types";
import { classifyRules } from "@/lib/classify-rules";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const POST = withApi(async (req: Request) => {
  let body: unknown;
  try {
    body = JSON.parse((await req.text()) || "null");
  } catch {
    return errorJson(400, "E_BAD_FORMAT", "Body must be JSON: { \"text\": \"...\" }");
  }
  const parsed = ClassifyRequestSchema.safeParse(body);
  if (!parsed.success) return errorJson(400, parsed.error.issues.length && body ? "E_BAD_FORMAT" : "E_NO_INPUT", "Body must be JSON: { \"text\": \"...\" } (max 5000 chars).");
  const deterministic = Boolean((body as { deterministic?: unknown }).deterministic === true);
  const rules = classifyRules(parsed.data.text);
  const { verdicts, meta } = await classifyReplies([{ key: "R1", guest_id: "R1", text: parsed.data.text }], { deterministic });
  const v = verdicts.get("R1")!;
  return json({
    ok: true,
    text: parsed.data.text,
    verdict: { intent: v.intent, plus_ones: v.plus_ones, party_size: v.intent === "ATTENDING" ? 1 + v.plus_ones : 0, dietary: v.dietary, dietary_raw: v.dietary_raw, confidence: v.confidence, rationale: v.rationale, classified_by: v.classified_by },
    rules_verdict: { intent: rules.intent, plus_ones: rules.plus_ones, dietary: rules.dietary, confidence: rules.confidence, settled: rules.settled },
    meta: { ai_used: meta.ai_used, provider: meta.provider, model: meta.model, fallback_reason: meta.fallback_reason, tokens: meta.tokens },
  });
});
export const OPTIONS = () => preflight();
