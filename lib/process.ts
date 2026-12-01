/**
 * Orchestrator: parsed input -> validated -> classified -> lifecycle -> response body.
 * Never throws for bad input; returns a 400 body instead.
 */
import { classifyReplies, estimateCost, providerName, writeCopy } from "./ai/provider";
import { configuredModel } from "./ai/gemini";
import { runLifecycle } from "./lifecycle";
import type { Parsed } from "./parse";
import { InputError } from "./parse";
import { generateReplies } from "./replygen";
import { errorBody, subjects } from "./templates";
import { OptionsSchema, VERSION, type ErrorResult, type Issue, type OutboxEmail, type RunResult, type Verdict } from "./types";
import { normalizeReplies, primaryError, validate } from "./validate";
import { LiveError, liveKeyCheck, startLiveRun } from "./live/engine";
import { getMailer } from "./live/mailer";

const CACHE_MAX = 200;
const runCache = new Map<string, RunResult>();

export function clearRunCache() {
  runCache.clear();
}

let counter = 0;
function runId(): string {
  counter = (counter + 1) % 1e6;
  return `run_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}${counter.toString(36)}`;
}

export function errorResult(errors: Issue[], warnings: Issue[], ctx: { eventId: string | null; hostEmail: string | null; started: number; format: string }): ErrorResult {
  const code = primaryError(errors);
  const subject = subjects.error(ctx.eventId);
  const body = errorBody(errors);
  const email: OutboxEmail = {
    id: "m0001",
    at_minute: 0,
    to: ctx.hostEmail,
    guest_id: null,
    type: "ERROR",
    subject,
    body,
    status: "PENDING_APPROVAL",
  };
  const first = errors.find((e) => e.code === code) ?? errors[0];
  return {
    ok: false,
    error_code: code,
    message: errors.length > 1 ? `${first?.message} (+${errors.length - 1} more problem${errors.length > 2 ? "s" : ""})` : first?.message ?? "Invalid input.",
    errors,
    guests: [],
    warnings,
    escalations: [],
    outbox: [email],
    host_email: { to: ctx.hostEmail, subject, body },
    meta: { version: VERSION, duration_ms: Date.now() - ctx.started, input_format: ctx.format },
  };
}

export function inputErrorResult(e: InputError, started: number, format = "unknown"): ErrorResult {
  const issues = e.issues.length ? e.issues : [{ code: e.code, message: e.message, sheet: null, row: null, column: null }];
  const r = errorResult(
    issues.map((i) => ({ sheet: null, row: null, column: null, ...i, code: e.code })),
    [],
    { eventId: null, hostEmail: null, started, format },
  );
  r.message = e.message;
  r.error_code = e.code;
  return r;
}

export interface ProcessExtra {
  replies?: unknown[] | null;
  options?: Record<string, unknown>;
  started?: number;
}

export async function processParsed(parsed: Parsed, extra: ProcessExtra = {}): Promise<{ status: number; body: RunResult | ErrorResult }> {
  const started = extra.started ?? Date.now();
  const opts = OptionsSchema.parse({ ...parsed.options, ...(extra.options ?? {}) });

  if (opts.request_id && runCache.has(opts.request_id)) {
    const cached = runCache.get(opts.request_id)!;
    return { status: 200, body: { ...cached, meta: { ...cached.meta, cached: true } } };
  }

  const live = opts.mode === "live" || opts.clock === "real";
  const key = live ? liveKeyCheck(opts.live_key) : { ok: false, reason: null };
  if (live && !key.ok) {
    return { status: 403, body: { ...errorResult([{ code: "E_LIVE_KEY", message: key.reason! }], [], { eventId: null, hostEmail: null, started, format: parsed.format }), outbox: [], host_email: null, error_code: "E_LIVE_KEY" as never } };
  }

  const v = validate(parsed);
  if (v.errors.length || !v.event) {
    const body = errorResult(v.errors.length ? v.errors : [{ code: "E_NO_EVENT_ROW", message: "No usable event row." }], v.warnings, {
      eventId: v.eventIdHint,
      hostEmail: v.hostEmailHint,
      started,
      format: parsed.format,
    });
    // live mode: the host really receives the error email; no guest is ever emailed
    if (live && v.hostEmailHint && body.host_email) {
      try {
        await getMailer().send({ to: v.hostEmailHint, subject: body.host_email.subject, body: body.host_email.body });
        body.outbox = body.outbox.map((o) => ({ ...o, status: "SENT", sent_at: new Date().toISOString() }));
      } catch (e) {
        body.outbox = body.outbox.map((o) => ({ ...o, status: "FAILED", error: (e as Error).message }));
      }
    }
    return { status: 400, body };
  }

  if (live) {
    try {
      const view = await startLiveRun({ event: v.event, guests: v.guests, deterministic: opts.deterministic, seating_policy: opts.seating_policy, startedBy: "api" });
      view.warnings = [...v.warnings, ...view.warnings];
      return { status: 200, body: view };
    } catch (e) {
      if (e instanceof LiveError) {
        const body = errorResult([{ code: e.code, message: e.message }], v.warnings, { eventId: v.event.event_id, hostEmail: null, started, format: parsed.format });
        return { status: e.status, body: { ...body, outbox: [], host_email: null, error_code: e.code as never } };
      }
      throw e;
    }
  }
  const event = v.event;
  const warnings: Issue[] = [...v.warnings];

  let rawReplies = extra.replies ?? parsed.replies ?? null;
  let generated = false;
  if ((!rawReplies || rawReplies.length === 0) && (opts.generate_replies || opts.seed !== null)) {
    rawReplies = generateReplies(
      v.guests.map((g) => g.guest_id),
      event.rsvp_window_minutes,
      opts.seed ?? 42,
    );
    generated = true;
  }
  const replies = normalizeReplies(rawReplies);

  const items = replies.map((r) => ({ key: `${r.guest_id ?? r.email ?? "unknown"}#${r.index}`, guest_id: r.guest_id ?? r.email ?? "unknown", text: r.text }));
  const [cls, copy] = await Promise.all([classifyReplies(items, { deterministic: opts.deterministic }), writeCopy(event, { deterministic: opts.deterministic })]);

  const verdicts = new Map<number, Verdict>();
  replies.forEach((r, i) => {
    const vd = cls.verdicts.get(items[i].key);
    if (vd) verdicts.set(r.index, vd);
  });

  const failures = [...cls.meta.failures, ...(copy.failure ? [`copy: ${copy.failure}`] : [])];
  const fallbackReason = opts.deterministic ? "deterministic_mode" : cls.meta.fallback_reason ?? copy.failure ?? null;
  if (!opts.deterministic && failures.length) {
    warnings.push({
      code: "W_AI_FALLBACK",
      message: `AI layer unavailable (${failures.join("; ")}); used the deterministic rules classifier and template copy. Headcount is unaffected.`,
      sheet: null,
      row: null,
      column: null,
    });
  }

  const life = runLifecycle({ event, guests: v.guests, replies, verdicts, copy: copy.copy, policy: opts.seating_policy });
  warnings.push(...life.warnings);

  const generatedAt = new Date(started);
  if (opts.clock === "real") {
    const iso = (m: number) => new Date(started + m * 60_000).toISOString();
    life.timeline.forEach((t) => (t.at = iso(t.at_minute)));
    life.outbox.forEach((o) => ((o as OutboxEmail & { scheduled_for?: string }).scheduled_for = iso(o.at_minute)));
  }

  const tokens = { input: cls.meta.tokens.input + copy.tokens.input, output: cls.meta.tokens.output + copy.tokens.output };
  const aiUsed = !opts.deterministic && (cls.meta.ai_used || copy.by === "model");

  const body: RunResult = {
    ok: true,
    run_id: runId(),
    generated_at: generatedAt.toISOString(),
    event,
    headcount: life.headcount,
    dietary: life.dietary,
    guests: life.guests,
    escalations: life.escalations,
    host_email: life.host_email,
    outbox: life.outbox,
    timeline: life.timeline,
    warnings,
    errors: [],
    meta: {
      ai_used: aiUsed,
      provider: providerName(),
      model: aiUsed ? cls.meta.model ?? copy.model ?? configuredModel() : null,
      fallback_reason: aiUsed && !cls.meta.fallback_reason && !copy.failure ? null : fallbackReason,
      rules_hits: cls.meta.rules_hits,
      model_hits: cls.meta.model_hits,
      duration_ms: Date.now() - started,
      deterministic: opts.deterministic,
      version: VERSION,
      clock: opts.clock,
      seating_policy: opts.seating_policy,
      input_format: parsed.format,
      cached: false,
      request_id: opts.request_id,
      tokens,
      cost_usd_estimate: estimateCost(tokens),
      copy_by: copy.by,
      seed: generated ? opts.seed ?? 42 : opts.seed,
      replies_generated: generated,
    },
  };

  if (opts.request_id) {
    if (runCache.size >= CACHE_MAX) runCache.delete(runCache.keys().next().value as string);
    runCache.set(opts.request_id, body);
  }
  return { status: 200, body };
}
