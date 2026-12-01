/**
 * The Component Map. /architecture renders this object directly, so the diagram and
 * the code cannot drift apart: each row names the module that implements it.
 */
export const STAGES = ["Trigger", "Input", "Context", "Processing", "AI", "Output"] as const;
export type Stage = (typeof STAGES)[number];

export interface Actor {
  actor: string;
  module: string;
  cells: Partial<Record<Stage, string>>;
  /** stages that read from an external context source */
  context?: string[];
  reviewGate?: boolean;
  ai?: boolean;
}

export const COMPONENT_MAP: Actor[] = [
  {
    actor: "Host",
    module: "app/page.tsx",
    cells: { Trigger: "Uploads the event workbook", Input: ".xlsx / .csv / JSON", Context: "Venue capacity, RSVP window", Output: "Receives headcount, escalations, error emails" },
    context: ["Event sheet"],
  },
  {
    actor: "Guest",
    module: "lib/replygen.ts (simulated)",
    cells: { Trigger: "Receives invite / reminder", Input: "Plain-English or Hinglish reply", Output: "Waitlist or clarification email" },
  },
  {
    actor: "Web App",
    module: "app/api/process/route.ts + lib/intake.ts",
    cells: { Trigger: "POST /api/process", Input: "multipart, JSON, base64, CSV", Processing: "Detects transport, CORS, rate limit, never-500 wrapper", Output: "JSON run + plain-text host email" },
  },
  {
    actor: "Validator",
    module: "lib/parse.ts + lib/normalize.ts + lib/validate.ts",
    cells: { Input: "Raw sheets / records", Context: "Alias map, header normalisation", Processing: "Finds sheets by header, validates rows, 12 error codes, row warnings", Output: "EventInfo + Guest[] or error email" },
    context: ["Alias map"],
  },
  {
    actor: "Rules Classifier",
    module: "lib/classify-rules.ts",
    cells: { Input: "Reply text", Processing: "Layer 1: yes/no/opt-out/hedge, plus-ones, dietary, confidence", Output: "Verdict (settled or not)" },
  },
  {
    actor: "Gemini",
    module: "lib/ai/provider.ts + lib/ai/gemini.ts",
    cells: { Input: "Unsettled replies (one batch)", AI: "Layer 2 classification (strict JSON) + guest copy; 404 model chain; fallback to rules", Output: "Verdicts, email copy" },
    ai: true,
  },
  {
    actor: "Inbox Poller",
    module: "lib/live/engine.ts (ingest)",
    cells: { Trigger: "Each tick (dashboard poll, /api/tick pinger)", Input: "New Gmail inbox messages", Context: "Sent-email threads, guest addresses", Processing: "Match reply to run + guest by thread or sender, strip quoted text, classify once", Output: "Stored replies with verdicts" },
    context: ["Gmail inbox"],
  },
  {
    actor: "Scheduler",
    module: "lib/lifecycle.ts",
    cells: { Trigger: "Simulated clock minute 0 / gap / 2x gap / window", Context: "reminder_gap_minutes, rsvp_window_minutes", Processing: "Invites, max 2 reminders, 1 clarification, opt-out, late replies", Output: "Timeline + outbox" },
    context: ["Event sheet"],
  },
  {
    actor: "Seating Engine",
    module: "lib/seating.ts",
    cells: { Trigger: "Window closes", Context: "venue_capacity, VIP flags", Processing: "VIPs first, reply order, parties never split, strict waitlist", Output: "Seated + waitlist positions" },
    context: ["Guests sheet"],
  },
  {
    actor: "Reviewer",
    module: "app/page.tsx (review gate)",
    cells: { Trigger: "Run finished", Input: "Drafted guest + host emails", Processing: "Host edits drafts, approves the headcount email", Output: "Approval: nothing is sent before it" },
    reviewGate: true,
  },
  {
    actor: "Mailer",
    module: "lib/templates.ts + lib/live/mailer.ts (Gmail OAuth)",
    cells: { Input: "Approved emails", Context: "Connected Gmail account", Processing: "Code-built subjects [EV-ID]; threaded reverts; idempotent keys, retries", Output: "Real email to guests and host only - never the caterer" },
    context: ["Gmail OAuth"],
  },
];

/** Arrows drawn on the map: actor -> actor */
export const FLOWS: [string, string, string][] = [
  ["Host", "Web App", "upload"],
  ["Web App", "Validator", "raw sheets"],
  ["Validator", "Scheduler", "event + guests"],
  ["Guest", "Inbox Poller", "real reply email"],
  ["Inbox Poller", "Rules Classifier", "reply text"],
  ["Rules Classifier", "Gemini", "unsettled only"],
  ["Gemini", "Scheduler", "verdicts"],
  ["Scheduler", "Seating Engine", "attending parties"],
  ["Seating Engine", "Reviewer", "draft headcount"],
  ["Reviewer", "Mailer", "approved"],
  ["Scheduler", "Mailer", "revert on every reply"],
  ["Mailer", "Guest", "invite / revert / reminder"],
  ["Mailer", "Host", "final headcount"],
];
