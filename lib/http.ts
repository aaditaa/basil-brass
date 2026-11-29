/** Shared route plumbing: CORS, JSON responses, in-memory rate limit, never-500 wrapper. */
import { VERSION } from "./types";

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Request-Id",
  "Access-Control-Max-Age": "86400",
};

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...CORS_HEADERS, ...headers },
  });
}

export function preflight(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

const LIMIT = 60;
const WINDOW_MS = 60_000;
const hits = new Map<string, { start: number; count: number }>();

export function clientIp(req: Request): string {
  const xf = req.headers.get("x-forwarded-for");
  if (xf) return xf.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "local";
}

export function rateLimited(req: Request): { limited: boolean; remaining: number; resetIn: number } {
  const ip = clientIp(req);
  const now = Date.now();
  const h = hits.get(ip);
  if (!h || now - h.start >= WINDOW_MS) {
    hits.set(ip, { start: now, count: 1 });
    if (hits.size > 5000) for (const [k, v] of hits) if (now - v.start >= WINDOW_MS) hits.delete(k);
    return { limited: false, remaining: LIMIT - 1, resetIn: WINDOW_MS };
  }
  h.count++;
  return { limited: h.count > LIMIT, remaining: Math.max(0, LIMIT - h.count), resetIn: WINDOW_MS - (now - h.start) };
}

export function errorJson(status: number, error_code: string, message: string, extra: Record<string, unknown> = {}): Response {
  return json({ ok: false, error_code, message, errors: [{ code: error_code, message }], guests: [], warnings: [], outbox: [], escalations: [], ...extra, meta: { version: VERSION } }, status);
}

type Handler = (req: Request) => Promise<Response> | Response;

/** try/catch + rate limit around every route. Unexpected failures become JSON 400, never 500. */
export function withApi(handler: Handler, opts: { rateLimit?: boolean } = { rateLimit: true }): Handler {
  return async (req: Request) => {
    try {
      if (opts.rateLimit !== false) {
        const rl = rateLimited(req);
        if (rl.limited) {
          return json(
            { ok: false, error_code: "E_RATE_LIMITED", message: `Too many requests: limit is ${LIMIT} per minute per IP. Retry in ${Math.ceil(rl.resetIn / 1000)}s.`, errors: [{ code: "E_RATE_LIMITED", message: "Rate limit exceeded." }], guests: [], warnings: [], outbox: [], escalations: [] },
            429,
            { "Retry-After": String(Math.ceil(rl.resetIn / 1000)) },
          );
        }
      }
      return await handler(req);
    } catch (e) {
      console.error("[api] unexpected error", e);
      return errorJson(400, "E_INTERNAL", `The request could not be processed: ${String((e as Error)?.message ?? e).slice(0, 200)}`);
    }
  };
}
