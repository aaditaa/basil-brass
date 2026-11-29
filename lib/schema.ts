import { DIETARY_CODES, ERROR_CODES, FINAL_STATUSES, INTENTS, WARNING_CODES } from "./types";

const issue = {
  type: "object",
  required: ["code", "message"],
  properties: { code: { type: "string" }, message: { type: "string" }, sheet: { type: ["string", "null"] }, row: { type: ["integer", "null"] }, column: { type: ["string", "null"] }, guest_id: { type: ["string", "null"] } },
};
const email = {
  type: "object",
  required: ["at_minute", "to", "type", "subject", "body"],
  properties: { id: { type: "string" }, at_minute: { type: "number" }, to: { type: ["string", "null"] }, guest_id: { type: ["string", "null"] }, type: { enum: ["INVITE", "REMINDER", "CLARIFICATION", "WAITLIST", "ESCALATION", "HEADCOUNT", "ERROR"] }, subject: { type: "string", pattern: "^\\[[^\\]]+\\] " }, body: { type: "string" }, reminder_number: { type: "integer" }, status: { type: "string" } },
};

export const REQUEST_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "POST /api/process request (JSON transports)",
  description:
    "Also accepts multipart/form-data with a file field named \"file\" (.xlsx/.csv), and a raw text/csv body. Collection keys may be aliased: guests | Guests | guest_list | attendees and event | Event | event_details | meta. Column keys are normalised and aliased (see README).",
  oneOf: [
    {
      type: "object",
      required: ["event", "guests"],
      properties: {
        event: {
          type: "object",
          required: ["event_id", "venue_capacity", "host_email", "reminder_gap_minutes", "rsvp_window_minutes"],
          properties: { event_id: { type: "string" }, event_name: { type: "string" }, venue_capacity: { type: ["integer", "string"] }, host_email: { type: "string" }, reminder_gap_minutes: { type: ["number", "string"] }, rsvp_window_minutes: { type: ["number", "string"] } },
        },
        guests: { type: "array", maxItems: 2000, items: { type: "object", required: ["guest_id", "name", "email"], properties: { guest_id: { type: "string" }, name: { type: "string" }, email: { type: "string" }, vip: { type: ["string", "boolean", "number", "null"] } } } },
      },
    },
    { type: "object", required: ["file_base64"], properties: { file_base64: { type: "string", description: "base64 .xlsx or .csv, max 5 MB decoded" }, filename: { type: "string" } } },
  ],
  properties: {
    replies: { type: "array", items: { type: "object", properties: { guest_id: { type: "string" }, email: { type: "string" }, text: { type: "string" }, at_minute: { type: "number", default: 1 } } } },
    clock: { enum: ["simulated", "real"], default: "simulated" },
    deterministic: { type: "boolean", default: false },
    seed: { type: "integer", description: "When set and no replies are given, replies are generated deterministically from this seed." },
    seating_policy: { enum: ["strict", "fill"], default: "strict" },
    request_id: { type: "string", description: "Idempotency key: the same request_id returns the cached run." },
  },
};

export const RESPONSE_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "POST /api/process response",
  oneOf: [
    {
      type: "object",
      required: ["ok", "run_id", "generated_at", "event", "headcount", "dietary", "guests", "escalations", "host_email", "outbox", "timeline", "warnings", "errors", "meta"],
      properties: {
        ok: { const: true },
        run_id: { type: "string", pattern: "^run_" },
        generated_at: { type: "string", format: "date-time" },
        event: { type: "object", required: ["event_id", "event_name", "venue_capacity", "host_email", "reminder_gap_minutes", "rsvp_window_minutes"] },
        headcount: { type: "object", required: ["total", "attending", "declined", "waitlisted", "no_reply", "capacity", "seats_used", "seats_free"] },
        dietary: { type: "array", items: { type: "object", required: ["code", "count", "raw"], properties: { code: { enum: DIETARY_CODES }, count: { type: "integer" }, raw: { type: "array", items: { type: "string" } } } } },
        guests: {
          type: "array",
          items: {
            type: "object",
            required: ["guest_id", "name", "email", "vip", "status", "party_size", "plus_ones", "counted", "dietary", "replied_at_minute", "reminders_sent", "clarification_sent", "opted_out", "classified_by", "confidence"],
            properties: { status: { enum: FINAL_STATUSES }, plus_ones: { type: "integer", minimum: 0, maximum: 10 }, dietary: { type: "array", items: { enum: DIETARY_CODES } } },
          },
        },
        escalations: { type: "array", items: { type: "object", required: ["guest_id", "subject", "body"], properties: { subject: { type: "string", pattern: "^\\[[^\\]]+\\] ESCALATION \\[[^\\]]+\\]$" } } } },
        host_email: { type: "object", required: ["to", "subject", "body"], properties: { subject: { type: "string", pattern: "^\\[[^\\]]+\\] Final headcount$" } } },
        outbox: { type: "array", items: email },
        timeline: { type: "array", items: { type: "object", required: ["at_minute", "event"] } },
        warnings: { type: "array", items: { ...issue, properties: { ...issue.properties, code: { enum: WARNING_CODES } } } },
        errors: { type: "array", items: issue },
        meta: { type: "object", required: ["ai_used", "provider", "model", "fallback_reason", "rules_hits", "model_hits", "duration_ms", "deterministic", "version"] },
      },
    },
    {
      type: "object",
      description: "HTTP 400",
      required: ["ok", "error_code", "message", "errors", "guests", "warnings"],
      properties: { ok: { const: false }, error_code: { enum: [...ERROR_CODES, "E_INTERNAL", "E_METHOD", "E_RATE_LIMITED", "E_NOT_FOUND"] }, message: { type: "string" }, errors: { type: "array", items: issue }, guests: { type: "array", maxItems: 0 }, warnings: { type: "array" }, host_email: { type: ["object", "null"] } },
    },
  ],
};

export const CLASSIFY_SCHEMA = { request: { type: "object", required: ["text"], properties: { text: { type: "string" }, deterministic: { type: "boolean" } } }, intents: INTENTS };
