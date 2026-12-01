import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

export const DEFAULT_MODEL = "gemini-3.8-flash";
export const MODEL_CHAIN = ["gemini-3.8-flash", "gemini-3.1-flash-lite", "gemini-2.5-flash"];
/** per-model attempt; a slow model hands over to the next one in the chain */
const TIMEOUT_MS = 12_000;
/** whole call, all models included - stays well inside the 60 s function limit */
const TOTAL_BUDGET_MS = 40_000;

/** per warm instance: the first thinking setting each model accepted */
const acceptedLevel = new Map<string, number>();
type Thinking = { thinkingBudget?: number; thinkingLevel?: ThinkingLevel } | null;
/** Lowest reasoning effort first; 2.x models take a token budget, 3.x a level. null = model default. */
export function thinkingLadder(model: string): Thinking[] {
  if (/gemini-2\.5-pro/.test(model)) return [{ thinkingBudget: 128 }, null];
  if (/gemini-2\./.test(model)) return [{ thinkingBudget: 0 }, null];
  if (/pro/.test(model)) return [{ thinkingLevel: ThinkingLevel.LOW }, null];
  return [{ thinkingLevel: ThinkingLevel.MINIMAL }, { thinkingLevel: ThinkingLevel.LOW }, null];
}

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
  const deadline = Date.now() + TOTAL_BUDGET_MS;
  let timedOut = false;

  for (const model of chain) {
    // MINIMAL -> LOW -> model default, stepping down only when the model rejects the setting
    const levels = thinkingLadder(model);
    let level = Math.min(acceptedLevel.get(model) ?? 0, levels.length - 1);
    for (let attempt = 0; attempt < 5; attempt++) {
      const left = deadline - Date.now();
      if (left < 2_000) break;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), Math.min(TIMEOUT_MS, left));
      const t0 = Date.now();
      const thinkingConfig = levels[level];
      try {
        const res = await ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            responseMimeType: "application/json",
            responseSchema: schema,
            temperature: opts.temperature ?? 0,
            abortSignal: ctrl.signal,
            // classification needs no long reasoning; thinking makes Flash models slow
            ...(thinkingConfig ? { thinkingConfig } : {}),
          },
        });
        clearTimeout(timer);
        const text = res.text ?? "";
        if (!text.trim()) throw new AiError("empty_response", "Model returned an empty response");
        console.info(`[ai] ${model} answered in ${Date.now() - t0} ms${model !== first ? ` (fallback from ${first})` : ""}`);
        return {
          text,
          model,
          tokens: { input: res.usageMetadata?.promptTokenCount ?? 0, output: res.usageMetadata?.candidatesTokenCount ?? 0 },
        };
      } catch (e) {
        clearTimeout(timer);
        lastErr = e;
        const msg = String((e as Error)?.message ?? e);
        console.warn(`[ai] ${model} attempt ${attempt + 1} failed after ${Date.now() - t0} ms: ${ctrl.signal.aborted ? "timeout" : msg.slice(0, 160)}`);
        if (ctrl.signal.aborted) {
          timedOut = true;
          break; // slow model: try the next one in the chain
        }
        if (/thinking/i.test(msg) && statusOf(e) === 400 && level < levels.length - 1) {
          level++; // model rejects this thinking setting: try the next one down
          acceptedLevel.set(model, level); // remember, so later calls skip the rejected setting
          continue;
        }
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
  if (timedOut) throw new AiError("timeout", `No Gemini model answered within ${TIMEOUT_MS / 1000}s per model (${chain.join(" -> ")})`);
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
