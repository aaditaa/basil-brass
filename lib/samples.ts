/** Sample event data + ExcelJS workbook builder, shared by /api/sample, tests, scripts. */
import ExcelJS from "exceljs";

export const SAMPLE_EVENT = {
  event_id: "EV-01",
  event_name: "Annual Client Dinner",
  venue_capacity: 60,
  host_email: "host@example.com",
  reminder_gap_minutes: 15,
  rsvp_window_minutes: 45,
};

export const SAMPLE_GUESTS = [
  { guest_id: "G001", name: "Neha Joshi", email: "neha.joshi@example.com", vip: "Yes" },
  { guest_id: "G002", name: "Rohan Mehta", email: "rohan.mehta@example.com", vip: "No" },
  { guest_id: "G003", name: "Ananya Kulkarni", email: "ananya.kulkarni@example.com", vip: "No" },
  { guest_id: "G004", name: "Vikram Deshpande", email: "vikram.deshpande@example.com", vip: "Yes" },
  { guest_id: "G005", name: "Priya Nair", email: "priya.nair@example.com", vip: "No" },
  { guest_id: "G006", name: "Arjun Patil", email: "arjun.patil@example.com", vip: "No" },
  { guest_id: "G007", name: "Sneha Iyer", email: "sneha.iyer@example.com", vip: "No" },
  { guest_id: "G008", name: "Karan Shah", email: "karan.shah@example.com", vip: "Yes" },
  { guest_id: "G009", name: "Meera Gokhale", email: "meera.gokhale@example.com", vip: "No" },
  { guest_id: "G010", name: "Aditya Rao", email: "aditya.rao@example.com", vip: "No" },
  { guest_id: "G011", name: "Ishita Bhatt", email: "ishita.bhatt@example.com", vip: "No" },
  { guest_id: "G012", name: "Siddharth Kale", email: "siddharth.kale@example.com", vip: "No" },
];

/** Shows every path: plus-ones, dietary, decline, one clarification that resolves, one that does not, opt-out, Hinglish, a silent VIP, a late reply. */
export const SAMPLE_REPLIES = [
  { guest_id: "G001", text: "Yes, bringing my wife, she's vegetarian", at_minute: 7 },
  { guest_id: "G002", text: "Sorry, can't make it - travelling that week.", at_minute: 3 },
  { guest_id: "G003", text: "maybe", at_minute: 10 },
  { guest_id: "G003", text: "Yes, confirmed. Just me, Jain food please.", at_minute: 22 },
  { guest_id: "G005", text: "Please stop emailing me", at_minute: 5 },
  { guest_id: "G006", text: "haan aa raha hoon, 2 log", at_minute: 18 },
  { guest_id: "G007", text: "Let me check my calendar", at_minute: 20 },
  { guest_id: "G007", text: "still not sure, depends on work", at_minute: 38 },
  { guest_id: "G008", text: "Count me in. Gluten free please.", at_minute: 2 },
  { guest_id: "G009", text: "Yes! Me and my husband, no beef for us.", at_minute: 33 },
  { guest_id: "G011", text: "Yes please, sorry for the delay", at_minute: 52 },
  { guest_id: "G012", text: "Nahi aa paunga, sorry", at_minute: 16 },
];

export interface WorkbookSpec {
  guestsSheet?: string;
  eventSheet?: string;
  guestHeaders?: string[];
  eventHeaders?: string[];
  guests?: Record<string, unknown>[];
  event?: Record<string, unknown> | null;
  extraEventRows?: Record<string, unknown>[];
  omitEvent?: boolean;
  omitGuests?: boolean;
}

export async function buildWorkbook(spec: WorkbookSpec = {}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Basil & Brass RSVP";
  const gh = spec.guestHeaders ?? ["guest_id", "name", "email", "vip"];
  const eh = spec.eventHeaders ?? ["event_id", "event_name", "venue_capacity", "host_email", "reminder_gap_minutes", "rsvp_window_minutes"];
  if (!spec.omitGuests) {
    const gs = wb.addWorksheet(spec.guestsSheet ?? "Guests");
    gs.addRow(gh);
    for (const g of spec.guests ?? SAMPLE_GUESTS) gs.addRow(gh.map((h) => (g as Record<string, unknown>)[h] ?? null));
    gs.getRow(1).font = { bold: true };
    gs.columns.forEach((c) => (c.width = 28));
  }
  if (spec.omitEvent) {
    const out = await wb.xlsx.writeBuffer();
    return Buffer.from(out as ArrayBuffer);
  }
  const es = wb.addWorksheet(spec.eventSheet ?? "Event");
  es.addRow(eh);
  const ev = spec.event === undefined ? SAMPLE_EVENT : spec.event;
  if (ev) es.addRow(eh.map((h) => (ev as Record<string, unknown>)[h] ?? null));
  for (const r of spec.extraEventRows ?? []) es.addRow(eh.map((h) => r[h] ?? null));
  es.getRow(1).font = { bold: true };
  es.columns.forEach((c) => (c.width = 24));
  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

export function sampleBody() {
  return { event: SAMPLE_EVENT, guests: SAMPLE_GUESTS, replies: SAMPLE_REPLIES, deterministic: false };
}
