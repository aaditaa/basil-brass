/**
 * Key normalisation and the alias map from the input contract (section 3).
 * Pure functions, safe for client and server.
 */

const INVISIBLE = /[\uFEFF\u200B-\u200F\u2028-\u202F\u2060-\u2064\u00AD]/g;

/** lowercase, trim, strip BOM / zero-width, collapse whitespace, spaces and hyphens to underscores */
export function normalizeKey(key: unknown): string {
  return String(key ?? "")
    .replace(INVISIBLE, "")
    .normalize("NFKC")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .trim()
    .replace(/[\s\-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
}

export const GUEST_FIELDS = ["guest_id", "name", "email", "vip"] as const;
export const EVENT_FIELDS = [
  "event_id",
  "event_name",
  "venue_capacity",
  "host_email",
  "reminder_gap_minutes",
  "rsvp_window_minutes",
] as const;
export const REPLY_FIELDS = ["guest_id", "email", "text", "at_minute"] as const;

const GUEST_ALIASES: Record<string, string> = {
  guest_id: "guest_id", id: "guest_id", guestid: "guest_id", guest: "guest_id", gid: "guest_id", guest_no: "guest_id", guest_code: "guest_id",
  name: "name", full_name: "name", guest_name: "name", fullname: "name",
  email: "email", e_mail: "email", email_address: "email", mail: "email", email_id: "email", e_mail_address: "email", emailaddress: "email", guest_email: "email", mail_id: "email",
  first_name: "first_name", firstname: "first_name", given_name: "first_name", last_name: "last_name", lastname: "last_name", surname: "last_name", family_name: "last_name",
  vip: "vip", is_vip: "vip", vip_status: "vip", priority: "vip",
};

const EVENT_ALIASES: Record<string, string> = {
  event_id: "event_id", eid: "event_id", event_code: "event_id", eventid: "event_id",
  event_name: "event_name", title: "event_name", event_title: "event_name", name: "event_name",
  venue_capacity: "venue_capacity", capacity: "venue_capacity", capacity_seats: "venue_capacity", max_capacity: "venue_capacity", venuecapacity: "venue_capacity", venue_cap: "venue_capacity", max_guests: "venue_capacity", seats: "venue_capacity",
  host_email: "host_email", host: "host_email", host_email_address: "host_email", hostemail: "host_email", organiser: "host_email", organizer: "host_email", host_mail: "host_email", organiser_email: "host_email", organizer_email: "host_email",
  reminder_gap_minutes: "reminder_gap_minutes", reminder_gap: "reminder_gap_minutes", gap_minutes: "reminder_gap_minutes", reminder_minutes: "reminder_gap_minutes",
  rsvp_window_minutes: "rsvp_window_minutes", rsvp_window: "rsvp_window_minutes", window_minutes: "rsvp_window_minutes", rsvp_minutes: "rsvp_window_minutes",
};

const REPLY_ALIASES: Record<string, string> = {
  guest_id: "guest_id", id: "guest_id", guestid: "guest_id", guest: "guest_id", gid: "guest_id",
  email: "email", e_mail: "email", email_address: "email", mail: "email", from: "email", sender: "email",
  text: "text", reply: "text", message: "text", body: "text", reply_text: "text", content: "text",
  at_minute: "at_minute", minute: "at_minute", at: "at_minute", time: "at_minute", received_at_minute: "at_minute", t: "at_minute",
};

export type Kind = "guest" | "event" | "reply";

export function aliasKey(key: unknown, kind: Kind): string {
  const k = normalizeKey(key);
  const map = kind === "guest" ? GUEST_ALIASES : kind === "event" ? EVENT_ALIASES : REPLY_ALIASES;
  return map[k] ?? k;
}

/** Normalise + alias every key of a record. First occurrence of a canonical key wins. */
export function aliasRecord(rec: Record<string, unknown>, kind: Kind): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec ?? {})) {
    const a = aliasKey(k, kind);
    if (!(a in out) || isBlank(out[a])) out[a] = v;
  }
  return out;
}

export const COLLECTION_ALIASES = {
  guests: ["guests", "guest_list", "attendees", "guestlist", "invitees"],
  event: ["event", "event_details", "meta", "event_info", "eventdetails", "event_detail"],
  replies: ["replies", "responses", "reply_list", "rsvps", "reply", "guest_replies"],
};

export function isBlank(v: unknown): boolean {
  return v === null || v === undefined || (typeof v === "string" && v.replace(INVISIBLE, "").trim() === "");
}

export function cleanString(v: unknown): string {
  if (v === null || v === undefined) return "";
  return String(v).replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
}

const VIP_TRUE = new Set(["yes", "y", "true", "1", "vip"]);
const VIP_FALSE = new Set(["no", "n", "false", "0", "", "null"]);

/** vip truthiness per contract. Returns parsed=false for anything unrecognised. */
export function parseVip(v: unknown): { value: boolean; parsed: boolean } {
  if (v === true) return { value: true, parsed: true };
  if (v === false || v === null || v === undefined) return { value: false, parsed: true };
  if (typeof v === "number") return v === 1 ? { value: true, parsed: true } : v === 0 ? { value: false, parsed: true } : { value: false, parsed: false };
  const s = cleanString(v).toLowerCase();
  if (VIP_TRUE.has(s)) return { value: true, parsed: true };
  if (VIP_FALSE.has(s)) return { value: false, parsed: true };
  return { value: false, parsed: false };
}

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[a-z]{2,}$/i;

export function normalizeEmail(v: unknown): string {
  let s = cleanString(v).replace(/^mailto:/i, "");
  const angle = s.match(/<([^>]+)>/);
  if (angle) s = angle[1];
  return s.replace(/\s+/g, "").toLowerCase();
}

export function isValidEmail(s: string): boolean {
  return s.length <= 254 && EMAIL_RE.test(s);
}

export function parsePositiveNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? v : null;
  const s = cleanString(v).replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}
