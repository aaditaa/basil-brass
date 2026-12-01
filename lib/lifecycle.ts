/**
 * The RSVP window on a simulated clock. A pure function of its input: the same
 * guests + replies + verdicts always give the same timeline, outbox and headcount.
 *
 *   minute 0          invite to every guest
 *   minute gap        reminder 1 to anyone who has not replied   (only if gap < window)
 *   minute 2 x gap    reminder 2 to anyone who still has not     (only if 2*gap < window)
 *   minute window     close: seat, waitlist, escalate, report
 */
import { MAX_PLUS_ONES } from "./classify-rules";
import { allocateSeats, type SeatRequest } from "./seating";
import {
  DEFAULT_COPY,
  ackAttendingBody,
  ackDeclinedBody,
  clarificationBody,
  confirmationBody,
  lateReplyBody,
  escalationBody,
  headcountBody,
  inviteBody,
  reminderBody,
  subjects,
  waitlistBody,
} from "./templates";
import type {
  Copy,
  DietaryCode,
  DietaryCount,
  EventInfo,
  Guest,
  GuestResult,
  Headcount,
  Intent,
  Issue,
  OutboxEmail,
  ReplyInput,
  SeatingPolicy,
  TimelineEntry,
  Verdict,
} from "./types";

export const MAX_REMINDERS = 2;

type State = "PENDING" | "ATTENDING" | "DECLINED" | "AWAITING_CLARIFICATION" | "UNRESOLVED";

interface GuestState {
  g: Guest;
  state: State;
  replied: boolean;
  firstReplyMinute: number | null;
  firstSeq: number | null;
  everDeclined: boolean;
  attendingSince: number | null;
  plusOnes: number;
  dietary: DietaryCode[];
  dietaryRaw: string[];
  remindersSent: number;
  clarificationSent: boolean;
  optedOut: boolean;
  lastVerdict: Verdict | null;
  lastText: string | null;
  replies: GuestResult["replies"];
  note: string | null;
  reverts: number;
  lateAcked: boolean;
}

export interface LifecycleInput {
  event: EventInfo;
  guests: Guest[];
  replies: ReplyInput[];
  /** verdict per reply index */
  verdicts: Map<number, Verdict>;
  copy?: Copy;
  policy?: SeatingPolicy;
  /** real-clock cutoff: only events at or before this minute happen (default: the whole window) */
  until?: number;
  /** reply to every guest reply (default true) */
  reverts?: boolean;
  /** seat confirmation to seated guests at close (default true) */
  confirmations?: boolean;
}

export interface LifecycleOutput {
  guests: GuestResult[];
  outbox: OutboxEmail[];
  timeline: TimelineEntry[];
  warnings: Issue[];
  escalations: { guest_id: string; to: string; subject: string; body: string }[];
  host_email: { to: string; subject: string; body: string };
  headcount: Headcount;
  dietary: DietaryCount[];
  /** false while the real-clock window is still open */
  closed: boolean;
}

/** Most reverts one guest can trigger - stops loops with auto-responders. */
export const MAX_REVERTS_PER_GUEST = 4;

/** Reminder minutes that fall strictly before the window closes, capped at two. */
export function reminderSchedule(gap: number, window: number): number[] {
  const out: number[] = [];
  for (let k = 1; k <= MAX_REMINDERS; k++) if (k * gap < window) out.push(k * gap);
  return out;
}

export function runLifecycle(input: LifecycleInput): LifecycleOutput {
  const { event, guests, verdicts } = input;
  const copy = input.copy ?? DEFAULT_COPY;
  const policy = input.policy ?? "strict";
  const W = event.rsvp_window_minutes;
  const until = input.until ?? Infinity;
  const reverts = input.reverts !== false;
  const confirmations = input.confirmations !== false;
  const outbox: OutboxEmail[] = [];
  const timeline: TimelineEntry[] = [];
  const warnings: Issue[] = [];
  let seq = 0;

  const states = new Map<string, GuestState>();
  const byId = new Map<string, GuestState>();
  const byEmail = new Map<string, GuestState>();
  for (const g of guests) {
    const s: GuestState = {
      g,
      state: "PENDING",
      replied: false,
      firstReplyMinute: null,
      firstSeq: null,
      everDeclined: false,
      attendingSince: null,
      plusOnes: 0,
      dietary: [],
      dietaryRaw: [],
      remindersSent: 0,
      clarificationSent: false,
      optedOut: false,
      lastVerdict: null,
      lastText: null,
      replies: [],
      note: null,
      reverts: 0,
      lateAcked: false,
    };
    states.set(g.guest_id, s);
    byId.set(g.guest_id.toUpperCase(), s);
    byEmail.set(g.email.toLowerCase(), s);
  }

  const send = (e: Omit<OutboxEmail, "id" | "status"> & { key: string }) => {
    outbox.push({ ...e, id: `m${String(++seq).padStart(4, "0")}`, status: "PENDING_APPROVAL" });
  };

  /* ---- minute 0: invites ---- */
  let replySeq = 0;
  const canEmail = (s: GuestState) => s.g.invitable !== false && !s.optedOut && !s.everDeclined;
  const revert = (s: GuestState, r: ReplyInput, body: string, detail: string) => {
    if (!reverts || s.g.invitable === false || s.optedOut || s.reverts >= MAX_REVERTS_PER_GUEST) return;
    s.reverts++;
    send({
      key: `ACK:${r.id ?? `r${r.index}`}`,
      at_minute: r.at_minute,
      to: s.g.email,
      guest_id: s.g.guest_id,
      type: "ACKNOWLEDGEMENT",
      subject: subjects.ack(event),
      body,
      in_reply_to: r.id,
    });
    timeline.push({ at_minute: r.at_minute, event: "REVERT_SENT", guest_id: s.g.guest_id, detail });
  };
  for (const s of states.values()) {
    if (s.g.invitable === false) continue;
    send({ key: `INVITE:${s.g.guest_id}`, at_minute: 0, to: s.g.email, guest_id: s.g.guest_id, type: "INVITE", subject: subjects.invite(event), body: inviteBody(copy, event, s.g.name) });
  }
  timeline.push({ at_minute: 0, event: "INVITES_SENT", count: [...states.values()].filter((s) => s.g.invitable !== false).length });

  const sorted = [...input.replies].sort((a, b) => a.at_minute - b.at_minute || a.index - b.index);
  let ri = 0;

  const resolve = (r: ReplyInput): GuestState | null => {
    if (r.guest_id) {
      const s = byId.get(r.guest_id.toUpperCase());
      if (s) return s;
    }
    if (r.email) {
      const s = byEmail.get(r.email.toLowerCase());
      if (s) return s;
    }
    return null;
  };

  const handleReply = (r: ReplyInput) => {
    const s = resolve(r);
    if (!s) {
      warnings.push({
        code: "W_UNKNOWN_SENDER",
        message: `Reply at minute ${r.at_minute} from ${r.guest_id ?? r.email ?? "an unidentified sender"} does not match any guest; ignored.`,
        sheet: "replies",
        row: r.index + 1,
        column: r.guest_id ? "guest_id" : "email",
        guest_id: r.guest_id ?? null,
      });
      timeline.push({ at_minute: r.at_minute, event: "UNKNOWN_SENDER", detail: r.guest_id ?? r.email ?? "unknown" });
      return;
    }
    const v = verdicts.get(r.index) ?? {
      intent: "UNCLEAR" as Intent,
      plus_ones: 0,
      dietary: [],
      dietary_raw: [],
      confidence: 0,
      rationale: "No verdict.",
      classified_by: "rules" as const,
      settled: false,
    };
    const late = r.at_minute > W;
    s.replies.push({ at_minute: r.at_minute, text: r.text, intent: v.intent, late, classified_by: v.classified_by });

    if (late) {
      warnings.push({
        code: "W_LATE_REPLY",
        message: `${s.g.guest_id} replied at minute ${r.at_minute}, after the window closed at minute ${W}; recorded but not counted.`,
        sheet: "replies",
        row: r.index + 1,
        column: "at_minute",
        guest_id: s.g.guest_id,
      });
      timeline.push({ at_minute: r.at_minute, event: "LATE_REPLY", guest_id: s.g.guest_id, detail: v.intent });
      if (!s.lateAcked && v.intent !== "OPT_OUT" && !(v.intent === "UNCLEAR" && !v.hedge && r.text.trim() !== "")) {
        s.lateAcked = true;
        revert(s, r, lateReplyBody(event, s.g.name), "late reply");
      }
      return;
    }

    // "thanks!", "noted", "no dietary requirements" after a clear answer do not undo that answer
    if (v.intent === "UNCLEAR" && !v.hedge && (s.state === "ATTENDING" || s.state === "DECLINED")) {
      if (s.state === "ATTENDING" && v.dietary.some((d) => d !== "NONE")) {
        s.dietary = [...new Set([...s.dietary, ...v.dietary])];
        s.dietaryRaw = [...new Set([...s.dietaryRaw, ...v.dietary_raw])];
        timeline.push({ at_minute: r.at_minute, event: "DIETARY_UPDATED", guest_id: s.g.guest_id });
        revert(s, r, ackAttendingBody(event, s.g.name, 1 + s.plusOnes, s.dietary), "dietary update noted");
      } else timeline.push({ at_minute: r.at_minute, event: "REPLY_ACKNOWLEDGED", guest_id: s.g.guest_id, detail: "no change to an earlier clear answer" });
      return;
    }
    if (!s.replied) {
      s.firstReplyMinute = r.at_minute;
      s.firstSeq = replySeq;
    }
    replySeq++;
    s.replied = true;
    s.lastVerdict = v;
    s.lastText = r.text;
    timeline.push({ at_minute: r.at_minute, event: "REPLY_RECEIVED", guest_id: s.g.guest_id, detail: `${v.intent} (${v.classified_by}, ${v.confidence.toFixed(2)})` });

    switch (v.intent) {
      case "OPT_OUT":
        s.optedOut = true;
        s.everDeclined = true;
        s.state = "DECLINED";
        s.attendingSince = null;
        s.plusOnes = 0;
        s.note = "Opted out of all further email.";
        timeline.push({ at_minute: r.at_minute, event: "OPTED_OUT", guest_id: s.g.guest_id });
        break;
      case "DECLINED": {
        const already = s.state === "DECLINED";
        s.state = "DECLINED";
        s.attendingSince = null;
        s.plusOnes = 0;
        s.note = null;
        // the one revert to the decline itself; after it the guest is never emailed again
        if (!already && !s.everDeclined) revert(s, r, ackDeclinedBody(event, s.g.name), "decline acknowledged");
        s.everDeclined = true;
        break;
      }
      case "ATTENDING": {
        const before = `${s.state}|${s.plusOnes}|${s.dietary.join(",")}`;
        if (s.state !== "ATTENDING") s.attendingSince = r.at_minute;
        s.state = "ATTENDING";
        s.everDeclined = false; // changed their mind: back on the guest list
        let p = Math.max(0, Math.round(v.plus_ones || 0));
        if (p > MAX_PLUS_ONES || v.clamped) {
          warnings.push({
            code: "W_PLUS_ONES_CLAMPED",
            message: `${s.g.guest_id} asked for ${v.clamped && p <= MAX_PLUS_ONES ? "more than " + MAX_PLUS_ONES : p} plus-ones; clamped to ${MAX_PLUS_ONES}.`,
            sheet: "replies",
            row: r.index + 1,
            column: "text",
            guest_id: s.g.guest_id,
          });
          p = Math.min(p, MAX_PLUS_ONES);
        }
        s.plusOnes = p;
        if (v.dietary.length) {
          s.dietary = [...new Set([...s.dietary, ...v.dietary])];
          s.dietaryRaw = [...new Set([...s.dietaryRaw, ...v.dietary_raw])];
        }
        s.note = null;
        // revert only when something changed, so an auto-responder cannot start a loop
        if (before !== `${s.state}|${s.plusOnes}|${s.dietary.join(",")}`) revert(s, r, ackAttendingBody(event, s.g.name, 1 + s.plusOnes, s.dietary), "attendance noted");
        break;
      }
      case "UNCLEAR": {
        if (s.state === "ATTENDING" && v.dietary.length && v.dietary.some((d) => d !== "NONE")) {
          s.dietary = [...new Set([...s.dietary, ...v.dietary])];
          s.dietaryRaw = [...new Set([...s.dietaryRaw, ...v.dietary_raw])];
          timeline.push({ at_minute: r.at_minute, event: "DIETARY_UPDATED", guest_id: s.g.guest_id });
          revert(s, r, ackAttendingBody(event, s.g.name, 1 + s.plusOnes, s.dietary), "dietary update noted");
          break;
        }
        if (s.state === "DECLINED") {
          // a guest who declined is never emailed again; a hedge does not reopen the question
          s.note = "Declined earlier; a later non-committal reply does not change that.";
          timeline.push({ at_minute: r.at_minute, event: "STILL_DECLINED", guest_id: s.g.guest_id });
          break;
        }
        s.attendingSince = null;
        s.plusOnes = 0;
        if (s.clarificationSent) {
          s.state = "UNRESOLVED";
          s.note = "Still unclear after the one clarifying email; counted as not attending.";
          timeline.push({ at_minute: r.at_minute, event: "STILL_UNCLEAR", guest_id: s.g.guest_id });
        } else if (!canEmail(s) || r.at_minute >= W) {
          s.state = "UNRESOLVED";
          s.note = !canEmail(s) ? "Unclear reply from a guest who cannot be emailed; counted as not attending." : "Unclear reply at window close; no time to clarify, counted as not attending.";
        } else {
          s.state = "AWAITING_CLARIFICATION";
          s.clarificationSent = true;
          s.note = "Clarifying email sent.";
          send({
            key: `CLARIFICATION:${s.g.guest_id}`,
            in_reply_to: r.id,
            at_minute: r.at_minute,
            to: s.g.email,
            guest_id: s.g.guest_id,
            type: "CLARIFICATION",
            subject: subjects.clarification(event),
            body: clarificationBody(copy, event, s.g.name, r.text),
          });
          timeline.push({ at_minute: r.at_minute, event: "CLARIFICATION_SENT", guest_id: s.g.guest_id });
        }
        break;
      }
    }
  };

  const drainUntil = (minute: number) => {
    while (ri < sorted.length && sorted[ri].at_minute <= minute) handleReply(sorted[ri++]);
  };

  /* ---- reminders ---- */
  const schedule = reminderSchedule(event.reminder_gap_minutes, W);
  schedule.forEach((m, i) => {
    if (m > until) return;
    drainUntil(m);
    const n = i + 1;
    let count = 0;
    for (const s of states.values()) {
      if (s.replied || !canEmail(s) || s.remindersSent >= MAX_REMINDERS) continue;
      s.remindersSent++;
      count++;
      send({
        key: `REMINDER${n}:${s.g.guest_id}`,
        at_minute: m,
        to: s.g.email,
        guest_id: s.g.guest_id,
        type: "REMINDER",
        reminder_number: n,
        subject: subjects.reminder(event, n),
        body: reminderBody(copy, event, s.g.name, n, W - m),
      });
    }
    timeline.push({ at_minute: m, event: `REMINDER_${n}_SENT`, count });
  });
  for (let n = schedule.length + 1; n <= MAX_REMINDERS; n++) {
    timeline.push({ at_minute: n * event.reminder_gap_minutes, event: `REMINDER_${n}_NOT_SENT`, count: 0, detail: `minute ${n * event.reminder_gap_minutes} is at or after window close (${W})` });
  }

  /* ---- still open on the real clock: provisional view, no close emails ---- */
  if (until < W) {
    drainUntil(until);
    const prov = finalizeSeating({ event, policy, rows: [...states.values()].map((s) => toResult(s)) });
    const provisional = prov.guests.map((g) => (g.status === "NO_REPLY" ? g : { ...g, note: g.note ?? "Provisional until the RSVP window closes." }));
    timeline.sort((a, b) => a.at_minute - b.at_minute);
    return { guests: provisional, outbox, timeline, warnings, escalations: [], host_email: prov.host_email, headcount: prov.headcount, dietary: prov.dietary, closed: false };
  }

  /* ---- close ---- */
  drainUntil(W);
  timeline.push({ at_minute: W, event: "WINDOW_CLOSED" });

  const fin = finalizeSeating({
    event,
    policy,
    rows: [...states.values()].map((s) => toResult(s)),
  });

  for (const w of fin.warnings) warnings.push(w);
  timeline.push({ at_minute: W, event: "SEATS_ALLOCATED", count: fin.headcount.seats_used, detail: `${fin.headcount.attending} parties seated, ${fin.headcount.waitlisted} waitlisted` });

  // waitlist emails
  const waitlisted = fin.guests.filter((g) => g.status === "WAITLISTED").sort((a, b) => (a.waitlist_position ?? 0) - (b.waitlist_position ?? 0));
  let wlSent = 0;
  for (const g of waitlisted) {
    const st = states.get(g.guest_id);
    if (g.opted_out || (st && !canEmail(st))) continue;
    wlSent++;
    send({
      key: `WAITLIST:${g.guest_id}`,
      at_minute: W,
      to: g.email,
      guest_id: g.guest_id,
      type: "WAITLIST",
      subject: subjects.waitlist(event),
      body: waitlistBody(copy, event, g.name, g.waitlist_position ?? 0, waitlisted.length, g.party_size),
    });
  }
  if (waitlisted.length) timeline.push({ at_minute: W, event: "WAITLIST_NOTIFIED", count: wlSent });

  // seat confirmations
  if (confirmations) {
    let conf = 0;
    for (const g of fin.guests) {
      const st = states.get(g.guest_id);
      if (g.status !== "ATTENDING" || !st || !canEmail(st)) continue;
      conf++;
      send({ key: `CONFIRMATION:${g.guest_id}`, at_minute: W, to: g.email, guest_id: g.guest_id, type: "CONFIRMATION", subject: subjects.confirmation(event), body: confirmationBody(event, g.name, g.party_size, g.dietary) });
    }
    if (conf) timeline.push({ at_minute: W, event: "SEATS_CONFIRMED", count: conf });
  }

  // escalations
  for (const e of fin.escalations) {
    send({ key: `ESCALATION:${e.guest_id}`, at_minute: W, to: e.to, guest_id: e.guest_id, type: "ESCALATION", subject: e.subject, body: e.body });
    timeline.push({ at_minute: W, event: "ESCALATION_SENT", guest_id: e.guest_id });
  }

  send({ key: "HEADCOUNT", at_minute: W, to: event.host_email, guest_id: null, type: "HEADCOUNT", subject: fin.host_email.subject, body: fin.host_email.body });
  timeline.push({ at_minute: W, event: "HOST_REPORT_SENT", count: fin.headcount.total });

  // late replies, after close (on the real clock only those received so far)
  while (ri < sorted.length && sorted[ri].at_minute <= until) handleReply(sorted[ri++]);

  // keep late replies visible on the guest record
  const lateMap = new Map<string, GuestResult["replies"]>();
  for (const s of states.values()) lateMap.set(s.g.guest_id, s.replies);
  const guestsOut = fin.guests.map((g) => ({ ...g, replies: lateMap.get(g.guest_id) ?? g.replies }));

  timeline.sort((a, b) => a.at_minute - b.at_minute);
  return { guests: guestsOut, outbox, timeline, warnings, escalations: fin.escalations, host_email: fin.host_email, headcount: fin.headcount, dietary: fin.dietary, closed: true };

  function toResult(s: GuestState): GuestResult {
    const requested = s.state === "ATTENDING";
    return {
      guest_id: s.g.guest_id,
      name: s.g.name,
      email: s.g.email,
      vip: s.g.vip,
      status: s.replied ? (requested ? "ATTENDING" : "DECLINED") : "NO_REPLY",
      party_size: requested ? 1 + s.plusOnes : 0,
      plus_ones: requested ? s.plusOnes : 0,
      counted: 0,
      dietary: requested ? s.dietary : [],
      dietary_raw: requested ? s.dietaryRaw : [],
      replied_at_minute: s.firstReplyMinute,
      reply_seq: s.firstSeq,
      invited: s.g.invitable !== false,
      attending_since_minute: requested ? s.attendingSince : null,
      requested_attendance: requested,
      reminders_sent: s.remindersSent,
      clarification_sent: s.clarificationSent,
      opted_out: s.optedOut,
      classified_by: s.lastVerdict?.classified_by ?? null,
      confidence: s.lastVerdict ? Math.round(s.lastVerdict.confidence * 100) / 100 : null,
      last_reply: s.lastText,
      waitlist_position: null,
      note: s.note ?? (s.replied ? null : "No reply before the window closed."),
      replies: s.replies,
    };
  }
}

/**
 * Seats, statuses, dietary counts, escalations and the host email from per-guest
 * requests. Pure and browser-safe - the capacity slider calls this directly.
 */
export function finalizeSeating(input: { event: EventInfo; rows: GuestResult[]; policy: SeatingPolicy }): {
  guests: GuestResult[];
  headcount: Headcount;
  dietary: DietaryCount[];
  escalations: { guest_id: string; to: string; subject: string; body: string }[];
  host_email: { to: string; subject: string; body: string };
  warnings: Issue[];
} {
  const { event, policy } = input;
  const warnings: Issue[] = [];
  const reqs: SeatRequest[] = input.rows
    .map((g, i) => ({ g, i }))
    .filter(({ g }) => g.requested_attendance)
    .map(({ g, i }) => ({ guest_id: g.guest_id, vip: g.vip, party_size: Math.max(1, g.party_size), attending_since: g.replied_at_minute ?? g.attending_since_minute ?? 0, seq: g.reply_seq ?? i, order: i }));
  const seat = allocateSeats(reqs, event.venue_capacity, policy);
  const seated = new Set(seat.seated);
  const wlPos = new Map(seat.waitlist.map((id, i) => [id, i + 1]));

  const guests: GuestResult[] = input.rows.map((g) => {
    if (!g.requested_attendance) {
      return { ...g, status: g.status === "NO_REPLY" ? "NO_REPLY" : "DECLINED", counted: 0, waitlist_position: null };
    }
    if (seated.has(g.guest_id)) return { ...g, status: "ATTENDING", counted: g.party_size, waitlist_position: null };
    return { ...g, status: "WAITLISTED", counted: 0, waitlist_position: wlPos.get(g.guest_id) ?? null, note: `Waitlisted at position ${wlPos.get(g.guest_id)}: party of ${g.party_size} did not fit in the seats remaining.` };
  });

  if (seat.waitlist.length) {
    const biggest = reqs.filter((r) => r.party_size > event.venue_capacity).map((r) => r.guest_id);
    warnings.push({
      code: "W_CAPACITY_EXCEEDED",
      message: `Attending parties asked for ${seat.seats_requested} seats against a capacity of ${event.venue_capacity}; ${seat.waitlist.length} part${seat.waitlist.length === 1 ? "y" : "ies"} waitlisted (${policy} priority order).${biggest.length ? ` Party larger than the whole venue: ${biggest.join(", ")}.` : ""}`,
      sheet: "Event",
      row: null,
      column: "venue_capacity",
    });
  }

  const dietMap = new Map<DietaryCode, DietaryCount>();
  for (const g of guests) {
    if (g.status !== "ATTENDING") continue;
    for (const code of new Set(g.dietary)) {
      if (code === "NONE") continue;
      const d = dietMap.get(code) ?? { code, count: 0, raw: [] };
      d.count++;
      d.raw.push(...g.dietary_raw.filter((r) => !d.raw.includes(r)));
      dietMap.set(code, d);
    }
  }
  const order = ["VEGETARIAN", "VEGAN", "JAIN", "GLUTEN_FREE", "NUT_ALLERGY", "HALAL", "NO_BEEF", "NO_PORK", "OTHER"];
  const dietary = [...dietMap.values()].sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code));

  const total = guests.reduce((s, g) => s + g.counted, 0);
  const headcount: Headcount = {
    total,
    attending: guests.filter((g) => g.status === "ATTENDING").length,
    declined: guests.filter((g) => g.status === "DECLINED").length,
    waitlisted: guests.filter((g) => g.status === "WAITLISTED").length,
    no_reply: guests.filter((g) => g.status === "NO_REPLY").length,
    capacity: event.venue_capacity,
    seats_used: total,
    seats_free: Math.max(0, event.venue_capacity - total),
  };

  const escalations = guests
    .filter((g) => g.vip && g.status === "NO_REPLY")
    .map((g) => ({ guest_id: g.guest_id, to: event.host_email, subject: subjects.escalation(event, g.guest_id), body: escalationBody(event, g) }));

  const host_email = { to: event.host_email, subject: subjects.headcount(event), body: headcountBody(guests, dietary) };
  return { guests, headcount, dietary, escalations, host_email, warnings };
}
