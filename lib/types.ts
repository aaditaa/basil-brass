import { z } from "zod";

export const VERSION = "1.0.0";

export const INTENTS = ["ATTENDING", "DECLINED", "UNCLEAR", "OPT_OUT"] as const;
export type Intent = (typeof INTENTS)[number];

export const DIETARY_CODES = [
  "VEGETARIAN",
  "VEGAN",
  "JAIN",
  "GLUTEN_FREE",
  "NUT_ALLERGY",
  "HALAL",
  "NO_BEEF",
  "NO_PORK",
  "OTHER",
  "NONE",
] as const;
export type DietaryCode = (typeof DIETARY_CODES)[number];

export const FINAL_STATUSES = ["ATTENDING", "DECLINED", "WAITLISTED", "NO_REPLY"] as const;
export type FinalStatus = (typeof FINAL_STATUSES)[number];

export const ERROR_CODES = [
  "E_NO_INPUT",
  "E_BAD_FORMAT",
  "E_FILE_TOO_LARGE",
  "E_MISSING_SHEET",
  "E_MISSING_COLUMN",
  "E_EMPTY_GUESTS",
  "E_NO_EVENT_ROW",
  "E_BAD_CAPACITY",
  "E_BAD_WINDOW",
  "E_BAD_HOST_EMAIL",
  "E_TOO_MANY_ROWS",
  "E_REMINDER_GTE_WINDOW",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number] | "E_METHOD" | "E_RATE_LIMITED" | "E_NOT_FOUND" | "E_INTERNAL";

export const WARNING_CODES = [
  "W_MISSING_GUEST_ID",
  "W_MISSING_NAME",
  "W_BAD_EMAIL",
  "W_DUPLICATE_ID",
  "W_DUPLICATE_EMAIL",
  "W_VIP_UNPARSED",
  "W_EXTRA_EVENT_ROWS",
  "W_UNKNOWN_SENDER",
  "W_PLUS_ONES_CLAMPED",
  "W_CAPACITY_EXCEEDED",
  "W_AI_FALLBACK",
  "W_LATE_REPLY",
] as const;
export type WarningCode = (typeof WARNING_CODES)[number];

export interface Issue {
  code: string;
  message: string;
  sheet?: string | null;
  row?: number | null;
  column?: string | null;
  guest_id?: string | null;
}

export interface EventInfo {
  event_id: string;
  event_name: string;
  venue_capacity: number;
  host_email: string;
  reminder_gap_minutes: number;
  rsvp_window_minutes: number;
}

export interface Guest {
  guest_id: string;
  name: string;
  email: string;
  vip: boolean;
  row: number | null;
  order: number;
  /** false when the email is invalid: listed, never emailed */
  invitable?: boolean;
}

export interface ReplyInput {
  guest_id?: string | null;
  email?: string | null;
  text: string;
  at_minute: number;
  index: number;
  /** stable id (Gmail message id in live mode) */
  id?: string;
}

export interface Verdict {
  intent: Intent;
  plus_ones: number;
  dietary: DietaryCode[];
  dietary_raw: string[];
  confidence: number;
  rationale: string;
  classified_by: "rules" | "model";
  clamped?: boolean;
  /** true when the rules layer is confident enough that the model is not needed */
  settled: boolean;
  /** the reply contains a hedge word (maybe, let me check, ...) */
  hedge?: boolean;
}

export type EmailType =
  | "INVITE"
  | "REMINDER"
  | "CLARIFICATION"
  | "WAITLIST"
  | "ACKNOWLEDGEMENT"
  | "CONFIRMATION"
  | "ESCALATION"
  | "HEADCOUNT"
  | "ERROR";

export interface OutboxEmail {
  id: string;
  at_minute: number;
  to: string | null;
  guest_id: string | null;
  type: EmailType;
  subject: string;
  body: string;
  reminder_number?: number;
  status: "PENDING_APPROVAL" | "SIMULATED_SENT" | "QUEUED" | "SENT" | "FAILED" | "SKIPPED";
  /** stable idempotency key, e.g. INVITE:G001, REMINDER2:G001, ACK:<reply id> */
  key?: string;
  /** reply id this email answers (threaded as a reply in live mode) */
  in_reply_to?: string;
  sent_at?: string | null;
  error?: string | null;
}

export interface TimelineEntry {
  at_minute: number;
  event: string;
  count?: number;
  guest_id?: string;
  detail?: string;
  at?: string;
}

export interface GuestResult {
  guest_id: string;
  name: string;
  email: string;
  vip: boolean;
  status: FinalStatus;
  party_size: number;
  plus_ones: number;
  counted: number;
  dietary: DietaryCode[];
  dietary_raw: string[];
  replied_at_minute: number | null;
  reply_seq: number | null;
  invited: boolean;
  attending_since_minute: number | null;
  requested_attendance: boolean;
  reminders_sent: number;
  clarification_sent: boolean;
  opted_out: boolean;
  classified_by: "rules" | "model" | null;
  confidence: number | null;
  last_reply: string | null;
  waitlist_position: number | null;
  note: string | null;
  replies: { at_minute: number; text: string; intent: Intent; late: boolean; classified_by: "rules" | "model" }[];
}

export interface DietaryCount {
  code: DietaryCode;
  count: number;
  raw: string[];
}

export interface Headcount {
  total: number;
  attending: number;
  declined: number;
  waitlisted: number;
  no_reply: number;
  capacity: number;
  seats_used: number;
  seats_free: number;
}

export interface RunMeta {
  ai_used: boolean;
  provider: string;
  model: string | null;
  fallback_reason: string | null;
  rules_hits: number;
  model_hits: number;
  duration_ms: number;
  deterministic: boolean;
  version: string;
  clock: "simulated" | "real";
  seating_policy: SeatingPolicy;
  input_format: string;
  cached: boolean;
  request_id: string | null;
  tokens: { input: number; output: number };
  cost_usd_estimate: number;
  copy_by: "model" | "template";
  seed: number | null;
  replies_generated: boolean;
}

export type SeatingPolicy = "strict" | "fill";

export interface RunResult {
  ok: true;
  run_id: string;
  generated_at: string;
  event: EventInfo;
  headcount: Headcount;
  dietary: DietaryCount[];
  guests: GuestResult[];
  escalations: { guest_id: string; to: string; subject: string; body: string }[];
  host_email: { to: string; subject: string; body: string };
  outbox: OutboxEmail[];
  timeline: TimelineEntry[];
  warnings: Issue[];
  errors: Issue[];
  meta: RunMeta;
}

export interface ErrorResult {
  ok: false;
  error_code: ErrorCode;
  message: string;
  errors: Issue[];
  guests: never[];
  warnings: Issue[];
  escalations: never[];
  outbox: OutboxEmail[];
  host_email: { to: string | null; subject: string; body: string } | null;
  meta: { version: string; duration_ms: number; input_format: string };
}

/* ---------- Zod schemas at the boundaries ---------- */

export const VerdictModelSchema = z.object({
  guest_id: z.string(),
  intent: z.enum(INTENTS),
  plus_ones: z.number(),
  dietary: z.array(z.string()).default([]),
  confidence: z.number().min(0).max(1),
  rationale: z.string().default(""),
});
export const VerdictBatchSchema = z.array(VerdictModelSchema);

export const CopySchema = z.object({
  invite: z.string().min(10),
  reminder: z.string().min(10),
  clarification: z.string().min(10),
  waitlist: z.string().min(10),
});
export type Copy = z.infer<typeof CopySchema>;

export const OptionsSchema = z.object({
  clock: z.enum(["simulated", "real"]).catch("simulated").default("simulated"),
  deterministic: z.boolean().catch(false).default(false),
  seed: z.number().int().nullable().catch(null).default(null),
  seating_policy: z.enum(["strict", "fill"]).catch("strict").default("strict"),
  request_id: z.string().max(200).nullable().catch(null).default(null),
  generate_replies: z.boolean().catch(false).default(false),
  /** "live" sends real email through the connected Gmail account on the real clock */
  mode: z.enum(["simulated", "live"]).catch("simulated").default("simulated"),
  live_key: z.string().max(500).nullable().catch(null).default(null),
});
export type Options = z.infer<typeof OptionsSchema>;

export const ClassifyRequestSchema = z.object({ text: z.string().max(5000) });

export const ExportRequestSchema = z.object({
  run: z.record(z.string(), z.unknown()),
  format: z.enum(["xlsx", "csv", "json", "eml"]),
});
