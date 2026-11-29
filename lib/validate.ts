/**
 * Validates parsed tables into an EventInfo + Guest[] or a list of request-level errors.
 */
import { cleanString, isBlank, isValidEmail, normalizeEmail, parsePositiveNumber, parseVip, aliasRecord } from "./normalize";
import type { Parsed, Table } from "./parse";
import type { ErrorCode, EventInfo, Guest, Issue, ReplyInput } from "./types";

export const MAX_GUEST_ROWS = 2000;
export const MAX_CAPACITY = 100000;
export const MAX_WINDOW_MINUTES = 60 * 24 * 60; // 60 days

const ERROR_PRIORITY: ErrorCode[] = [
  "E_NO_INPUT",
  "E_BAD_FORMAT",
  "E_FILE_TOO_LARGE",
  "E_MISSING_SHEET",
  "E_MISSING_COLUMN",
  "E_NO_EVENT_ROW",
  "E_TOO_MANY_ROWS",
  "E_EMPTY_GUESTS",
  "E_BAD_CAPACITY",
  "E_BAD_WINDOW",
  "E_REMINDER_GTE_WINDOW",
  "E_BAD_HOST_EMAIL",
];

export function primaryError(errors: Issue[]): ErrorCode {
  const codes = errors.map((e) => e.code as ErrorCode);
  for (const c of ERROR_PRIORITY) if (codes.includes(c)) return c;
  return (codes[0] ?? "E_BAD_FORMAT") as ErrorCode;
}

export interface Validated {
  event: EventInfo | null;
  /** event id even when the rest of the event row is broken, for the error email subject */
  eventIdHint: string | null;
  hostEmailHint: string | null;
  guests: Guest[];
  errors: Issue[];
  warnings: Issue[];
}

const REQUIRED_EVENT = ["event_id", "venue_capacity", "host_email", "reminder_gap_minutes", "rsvp_window_minutes"] as const;
const REQUIRED_GUEST = ["guest_id", "name", "email"] as const;

function validateEvent(t: Table, errors: Issue[], warnings: Issue[]): { event: EventInfo | null; idHint: string | null; hostHint: string | null } {
  const sheet = t.sheet;
  if (t.rows.length === 0) {
    errors.push({ code: "E_NO_EVENT_ROW", message: t.columns.length ? `Sheet "${sheet}" has headers but no event row.` : `Sheet "${sheet}" is empty: no headers and no event row.`, sheet, row: null, column: null });
    return { event: null, idHint: null, hostHint: null };
  }
  const r = t.rows[0];
  const v = r.values;
  const idHint = isBlank(v.event_id) ? null : cleanString(v.event_id);
  const hostRaw = normalizeEmail(v.host_email);
  const hostHint = isValidEmail(hostRaw) ? hostRaw : null;
  const before = errors.length;

  for (const c of REQUIRED_EVENT) {
    if (!t.columns.includes(c)) {
      errors.push({ code: c === "host_email" ? "E_MISSING_COLUMN" : "E_MISSING_COLUMN", message: `Sheet "${sheet}" is missing the required column "${c}".`, sheet, row: null, column: c });
    }
  }
  if (t.extraRows) {
    warnings.push({ code: "W_EXTRA_EVENT_ROWS", message: `Sheet "${sheet}" has ${t.extraRows} extra event row(s); only row ${r.row} is used.`, sheet, row: t.rows[1].row, column: null });
  }
  if (t.columns.includes("event_id") && !idHint) {
    errors.push({ code: "E_MISSING_COLUMN", message: `Sheet "${sheet}" row ${r.row}: event_id is blank.`, sheet, row: r.row, column: "event_id" });
  }

  let capacity: number | null = null;
  if (t.columns.includes("venue_capacity")) {
    const n = parsePositiveNumber(v.venue_capacity);
    if (n === null || !Number.isInteger(n) || n > MAX_CAPACITY) {
      errors.push({
        code: "E_BAD_CAPACITY",
        message: `Sheet "${sheet}" row ${r.row}: venue_capacity "${cleanString(v.venue_capacity)}" must be a whole number between 1 and ${MAX_CAPACITY}.`,
        sheet,
        row: r.row,
        column: "venue_capacity",
      });
    } else capacity = n;
  }

  let gap: number | null = null;
  let windowM: number | null = null;
  for (const c of ["reminder_gap_minutes", "rsvp_window_minutes"] as const) {
    if (!t.columns.includes(c)) continue;
    const n = parsePositiveNumber(v[c]);
    if (n === null || n > MAX_WINDOW_MINUTES) {
      errors.push({ code: "E_BAD_WINDOW", message: `Sheet "${sheet}" row ${r.row}: ${c} "${cleanString(v[c])}" must be a positive number of minutes.`, sheet, row: r.row, column: c });
    } else if (c === "reminder_gap_minutes") gap = n;
    else windowM = n;
  }
  if (gap !== null && windowM !== null && gap >= windowM) {
    errors.push({
      code: "E_REMINDER_GTE_WINDOW",
      message: `Sheet "${sheet}" row ${r.row}: reminder_gap_minutes (${gap}) must be less than rsvp_window_minutes (${windowM}), or no reminder can be sent before the window closes.`,
      sheet,
      row: r.row,
      column: "reminder_gap_minutes",
    });
  }

  if (t.columns.includes("host_email") && !hostHint) {
    errors.push({
      code: "E_BAD_HOST_EMAIL",
      message: `Sheet "${sheet}" row ${r.row}: host_email "${cleanString(v.host_email)}" is ${isBlank(v.host_email) ? "blank" : "not a valid email address"}.`,
      sheet,
      row: r.row,
      column: "host_email",
    });
  }

  if (errors.length > before) return { event: null, idHint, hostHint };
  return {
    event: {
      event_id: idHint!,
      event_name: cleanString(v.event_name) || idHint!,
      venue_capacity: capacity!,
      host_email: hostHint!,
      reminder_gap_minutes: gap!,
      rsvp_window_minutes: windowM!,
    },
    idHint,
    hostHint,
  };
}

function validateGuests(t: Table, errors: Issue[], warnings: Issue[]): Guest[] {
  const sheet = t.sheet;
  if (t.columns.length === 0 && t.rows.length === 0) {
    errors.push({ code: "E_EMPTY_GUESTS", message: `Sheet "${sheet}" is empty.`, sheet, row: null, column: null });
    return [];
  }
  if (!t.columns.includes("name") && (t.columns.includes("first_name") || t.columns.includes("last_name"))) {
    t.columns.push("name");
    for (const r of t.rows) if (isBlank(r.values.name)) r.values.name = [cleanString(r.values.first_name), cleanString(r.values.last_name)].filter(Boolean).join(" ");
  }
  const missing = REQUIRED_GUEST.filter((c) => !t.columns.includes(c));
  for (const c of missing) errors.push({ code: "E_MISSING_COLUMN", message: `Sheet "${sheet}" is missing the required column "${c}".`, sheet, row: null, column: c });
  if (t.rows.length > MAX_GUEST_ROWS) {
    errors.push({ code: "E_TOO_MANY_ROWS", message: `Sheet "${sheet}" has ${t.rows.length} guest rows; the limit is ${MAX_GUEST_ROWS}.`, sheet, row: null, column: null });
    return [];
  }
  if (missing.length) return [];
  if (t.rows.length === 0) {
    errors.push({ code: "E_EMPTY_GUESTS", message: `Sheet "${sheet}" has headers but no guest rows.`, sheet, row: null, column: null });
    return [];
  }
  const hasVip = t.columns.includes("vip");
  if (!hasVip) warnings.push({ code: "W_VIP_UNPARSED", message: `Sheet "${sheet}" has no vip column; every guest is treated as non-VIP.`, sheet, row: null, column: "vip" });

  const guests: Guest[] = [];
  const ids = new Map<string, number>();
  const emails = new Map<string, number>();
  for (const r of t.rows) {
    const v = r.values;
    if (Object.keys(v).length === 0) {
      warnings.push({ code: "W_MISSING_GUEST_ID", message: `Sheet "${sheet}" row ${r.row} is not an object/record and was skipped.`, sheet, row: r.row, column: "guest_id" });
      continue;
    }
    const id = cleanString(v.guest_id);
    if (!id) {
      warnings.push({ code: "W_MISSING_GUEST_ID", message: `Sheet "${sheet}" row ${r.row}: guest_id is blank; row skipped.`, sheet, row: r.row, column: "guest_id" });
      continue;
    }
    const idKey = id.toUpperCase();
    if (ids.has(idKey)) {
      warnings.push({ code: "W_DUPLICATE_ID", message: `Sheet "${sheet}" row ${r.row}: guest_id ${id} already used on row ${ids.get(idKey)}; row skipped.`, sheet, row: r.row, column: "guest_id", guest_id: id });
      continue;
    }
    const email = normalizeEmail(v.email);
    const invitable = isValidEmail(email);
    if (!invitable) {
      warnings.push({
        code: "W_BAD_EMAIL",
        message: `Sheet "${sheet}" row ${r.row}: email "${cleanString(v.email)}" for ${id} is ${email ? "invalid" : "blank"}; the guest is listed as NO_REPLY but cannot be emailed.`,
        sheet,
        row: r.row,
        column: "email",
        guest_id: id,
      });
    } else if (emails.has(email)) {
      warnings.push({ code: "W_DUPLICATE_EMAIL", message: `Sheet "${sheet}" row ${r.row}: email ${email} already used on row ${emails.get(email)}; row skipped.`, sheet, row: r.row, column: "email", guest_id: id });
      continue;
    }
    let name = cleanString(v.name);
    if (!name) {
      name = invitable ? email.split("@")[0] : id;
      warnings.push({ code: "W_MISSING_NAME", message: `Sheet "${sheet}" row ${r.row}: name is blank for ${id}; using "${name}".`, sheet, row: r.row, column: "name", guest_id: id });
    }
    let vip = false;
    if (hasVip) {
      const p = parseVip(v.vip);
      vip = p.value;
      if (!p.parsed) warnings.push({ code: "W_VIP_UNPARSED", message: `Sheet "${sheet}" row ${r.row}: vip value "${cleanString(v.vip)}" not recognised; treated as No.`, sheet, row: r.row, column: "vip", guest_id: id });
    }
    ids.set(idKey, r.row);
    if (invitable) emails.set(email, r.row);
    guests.push({ guest_id: id, name, email: invitable ? email : cleanString(v.email), vip, row: r.row, order: guests.length, invitable });
  }
  if (!guests.some((g) => g.invitable !== false)) {
    errors.push({ code: "E_EMPTY_GUESTS", message: `Sheet "${sheet}" has no usable guest rows (all ${t.rows.length} were skipped - see warnings).`, sheet, row: null, column: null });
  }
  return guests;
}

export function validate(parsed: Parsed): Validated {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  if (!parsed.guests && !parsed.event) {
    errors.push({ code: "E_MISSING_SHEET", message: 'No "Guests" sheet found (need columns guest_id, name, email, vip).', sheet: "Guests", row: null, column: null });
    errors.push({ code: "E_MISSING_SHEET", message: 'No "Event" sheet found (need columns event_id, event_name, venue_capacity, host_email, reminder_gap_minutes, rsvp_window_minutes).', sheet: "Event", row: null, column: null });
    return { event: null, eventIdHint: null, hostEmailHint: null, guests: [], errors, warnings };
  }
  if (!parsed.guests) errors.push({ code: "E_MISSING_SHEET", message: 'No "Guests" sheet found (need columns guest_id, name, email, vip).', sheet: "Guests", row: null, column: null });
  if (!parsed.event) errors.push({ code: "E_MISSING_SHEET", message: 'No "Event" sheet found (need columns event_id, event_name, venue_capacity, host_email, reminder_gap_minutes, rsvp_window_minutes).', sheet: "Event", row: null, column: null });

  let ev: ReturnType<typeof validateEvent> = { event: null, idHint: null, hostHint: null };
  if (parsed.event) ev = validateEvent(parsed.event, errors, warnings);
  const guests = parsed.guests ? validateGuests(parsed.guests, errors, warnings) : [];
  return { event: errors.length ? null : ev.event, eventIdHint: ev.idHint, hostEmailHint: ev.hostHint, guests: errors.length ? [] : guests, errors, warnings };
}

/** Normalise the optional replies[] array. Never throws. */
export function normalizeReplies(raw: unknown[] | null | undefined): ReplyInput[] {
  if (!Array.isArray(raw)) return [];
  const out: ReplyInput[] = [];
  raw.forEach((item, index) => {
    if (typeof item === "string") {
      out.push({ guest_id: null, email: null, text: item, at_minute: 1, index });
      return;
    }
    if (!item || typeof item !== "object") return;
    const r = aliasRecord(item as Record<string, unknown>, "reply");
    const text = r.text === null || r.text === undefined ? "" : String(r.text);
    const atText = cleanString(r.at_minute).match(/^-?\d+(\.\d+)?/);
    let at = typeof r.at_minute === "number" ? r.at_minute : atText ? Number(atText[0]) : NaN;
    if (isBlank(r.at_minute) || !Number.isFinite(at)) at = 1;
    if (at < 0) at = 0;
    out.push({
      guest_id: isBlank(r.guest_id) ? null : cleanString(r.guest_id),
      email: isBlank(r.email) ? null : normalizeEmail(r.email),
      text,
      at_minute: at,
      index,
    });
  });
  return out;
}
