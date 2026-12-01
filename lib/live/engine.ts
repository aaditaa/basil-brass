/**
 * Live runs on the real clock. Each tick:
 *   1. reads new replies from the Gmail inbox and attaches them to a run + guest
 *   2. classifies them once (rules, then Gemini for the unsettled) and stores the verdict
 *   3. replays the pure lifecycle up to "now" and sends every due email exactly once
 * The lifecycle is the same code the simulated mode uses, so both modes behave identically.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { classifyReplies, writeCopy } from "../ai/provider";
import { runLifecycle, type LifecycleOutput } from "../lifecycle";
import { normalizeEmail } from "../normalize";
import { isDummyAddress } from "../addresses";
import { VERSION, type EventInfo, type Guest, type OutboxEmail, type ReplyInput, type RunResult, type Verdict } from "../types";
import { getMailer, type IncomingMail } from "./mailer";
import { getStore, storeUsable, type InboundReply, type LiveRun, type SentEmail } from "./store";

const MAX_ATTEMPTS = 3;
const LATE_POLL_HOURS = 24;
const SEND_CONCURRENCY = 4;
const GUEST_FACING = new Set(["INVITE", "REMINDER", "CLARIFICATION", "ACKNOWLEDGEMENT", "WAITLIST", "CONFIRMATION"]);

export const limits = () => ({
  maxGuests: Number(process.env.LIVE_MAX_GUESTS ?? 150),
  maxRunsPerDay: Number(process.env.LIVE_MAX_RUNS_PER_DAY ?? 10),
});

export class LiveError extends Error {
  constructor(
    public code: "E_LIVE_DISABLED" | "E_LIVE_KEY" | "E_LIVE_NOT_CONNECTED" | "E_LIVE_LIMIT" | "E_LIVE_DUMMY_ADDRESS" | "E_NOT_FOUND",
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

const digest = (s: string) => createHash("sha256").update(s).digest();
/** The run key is opt-in: set LIVE_REQUIRE_KEY=true (with LIVE_RUN_KEY) to require it. */
export const keyRequired = () => /^(1|true|yes|on)$/i.test(process.env.LIVE_REQUIRE_KEY?.trim() ?? "");

export function liveKeyCheck(provided: string | null | undefined): { ok: boolean; reason: string | null } {
  if (!keyRequired()) return { ok: true, reason: null };
  const key = process.env.LIVE_RUN_KEY?.trim();
  if (!key) return { ok: false, reason: "Live sending is locked: LIVE_REQUIRE_KEY is on but LIVE_RUN_KEY is not configured on the server." };
  if (!provided) return { ok: false, reason: "Live runs need the run key (form field live_key, JSON live_key, or header X-Live-Key)." };
  return timingSafeEqual(digest(provided.trim()), digest(key)) ? { ok: true, reason: null } : { ok: false, reason: "The live run key is wrong." };
}

export function maskEmail(a: string | null): string | null {
  if (!a) return null;
  const [u, d] = a.split("@");
  return `${u.slice(0, 2)}${"*".repeat(Math.max(1, u.length - 2))}@${d}`;
}

export async function liveStatus() {
  const s = storeUsable();
  const mail = await getMailer().status();
  return {
    enabled: s.ok && mail.connected && (!keyRequired() || Boolean(process.env.LIVE_RUN_KEY?.trim())),
    key_required: keyRequired(),
    key_configured: Boolean(process.env.LIVE_RUN_KEY?.trim()),
    // presence only, never values
    config: {
      LIVE_RUN_KEY: Boolean(process.env.LIVE_RUN_KEY?.trim()),
      ADMIN_KEY: Boolean(process.env.ADMIN_KEY?.trim()),
      GOOGLE_CLIENT_ID: Boolean(process.env.GOOGLE_CLIENT_ID?.trim()),
      GOOGLE_CLIENT_SECRET: Boolean(process.env.GOOGLE_CLIENT_SECRET?.trim()),
      DATABASE_URL: Boolean(process.env.DATABASE_URL?.trim()),
      APP_URL: process.env.APP_URL?.trim() || null,
    },
    store: s.ok ? getStore().kind : "unavailable",
    store_reason: s.reason,
    mailer: getMailer().kind,
    mail_connected: mail.connected,
    sender: maskEmail(mail.address),
    mail_reason: mail.reason,
    limits: limits(),
  };
}

const minutesSince = (startIso: string, atIso: string) => Math.max(0, Math.round(((Date.parse(atIso) - Date.parse(startIso)) / 60000) * 100) / 100);

/* ------------------------------ start ------------------------------ */

export async function startLiveRun(input: { event: EventInfo; guests: Guest[]; deterministic: boolean; seating_policy: "strict" | "fill"; startedBy: "api" | "ui" }): Promise<RunResult> {
  const su = storeUsable();
  if (!su.ok) throw new LiveError("E_LIVE_DISABLED", su.reason!);
  const mail = await getMailer().status();
  if (!mail.connected) throw new LiveError("E_LIVE_NOT_CONNECTED", `Cannot send real email: ${mail.reason}`);
  const lim = limits();
  // live mode sends real mail only: placeholder addresses would bounce or go nowhere
  const dummies = [
    ...(isDummyAddress(input.event.host_email) ? [`host_email ${input.event.host_email}`] : []),
    ...input.guests.filter((g) => g.invitable !== false && isDummyAddress(g.email)).map((g) => `${g.guest_id} ${g.email}`),
  ];
  if (dummies.length) {
    throw new LiveError(
      "E_LIVE_DUMMY_ADDRESS",
      `Live runs send real email, so every address must be real. Replace these placeholder addresses in the workbook (example.com, .test, .invalid are reserved and can never receive mail): ${dummies.slice(0, 8).join(", ")}${dummies.length > 8 ? ` and ${dummies.length - 8} more` : ""}.`,
    );
  }
  const invitable = input.guests.filter((g) => g.invitable !== false).length;
  if (invitable > lim.maxGuests) throw new LiveError("E_LIVE_LIMIT", `Live runs are capped at ${lim.maxGuests} emailable guests (this list has ${invitable}). Raise LIVE_MAX_GUESTS to change it.`);
  const store = getStore();
  const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
  if ((await store.countRunsSince(dayAgo)) >= lim.maxRunsPerDay) throw new LiveError("E_LIVE_LIMIT", `At most ${lim.maxRunsPerDay} live runs per 24 hours (LIVE_MAX_RUNS_PER_DAY).`, 429);

  const copy = await writeCopy(input.event, { deterministic: input.deterministic });
  const now = new Date().toISOString();
  const run: LiveRun = {
    id: `live_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    created_at: now,
    started_at: now,
    status: "ACTIVE",
    event: input.event,
    guests: input.guests,
    options: { deterministic: input.deterministic, seating_policy: input.seating_policy, started_by: input.startedBy },
    copy: copy.copy,
    closed_at: null,
  };
  await store.createRun(run);
  await advanceRun(run.id); // invites go out now
  return liveView(run.id, { tick: false });
}

/* ------------------------------ ingest ------------------------------ */

async function attach(m: IncomingMail, runs: LiveRun[]): Promise<{ run: LiveRun; guest: Guest } | null> {
  const store = getStore();
  const byThread = await store.findEmailByThread(m.threadId);
  if (byThread && GUEST_FACING.has(byThread.type) && byThread.guest_id) {
    const run = runs.find((r) => r.id === byThread.run_id) ?? (await store.getRun(byThread.run_id));
    const guest = run?.guests.find((g) => g.guest_id === byThread.guest_id);
    if (run && guest) return { run, guest };
  }
  const from = normalizeEmail(m.from);
  for (const run of runs) {
    // newest first; only runs that had already started when the mail arrived
    if (Date.parse(m.receivedAt) < Date.parse(run.started_at)) continue;
    const guest = run.guests.find((g) => g.invitable !== false && g.email.toLowerCase() === from);
    if (guest) return { run, guest };
  }
  return null;
}

export async function ingest(runs: LiveRun[]): Promise<number> {
  if (!runs.length) return 0;
  const store = getStore();
  const since = Math.min(...runs.map((r) => Date.parse(r.started_at)));
  const mails = await getMailer().fetchSince(since);
  const pending: { m: IncomingMail; run: LiveRun; guest: Guest }[] = [];
  for (const m of mails) {
    if (await store.hasInbound(m.id)) continue;
    const hit = await attach(m, runs);
    if (!hit) {
      // not a reply to any run: remember it so it is not fetched again
      await store.addInbound({ gmail_id: m.id, run_id: "_unmatched", guest_id: "", from_addr: m.from, subject: m.subject, text: "", received_at: m.receivedAt, at_minute: 0, thread_id: m.threadId, message_id: m.messageId, verdict: { intent: "UNCLEAR", plus_ones: 0, dietary: [], dietary_raw: [], confidence: 0, rationale: "unmatched", classified_by: "rules", settled: true } });
      continue;
    }
    pending.push({ m, ...hit });
  }
  if (!pending.length) return 0;
  // one classification batch per tick; deterministic runs stay rules-only
  const det = pending.filter((p) => p.run.options.deterministic);
  const ai = pending.filter((p) => !p.run.options.deterministic);
  const verdicts = new Map<string, Verdict>();
  for (const [group, deterministic] of [[det, true], [ai, false]] as const) {
    if (!group.length) continue;
    const res = await classifyReplies(group.map((p) => ({ key: p.m.id, guest_id: p.guest.guest_id, text: p.m.text })), { deterministic });
    for (const [k, v] of res.verdicts) verdicts.set(k, v);
  }
  let added = 0;
  for (const p of pending) {
    const rec: InboundReply = {
      gmail_id: p.m.id,
      run_id: p.run.id,
      guest_id: p.guest.guest_id,
      from_addr: p.m.from,
      subject: p.m.subject,
      text: p.m.text,
      received_at: p.m.receivedAt,
      at_minute: minutesSince(p.run.started_at, p.m.receivedAt),
      thread_id: p.m.threadId,
      message_id: p.m.messageId,
      verdict: verdicts.get(p.m.id)!,
    };
    if (await store.addInbound(rec)) added++;
  }
  return added;
}

/* ------------------------------ advance ------------------------------ */

function replay(run: LiveRun, inbound: InboundReply[], nowMinute: number): LifecycleOutput {
  const replies: ReplyInput[] = inbound.map((r, index) => ({ guest_id: r.guest_id, email: null, text: r.text, at_minute: r.at_minute, index, id: r.gmail_id }));
  const verdicts = new Map<number, Verdict>(inbound.map((r, i) => [i, r.verdict]));
  return runLifecycle({ event: run.event, guests: run.guests, replies, verdicts, copy: run.copy, policy: run.options.seating_policy, until: nowMinute });
}

function threadSubject(original: string, eventId: string): string | null {
  const s = original.replace(/^\s*((re|fwd?|aw)\s*:\s*)+/i, "").trim();
  return s.startsWith(`[${eventId}]`) ? s : null;
}

export async function advanceRun(id: string): Promise<{ sent: number; failed: number; skipped: number; closed: boolean } | null> {
  const store = getStore();
  if (!(await store.tryLock(id, 55_000))) return null;
  try {
    const run = await store.getRun(id);
    if (!run) return null;
    const nowMinute = minutesSince(run.started_at, new Date().toISOString());
    const inbound = await store.listInbound(id);
    const life = replay(run, inbound, nowMinute);
    const done = new Map((await store.listEmails(id)).map((e) => [e.key, e]));
    const byGmail = new Map(inbound.map((r) => [r.gmail_id, r]));
    const due = life.outbox.filter((o) => o.key && o.at_minute <= nowMinute && !(done.get(o.key!)?.status === "SENT" || done.get(o.key!)?.status === "SKIPPED"));
    let sent = 0;
    let failed = 0;
    let skipped = 0;
    const work = async (o: OutboxEmail) => {
      const rec: SentEmail = { run_id: id, key: o.key!, type: o.type, guest_id: o.guest_id, to_addr: o.to, subject: o.subject, body: o.body, at_minute: o.at_minute, status: "SENDING", attempts: 1, gmail_id: null, thread_id: null, message_id: null, sent_at: null, error: null };
      if (!(await store.claimEmail(rec, MAX_ATTEMPTS))) return;
      // a reminder that could not go out before the window closed is never sent late
      if (o.type === "REMINDER" && nowMinute >= run.event.rsvp_window_minutes) {
        await store.updateEmail(id, o.key!, { status: "SKIPPED", error: "window closed before this reminder could be sent" });
        skipped++;
        return;
      }
      if (!o.to) {
        await store.updateEmail(id, o.key!, { status: "SKIPPED", error: "no recipient address" });
        skipped++;
        return;
      }
      const parent = o.in_reply_to ? byGmail.get(o.in_reply_to) : undefined;
      const subject = (parent && threadSubject(parent.subject, run.event.event_id)) || o.subject;
      try {
        const r = await getMailer().send({ to: o.to, subject, body: o.body, threadId: parent?.thread_id ?? null, inReplyTo: parent?.message_id ?? null });
        await store.updateEmail(id, o.key!, { status: "SENT", gmail_id: r.id, thread_id: r.threadId, subject, sent_at: new Date().toISOString(), error: null });
        sent++;
      } catch (e) {
        await store.updateEmail(id, o.key!, { status: "FAILED", error: String((e as Error).message).slice(0, 300) });
        failed++;
      }
    };
    for (let i = 0; i < due.length; i += SEND_CONCURRENCY) await Promise.all(due.slice(i, i + SEND_CONCURRENCY).map(work));

    let closed = run.status === "CLOSED";
    if (!closed && life.closed) {
      const after = new Map((await store.listEmails(id)).map((e) => [e.key, e]));
      if (after.get("HEADCOUNT")?.status === "SENT") {
        await store.closeRun(id, new Date().toISOString());
        closed = true;
      }
    }
    return { sent, failed, skipped, closed };
  } finally {
    await store.unlock(id);
  }
}

/** One tick for everything: active runs, and closed runs still accepting late replies. */
export async function tickAll(): Promise<{ runs: number; replies: number; sent: number; failed: number }> {
  const su = storeUsable();
  if (!su.ok) return { runs: 0, replies: 0, sent: 0, failed: 0 };
  const store = getStore();
  const active = await store.listRuns({ status: "ACTIVE", limit: 20 });
  const recent = await store.listRuns({ status: "CLOSED", sinceIso: new Date(Date.now() - LATE_POLL_HOURS * 3_600_000).toISOString(), limit: 20 });
  const runs = [...active, ...recent].sort((a, b) => b.started_at.localeCompare(a.started_at));
  if (!runs.length) return { runs: 0, replies: 0, sent: 0, failed: 0 };
  const mail = await getMailer().status();
  if (!mail.connected) return { runs: runs.length, replies: 0, sent: 0, failed: 0 };
  const replies = await ingest(runs);
  let sent = 0;
  let failed = 0;
  for (const r of runs) {
    const res = await advanceRun(r.id);
    sent += res?.sent ?? 0;
    failed += res?.failed ?? 0;
  }
  return { runs: runs.length, replies, sent, failed };
}

/* ------------------------------ view ------------------------------ */

export async function liveView(id: string, opts: { tick?: boolean } = {}): Promise<RunResult & { live: Record<string, unknown> }> {
  const store = getStore();
  if (opts.tick !== false) await tickAll().catch((e) => console.warn("[live] tick failed", e));
  const run = await store.getRun(id);
  if (!run) throw new LiveError("E_NOT_FOUND", `No live run ${id}.`, 404);
  const nowMinute = minutesSince(run.started_at, new Date().toISOString());
  const inbound = await store.listInbound(id);
  const life = replay(run, inbound, nowMinute);
  const sentMap = new Map((await store.listEmails(id)).map((e) => [e.key, e]));
  const outbox: OutboxEmail[] = life.outbox.map((o) => {
    const s = o.key ? sentMap.get(o.key) : undefined;
    return { ...o, subject: s?.subject ?? o.subject, status: s ? (s.status === "SENDING" ? "QUEUED" : s.status) : "QUEUED", sent_at: s?.sent_at ?? null, error: s?.error ?? null };
  });
  const W = run.event.rsvp_window_minutes;
  const mail = await getMailer().status();
  return {
    ok: true,
    run_id: run.id,
    generated_at: new Date().toISOString(),
    event: run.event,
    headcount: life.headcount,
    dietary: life.dietary,
    guests: life.guests,
    escalations: life.escalations,
    host_email: life.host_email,
    outbox,
    timeline: life.timeline.map((t) => ({ ...t, at: new Date(Date.parse(run.started_at) + t.at_minute * 60_000).toISOString() })),
    warnings: life.warnings,
    errors: [],
    meta: {
      ai_used: !run.options.deterministic && inbound.some((r) => r.verdict.classified_by === "model"),
      provider: process.env.AI_PROVIDER ?? "gemini",
      model: null,
      fallback_reason: run.options.deterministic ? "deterministic_mode" : null,
      rules_hits: inbound.filter((r) => r.verdict.classified_by === "rules").length,
      model_hits: inbound.filter((r) => r.verdict.classified_by === "model").length,
      duration_ms: 0,
      deterministic: run.options.deterministic,
      version: VERSION,
      clock: "real",
      seating_policy: run.options.seating_policy,
      input_format: "live",
      cached: false,
      request_id: null,
      tokens: { input: 0, output: 0 },
      cost_usd_estimate: 0,
      copy_by: "template",
      seed: null,
      replies_generated: false,
    },
    live: {
      mode: "live",
      run_id: run.id,
      status: run.status,
      window_open: !life.closed,
      started_at: run.started_at,
      closes_at: new Date(Date.parse(run.started_at) + W * 60_000).toISOString(),
      now_minute: nowMinute,
      sender: maskEmail(mail.address),
      replies_received: inbound.length,
      emails_sent: [...sentMap.values()].filter((e) => e.status === "SENT").length,
      emails_failed: [...sentMap.values()].filter((e) => e.status === "FAILED").length,
      status_url: `/api/runs/${run.id}`,
      note: life.closed ? "Window closed: final headcount sent to the host." : "Window open: headcount and seating are provisional until it closes.",
    },
  };
}
