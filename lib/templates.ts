/**
 * Every email the system sends. Subjects and the host emails are built by code only -
 * the model never touches them, so their format is byte-stable.
 */
import { DIETARY_CODES, type Copy, type DietaryCount, type EventInfo, type GuestResult, type Issue } from "./types";

export const subjectPrefix = (eventId: string | null | undefined) => `[${eventId && eventId.trim() ? eventId.trim() : "UNKNOWN"}]`;

export const subjects = {
  invite: (e: EventInfo) => `${subjectPrefix(e.event_id)} You're invited: ${e.event_name}`,
  reminder: (e: EventInfo, n: number) => `${subjectPrefix(e.event_id)} Reminder ${n}: please RSVP for ${e.event_name}`,
  clarification: (e: EventInfo) => `${subjectPrefix(e.event_id)} Quick question about your RSVP for ${e.event_name}`,
  waitlist: (e: EventInfo) => `${subjectPrefix(e.event_id)} You're on the waitlist for ${e.event_name}`,
  escalation: (e: EventInfo, guestId: string) => `${subjectPrefix(e.event_id)} ESCALATION [${guestId}]`,
  headcount: (e: EventInfo) => `${subjectPrefix(e.event_id)} Final headcount`,
  ack: (e: EventInfo) => `${subjectPrefix(e.event_id)} Re: your RSVP for ${e.event_name}`,
  confirmation: (e: EventInfo) => `${subjectPrefix(e.event_id)} Your seat is confirmed: ${e.event_name}`,
  error: (eventId: string | null) => `${subjectPrefix(eventId)} Cannot process guest list`,
};

/** Default guest-facing copy. Placeholders: {name} {event_name} {window_minutes} {reminder_number} */
export const DEFAULT_COPY: Copy = {
  invite:
    "Dear {name},\n\nYou are warmly invited to {event_name}, hosted by Basil & Brass.\n\nPlease reply to this email in your own words: tell us whether you can attend, whether you are bringing anyone, and any dietary requirements (for example vegetarian, Jain, vegan, gluten-free or allergies).",
  reminder:
    "Dear {name},\n\nThis is a friendly reminder that we have not yet received your RSVP for {event_name}. A simple reply saying whether you can come, and how many guests you are bringing, is all we need.",
  clarification:
    "Dear {name},\n\nThank you for your reply about {event_name}. We want to get your seat right, so could you confirm plainly whether you will attend?",
  waitlist:
    "Dear {name},\n\nThank you for confirming you would like to attend {event_name}. The venue is now at capacity, so we cannot confirm a seat for you right now.",
};

export function fill(tpl: string, vars: Record<string, string | number>): string {
  return tpl.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

const SIGN_OFF = "\n\nWarm regards,\nThe Basil & Brass events team";

export function inviteBody(copy: Copy, e: EventInfo, name: string): string {
  return (
    fill(copy.invite, { name, event_name: e.event_name, window_minutes: e.rsvp_window_minutes }) +
    `\n\nPlease reply within ${e.rsvp_window_minutes} minutes so we can confirm numbers with the venue.` +
    SIGN_OFF
  );
}

export function reminderBody(copy: Copy, e: EventInfo, name: string, n: number, minutesLeft: number): string {
  return (
    fill(copy.reminder, { name, event_name: e.event_name, reminder_number: n, window_minutes: e.rsvp_window_minutes }) +
    `\n\nThis is reminder ${n} of 2. RSVPs close in ${minutesLeft} minutes.` +
    SIGN_OFF
  );
}

export function clarificationBody(copy: Copy, e: EventInfo, name: string, quoted: string): string {
  const q = quoted.trim() ? `\n\nYou wrote: "${quoted.trim().slice(0, 300)}"` : "";
  return (
    fill(copy.clarification, { name, event_name: e.event_name }) +
    q +
    "\n\nPlease reply with YES or NO, the number of guests you are bringing (0 if none), and any dietary requirements. This is the only follow-up we will send; if we do not hear back we will record you as not attending." +
    SIGN_OFF
  );
}

export function waitlistBody(copy: Copy, e: EventInfo, name: string, position: number, total: number, partySize: number): string {
  return (
    fill(copy.waitlist, { name, event_name: e.event_name }) +
    `\n\nYou are on the WAITLIST. Your position: ${position} of ${total} (party of ${partySize}). You do not currently have a confirmed seat. If a seat for your party becomes free we will contact you; otherwise please plan accordingly.` +
    SIGN_OFF
  );
}

const dietLine = (d: string[]) => (d.length ? ` Dietary needs noted: ${d.map((x) => x.replace(/_/g, " ").toLowerCase()).join(", ")}.` : "");

export function ackAttendingBody(e: EventInfo, name: string, partySize: number, dietary: string[]): string {
  return (
    `Dear ${name},\n\nThank you - we have noted that you will attend ${e.event_name} as a party of ${partySize}.${dietLine(dietary)}` +
    `\n\nSeats are allocated when RSVPs close (VIP guests first, then in the order replies arrived). We will email you then to confirm your seat. If anything changes, just reply to this email.` +
    SIGN_OFF
  );
}

export function ackDeclinedBody(e: EventInfo, name: string): string {
  return `Dear ${name},\n\nThank you for letting us know you cannot attend ${e.event_name}. We have recorded your reply and will not send you any further reminders. You will be missed.` + SIGN_OFF;
}

export function lateReplyBody(e: EventInfo, name: string): string {
  return (
    `Dear ${name},\n\nThank you for your reply about ${e.event_name}. RSVPs for this event have already closed, so we could not include it in the final headcount. We have passed your reply on to the host, who will contact you directly if a place can be arranged.` +
    SIGN_OFF
  );
}

export function confirmationBody(e: EventInfo, name: string, partySize: number, dietary: string[]): string {
  return `Dear ${name},\n\nYour seat at ${e.event_name} is confirmed for a party of ${partySize}.${dietLine(dietary)}\n\nWe look forward to welcoming you.` + SIGN_OFF;
}

export function escalationBody(e: EventInfo, g: { guest_id: string; name: string; email: string }): string {
  return [
    `VIP guest ${g.name} (${g.guest_id}, ${g.email}) did not reply to the invitation for ${e.event_name} (${e.event_id}).`,
    "",
    `They were sent the invitation and every scheduled reminder, but no reply arrived before the RSVP window closed at minute ${e.rsvp_window_minutes}.`,
    "",
    `${g.guest_id} is NOT included in the final headcount and has status NO_REPLY.`,
    "",
    "Please decide how to handle this VIP: contact them personally, hold a seat for them, or confirm they are not attending.",
  ].join("\n");
}

/** THE graded host email. Exact shape, built by code only. */
export function headcountBody(guests: Pick<GuestResult, "guest_id" | "status" | "counted">[], dietary: DietaryCount[]): string {
  const lines = guests.map((g) => `${g.guest_id} | ${g.status} | ${g.counted}`);
  const total = guests.reduce((s, g) => s + g.counted, 0);
  const diet = dietary.filter((d) => d.count > 0 && d.code !== "NONE");
  const ordered = DIETARY_CODES.flatMap((c) => diet.filter((d) => d.code === c));
  const dietBlock = ordered.length ? ["Dietary requirements:", ...ordered.map((d) => `${d.code} | ${d.count}`)] : ["Dietary requirements: none recorded"];
  return [...lines, "", `Total headcount (including plus-ones): ${total}`, "", ...dietBlock].join("\n");
}

export function errorBody(errors: Issue[]): string {
  const lines = errors.map((e) => {
    const where = [`sheet ${e.sheet ?? "-"}`, `row ${e.row ?? "-"}`, `column ${e.column ?? "-"}`].join(", ");
    return `${e.code} | ${where} | ${e.message}`;
  });
  return [
    "The guest list could not be processed, so no guest has been emailed.",
    "",
    "Problems found:",
    ...lines,
    "",
    "Fix these in the workbook and upload it again.",
  ].join("\n");
}

/** RFC 5322 message for the .eml export. */
export function toEml(to: string, subject: string, body: string, date = new Date()): string {
  const enc = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);
  return [
    `From: Basil & Brass RSVP <rsvp@basil-and-brass.example>`,
    `To: ${to}`,
    `Subject: ${enc(subject)}`,
    `Date: ${date.toUTCString()}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset=UTF-8`,
    `Content-Transfer-Encoding: 8bit`,
    "",
    body.replace(/\r?\n/g, "\r\n"),
    "",
  ].join("\r\n");
}
