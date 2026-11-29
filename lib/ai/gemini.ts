import { GoogleGenAI, Type } from "@google/genai";

export const DEFAULT_MODEL = "gemini-3.8-flash";
export const MODEL_CHAIN = ["gemini-3.8-flash", "gemini-3.1-flash-lite", "gemini-2.5-flash"];
const TIMEOUT_MS = 20_000;

export interface CallResult {
  text: string;
  model: string;
  tokens: { input: number; output: number };
}

export class AiError extends Error {
  constructor(
    public reason: string,
    message: string,
  ) {
    super(message);
  }
}

export function geminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) && (process.env.AI_PROVIDER ?? "gemini") !== "none";
}

export function configuredModel(): string {
  return (process.env.GEMINI_MODEL ?? "").trim() || DEFAULT_MODEL;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function statusOf(e: unknown): number | null {
  const s = (e as { status?: unknown })?.status;
  if (typeof s === "number") return s;
  const m = String((e as Error)?.message ?? "").match(/\b(4\d\d|5\d\d)\b/);
  return m ? Number(m[1]) : null;
}

function isNotFound(e: unknown): boolean {
  return statusOf(e) === 404 || /NOT_FOUND|not found|is not supported/i.test(String((e as Error)?.message ?? ""));
}

/** One JSON-mode call with timeout, one retry on 429/5xx, and the 404 model fallback chain. */
export async function callGeminiJson(prompt: string, schema: object, opts: { temperature?: number } = {}): Promise<CallResult> {
  if (!geminiConfigured()) throw new AiError("no_api_key", "GEMINI_API_KEY is not set");
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const first = configuredModel();
  const chain = [first, ...MODEL_CHAIN.filter((m) => m !== first)];
  let lastErr: unknown = null;

  for (const model of chain) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
      try {
        const res = await ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            responseMimeType: "application/json",
            responseSchema: schema,
            temperature: opts.temperature ?? 0,
            abortSignal: ctrl.signal,
          },
        });
        clearTimeout(timer);
        const text = res.text ?? "";
        if (!text.trim()) throw new AiError("empty_response", "Model returned an empty response");
        if (model !== first) console.info(`[ai] model ${first} unavailable; answered by ${model}`);
        return {
          text,
          model,
          tokens: { input: res.usageMetadata?.promptTokenCount ?? 0, output: res.usageMetadata?.candidatesTokenCount ?? 0 },
        };
      } catch (e) {
        clearTimeout(timer);
        lastErr = e;
        if (ctrl.signal.aborted) throw new AiError("timeout", `Gemini call timed out after ${TIMEOUT_MS / 1000}s`);
        if (isNotFound(e)) break; // next model in chain
        const st = statusOf(e);
        if ((st === 429 || (st !== null && st >= 500)) && attempt === 0) {
          await sleep(800 + Math.floor(Math.random() * 400));
          continue;
        }
        if (st === 429) throw new AiError("rate_limited", "Gemini quota or rate limit exhausted (429)");
        if (st === 401 || st === 403 || /API_KEY_INVALID|API key not valid|PERMISSION_DENIED/i.test(String((e as Error)?.message ?? ""))) throw new AiError("auth_failed", `Gemini rejected the API key (${st})`);
        throw new AiError(st ? `http_${st}` : "call_failed", String((e as Error)?.message ?? e).slice(0, 200));
      }
    }
  }
  throw new AiError("model_not_found", `No model in the chain answered (${chain.join(" -> ")}): ${String((lastErr as Error)?.message ?? "").slice(0, 120)}`);
}

export const VERDICT_SCHEMA = {
  type: Type.ARRAY,
  items: {
    type: Type.OBJECT,
    properties: {
      guest_id: { type: Type.STRING },
      intent: { type: Type.STRING, enum: ["ATTENDING", "DECLINED", "UNCLEAR", "OPT_OUT"] },
      plus_ones: { type: Type.INTEGER },
      dietary: {
        type: Type.ARRAY,
        items: { type: Type.STRING, enum: ["VEGETARIAN", "VEGAN", "JAIN", "GLUTEN_FREE", "NUT_ALLERGY", "HALAL", "NO_BEEF", "NO_PORK", "OTHER", "NONE"] },
      },
      confidence: { type: Type.NUMBER },
      rationale: { type: Type.STRING },
    },
    required: ["guest_id", "intent", "plus_ones", "dietary", "confidence", "rationale"],
    propertyOrdering: ["guest_id", "intent", "plus_ones", "dietary", "confidence", "rationale"],
  },
};

export const COPY_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    invite: { type: Type.STRING },
    reminder: { type: Type.STRING },
    clarification: { type: Type.STRING },
    waitlist: { type: Type.STRING },
  },
  required: ["invite", "reminder", "clarification", "waitlist"],
  propertyOrdering: ["invite", "reminder", "clarification", "waitlist"],
};
