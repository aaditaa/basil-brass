/**
 * Persistence for live runs. Postgres (Neon) when DATABASE_URL is set, an in-process
 * store otherwise (local dev and tests only - Vercel functions do not share memory).
 */
import { neon } from "@neondatabase/serverless";
import type { Copy, EventInfo, Guest, Verdict, EmailType } from "../types";

export interface LiveRun {
  id: string;
  created_at: string;
  started_at: string;
  status: "ACTIVE" | "CLOSED";
  event: EventInfo;
  guests: Guest[];
  options: { deterministic: boolean; seating_policy: "strict" | "fill"; started_by: "api" | "ui" };
  copy: Copy;
  closed_at: string | null;
}

export interface SentEmail {
  run_id: string;
  key: string;
  type: EmailType;
  guest_id: string | null;
  to_addr: string | null;
  subject: string;
  body: string;
  at_minute: number;
  status: "SENDING" | "SENT" | "FAILED" | "SKIPPED";
  attempts: number;
  gmail_id: string | null;
  thread_id: string | null;
  message_id: string | null;
  sent_at: string | null;
  error: string | null;
}

export interface InboundReply {
  gmail_id: string;
  run_id: string;
  guest_id: string;
  from_addr: string;
  subject: string;
  text: string;
  received_at: string;
  at_minute: number;
  thread_id: string | null;
  message_id: string | null;
  verdict: Verdict;
}

export interface Store {
  kind: "postgres" | "memory";
  createRun(r: LiveRun): Promise<void>;
  getRun(id: string): Promise<LiveRun | null>;
  listRuns(filter: { status?: "ACTIVE" | "CLOSED"; sinceIso?: string; limit?: number }): Promise<LiveRun[]>;
  closeRun(id: string, at: string): Promise<void>;
  /** true if this caller now holds the run lock */
  tryLock(id: string, ms: number): Promise<boolean>;
  unlock(id: string): Promise<void>;
  /** insert-or-retry: true when this caller should send it now */
  claimEmail(e: SentEmail, maxAttempts: number): Promise<boolean>;
  updateEmail(runId: string, key: string, patch: Partial<SentEmail>): Promise<void>;
  listEmails(runId: string): Promise<SentEmail[]>;
  findEmailByThread(threadId: string): Promise<SentEmail | null>;
  addInbound(r: InboundReply): Promise<boolean>;
  hasInbound(gmailId: string): Promise<boolean>;
  listInbound(runId: string): Promise<InboundReply[]>;
  getSetting(key: string): Promise<string | null>;
  setSetting(key: string, value: string): Promise<void>;
  countRunsSince(iso: string): Promise<number>;
}

/* ------------------------------------------------------------------ */

class MemoryStore implements Store {
  kind = "memory" as const;
  runs = new Map<string, LiveRun>();
  locks = new Map<string, number>();
  emails = new Map<string, SentEmail>();
  inbound = new Map<string, InboundReply>();
  settings = new Map<string, string>();
  async createRun(r: LiveRun) {
    this.runs.set(r.id, structuredClone(r));
  }
  async getRun(id: string) {
    const r = this.runs.get(id);
    return r ? structuredClone(r) : null;
  }
  async listRuns(f: { status?: "ACTIVE" | "CLOSED"; sinceIso?: string; limit?: number }) {
    return [...this.runs.values()]
      .filter((r) => (!f.status || r.status === f.status) && (!f.sinceIso || r.started_at >= f.sinceIso))
      .sort((a, b) => b.started_at.localeCompare(a.started_at))
      .slice(0, f.limit ?? 50)
      .map((r) => structuredClone(r));
  }
  async closeRun(id: string, at: string) {
    const r = this.runs.get(id);
    if (r) Object.assign(r, { status: "CLOSED", closed_at: at });
  }
  async tryLock(id: string, ms: number) {
    const now = Date.now();
    if ((this.locks.get(id) ?? 0) > now) return false;
    this.locks.set(id, now + ms);
    return true;
  }
  async unlock(id: string) {
    this.locks.delete(id);
  }
  async claimEmail(e: SentEmail, maxAttempts: number) {
    const k = `${e.run_id}|${e.key}`;
    const cur = this.emails.get(k);
    if (!cur) {
      this.emails.set(k, { ...e, status: "SENDING", attempts: 1 });
      return true;
    }
    if (cur.status === "FAILED" && cur.attempts < maxAttempts) {
      Object.assign(cur, { status: "SENDING", attempts: cur.attempts + 1 });
      return true;
    }
    return false;
  }
  async updateEmail(runId: string, key: string, patch: Partial<SentEmail>) {
    const cur = this.emails.get(`${runId}|${key}`);
    if (cur) Object.assign(cur, patch);
  }
  async listEmails(runId: string) {
    return [...this.emails.values()].filter((e) => e.run_id === runId).map((e) => ({ ...e }));
  }
  async findEmailByThread(threadId: string) {
    return [...this.emails.values()].find((e) => e.thread_id === threadId) ?? null;
  }
  async addInbound(r: InboundReply) {
    if (this.inbound.has(r.gmail_id)) return false;
    this.inbound.set(r.gmail_id, structuredClone(r));
    return true;
  }
  async hasInbound(id: string) {
    return this.inbound.has(id);
  }
  async listInbound(runId: string) {
    return [...this.inbound.values()].filter((r) => r.run_id === runId).sort((a, b) => a.received_at.localeCompare(b.received_at));
  }
  async getSetting(key: string) {
    return this.settings.get(key) ?? null;
  }
  async setSetting(key: string, value: string) {
    this.settings.set(key, value);
  }
  async countRunsSince(iso: string) {
    return [...this.runs.values()].filter((r) => r.started_at >= iso).length;
  }
}

/* ------------------------------------------------------------------ */

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS bb_runs (id text PRIMARY KEY, created_at timestamptz NOT NULL, started_at timestamptz NOT NULL, status text NOT NULL, event jsonb NOT NULL, guests jsonb NOT NULL, options jsonb NOT NULL, copy jsonb NOT NULL, closed_at timestamptz, lock_until timestamptz)`,
  `CREATE TABLE IF NOT EXISTS bb_emails (run_id text NOT NULL, key text NOT NULL, type text NOT NULL, guest_id text, to_addr text, subject text NOT NULL, body text NOT NULL, at_minute double precision NOT NULL, status text NOT NULL, attempts int NOT NULL DEFAULT 1, gmail_id text, thread_id text, message_id text, sent_at timestamptz, error text, PRIMARY KEY (run_id, key))`,
  `CREATE INDEX IF NOT EXISTS bb_emails_thread ON bb_emails (thread_id)`,
  `CREATE TABLE IF NOT EXISTS bb_inbound (gmail_id text PRIMARY KEY, run_id text NOT NULL, guest_id text NOT NULL, from_addr text NOT NULL, subject text NOT NULL, text text NOT NULL, received_at timestamptz NOT NULL, at_minute double precision NOT NULL, thread_id text, message_id text, verdict jsonb NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS bb_settings (key text PRIMARY KEY, value text NOT NULL)`,
];

type Row = Record<string, unknown>;
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v === null || v === undefined ? null : String(v));

class PgStore implements Store {
  kind = "postgres" as const;
  private sql: ReturnType<typeof neon>;
  private ready: Promise<void> | null = null;
  constructor(url: string) {
    this.sql = neon(url);
  }
  private q = async (text: string, params: unknown[] = []): Promise<Row[]> => {
    if (!this.ready) this.ready = (async () => { for (const s of SCHEMA) await this.sql.query(s); })();
    await this.ready;
    return (await this.sql.query(text, params)) as Row[];
  };
  private run(r: Row): LiveRun {
    return { id: String(r.id), created_at: iso(r.created_at)!, started_at: iso(r.started_at)!, status: r.status as LiveRun["status"], event: r.event as EventInfo, guests: r.guests as Guest[], options: r.options as LiveRun["options"], copy: r.copy as Copy, closed_at: iso(r.closed_at) };
  }
  private email(r: Row): SentEmail {
    return { ...(r as unknown as SentEmail), at_minute: Number(r.at_minute), sent_at: iso(r.sent_at) };
  }
  async createRun(r: LiveRun) {
    await this.q(`INSERT INTO bb_runs (id, created_at, started_at, status, event, guests, options, copy) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [r.id, r.created_at, r.started_at, r.status, JSON.stringify(r.event), JSON.stringify(r.guests), JSON.stringify(r.options), JSON.stringify(r.copy)]);
  }
  async getRun(id: string) {
    const rows = await this.q(`SELECT * FROM bb_runs WHERE id=$1`, [id]);
    return rows[0] ? this.run(rows[0]) : null;
  }
  async listRuns(f: { status?: "ACTIVE" | "CLOSED"; sinceIso?: string; limit?: number }) {
    const rows = await this.q(`SELECT * FROM bb_runs WHERE ($1::text IS NULL OR status=$1) AND ($2::timestamptz IS NULL OR started_at >= $2) ORDER BY started_at DESC LIMIT $3`, [f.status ?? null, f.sinceIso ?? null, f.limit ?? 50]);
    return rows.map((r) => this.run(r));
  }
  async closeRun(id: string, at: string) {
    await this.q(`UPDATE bb_runs SET status='CLOSED', closed_at=$2 WHERE id=$1`, [id, at]);
  }
  async tryLock(id: string, ms: number) {
    const rows = await this.q(`UPDATE bb_runs SET lock_until = now() + ($2 || ' milliseconds')::interval WHERE id=$1 AND (lock_until IS NULL OR lock_until < now()) RETURNING id`, [id, String(ms)]);
    return rows.length > 0;
  }
  async unlock(id: string) {
    await this.q(`UPDATE bb_runs SET lock_until = NULL WHERE id=$1`, [id]);
  }
  async claimEmail(e: SentEmail, maxAttempts: number) {
    const ins = await this.q(
      `INSERT INTO bb_emails (run_id, key, type, guest_id, to_addr, subject, body, at_minute, status, attempts) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'SENDING',1) ON CONFLICT (run_id, key) DO NOTHING RETURNING key`,
      [e.run_id, e.key, e.type, e.guest_id, e.to_addr, e.subject, e.body, e.at_minute],
    );
    if (ins.length) return true;
    const retry = await this.q(`UPDATE bb_emails SET status='SENDING', attempts = attempts + 1 WHERE run_id=$1 AND key=$2 AND status='FAILED' AND attempts < $3 RETURNING key`, [e.run_id, e.key, maxAttempts]);
    return retry.length > 0;
  }
  async updateEmail(runId: string, key: string, p: Partial<SentEmail>) {
    const cols = Object.keys(p);
    if (!cols.length) return;
    const sets = cols.map((c, i) => `${c} = $${i + 3}`).join(", ");
    await this.q(`UPDATE bb_emails SET ${sets} WHERE run_id=$1 AND key=$2`, [runId, key, ...cols.map((c) => (p as Row)[c])]);
  }
  async listEmails(runId: string) {
    return (await this.q(`SELECT * FROM bb_emails WHERE run_id=$1 ORDER BY at_minute, sent_at NULLS LAST`, [runId])).map((r) => this.email(r));
  }
  async findEmailByThread(threadId: string) {
    const rows = await this.q(`SELECT * FROM bb_emails WHERE thread_id=$1 LIMIT 1`, [threadId]);
    return rows[0] ? this.email(rows[0]) : null;
  }
  async addInbound(r: InboundReply) {
    const rows = await this.q(
      `INSERT INTO bb_inbound (gmail_id, run_id, guest_id, from_addr, subject, text, received_at, at_minute, thread_id, message_id, verdict) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING RETURNING gmail_id`,
      [r.gmail_id, r.run_id, r.guest_id, r.from_addr, r.subject, r.text, r.received_at, r.at_minute, r.thread_id, r.message_id, JSON.stringify(r.verdict)],
    );
    return rows.length > 0;
  }
  async hasInbound(id: string) {
    return (await this.q(`SELECT 1 FROM bb_inbound WHERE gmail_id=$1`, [id])).length > 0;
  }
  async listInbound(runId: string) {
    return (await this.q(`SELECT * FROM bb_inbound WHERE run_id=$1 ORDER BY received_at`, [runId])).map((r) => ({ ...(r as unknown as InboundReply), received_at: iso(r.received_at)!, at_minute: Number(r.at_minute) }));
  }
  async getSetting(key: string) {
    const rows = await this.q(`SELECT value FROM bb_settings WHERE key=$1`, [key]);
    return rows[0] ? String(rows[0].value) : null;
  }
  async setSetting(key: string, value: string) {
    await this.q(`INSERT INTO bb_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [key, value]);
  }
  async countRunsSince(isoTime: string) {
    const rows = await this.q(`SELECT count(*)::int AS n FROM bb_runs WHERE started_at >= $1`, [isoTime]);
    return Number(rows[0]?.n ?? 0);
  }
}

const g = globalThis as unknown as { __bbStore?: Store };

export function getStore(): Store {
  if (!g.__bbStore) g.__bbStore = process.env.DATABASE_URL ? new PgStore(process.env.DATABASE_URL) : new MemoryStore();
  return g.__bbStore;
}

/** tests only */
export function resetMemoryStore() {
  g.__bbStore = new MemoryStore();
}

/** Live runs need state that survives between serverless invocations. */
export function storeUsable(): { ok: boolean; reason: string | null } {
  if (process.env.DATABASE_URL) return { ok: true, reason: null };
  if (process.env.VERCEL) return { ok: false, reason: "DATABASE_URL is not set; live runs need Postgres on Vercel" };
  return { ok: true, reason: null };
}
