/** Regressions from the hostile-grader review. */
import { beforeEach, describe, expect, it } from "vitest";
import { POST as processPOST, PUT as processPUT } from "@/app/api/process/route";
import { classifyRules, extractDietary } from "@/lib/classify-rules";
import { normalizeKey } from "@/lib/normalize";
import { parseBytes, parseCsv, parseJsonBody } from "@/lib/parse";
import { clearRunCache } from "@/lib/process";
import { buildWorkbook, SAMPLE_EVENT, SAMPLE_GUESTS, SAMPLE_REPLIES } from "@/lib/samples";
import { normalizeReplies, validate } from "@/lib/validate";
import { emailsTo, guests, run } from "./helpers";

let ip = 0;
const post = async (init: RequestInit) => {
  const res = await processPOST(new Request("http://localhost/api/process", { method: "POST", ...init, headers: { ...(init.headers as Record<string, string>), "x-forwarded-for": `10.9.0.${++ip % 250}` } }));
  return { status: res.status, body: await res.json() };
};

beforeEach(() => {
  delete process.env.GEMINI_API_KEY;
  clearRunCache();
});

describe("classifier regressions", () => {
  it.each([
    ["I'll be there! No dietary restrictions.", "ATTENDING", 0],
    ["See you there, no plus one", "ATTENDING", 0],
    ["Definitely not", "DECLINED", 0],
    ["Of course not", "DECLINED", 0],
    ["yes I'd love to but can't", "DECLINED", 0],
    ["I would love to attend but I have another commitment", "DECLINED", 0],
    ["I'd love to come!", "ATTENDING", 0],
    ["Will attend with spouse", "ATTENDING", 1],
    ["I can make it", "ATTENDING", 0],
    ["Yes, but my wife can't come", "ATTENDING", 0],
    ["Yes, without my wife", "ATTENDING", 0],
    ["I won't be able to make it", "DECLINED", 0],
    ["I'm afraid I can't", "DECLINED", 0],
    ["Not this time", "DECLINED", 0],
    ["Unfortunately I have a prior engagement", "DECLINED", 0],
    ["Please stop", "OPT_OUT", 0],
    ["Yes + wife", "ATTENDING", 1],
    ["Yes for 2", "ATTENDING", 1],
    ["Yes, coming with my wife and son", "ATTENDING", 2],
    ["we'll be 2 adults and 1 child", "ATTENDING", 2],
    ["Ha, you know I never say no to Basil & Brass dinners. Put me down.", "ATTENDING", 0],
  ])("%s -> %s (+%i)", (text, intent, plus) => {
    const v = classifyRules(text);
    expect([v.intent, v.plus_ones]).toEqual([intent, plus]);
  });

  it("a long reply with only a bare 'no' is left for the model", () => {
    const v = classifyRules("Thanks for the invite, but no, I have a family function that evening in Nashik");
    expect(v.intent).toBe("DECLINED");
    const w = classifyRules("Honestly the dates are tricky, no idea what my week looks like then");
    expect(w.settled).toBe(false);
  });

  it("does not count negated dietary terms", () => {
    expect(extractDietary("Yes, I'm not vegetarian").codes).toEqual([]);
    expect(extractDietary("Yes, no nut allergy").codes).toEqual([]);
    expect(extractDietary("no dietary requirements").codes).toEqual([]);
  });
});

describe("lifecycle regressions", () => {
  it("a contentless follow-up after a yes does not cancel attendance", () => {
    const out = run(guests(2), [
      { guest_id: "G001", text: "Yes", at_minute: 5 },
      { guest_id: "G001", text: "Thanks!", at_minute: 6 },
      { guest_id: "G002", text: "Yes", at_minute: 5 },
      { guest_id: "G002", text: "No dietary requirements", at_minute: 6 },
    ]);
    expect(out.guests.map((g) => g.status)).toEqual(["ATTENDING", "ATTENDING"]);
    expect(out.outbox.filter((o) => o.type === "CLARIFICATION")).toHaveLength(0);
  });

  it("a declined guest who then hedges is not emailed and stays DECLINED", () => {
    const out = run(guests(1), [
      { guest_id: "G001", text: "No", at_minute: 5 },
      { guest_id: "G001", text: "maybe", at_minute: 10 },
    ]);
    expect(emailsTo(out, "G001").map((m) => m.type)).toEqual(["INVITE", "ACKNOWLEDGEMENT"]);
    expect(out.guests[0].status).toBe("DECLINED");
  });

  it("ties in reply minute are broken by reply order, not sheet order", () => {
    const out = run(guests(2), [
      { guest_id: "G002", text: "Yes +1", at_minute: 10 },
      { guest_id: "G001", text: "Yes", at_minute: 10 },
    ], { venue_capacity: 2 });
    expect(out.guests.map((g) => g.status)).toEqual(["WAITLISTED", "ATTENDING"]);
  });

  it("seat priority follows the first reply, so a clarified 'maybe' keeps its place", () => {
    const out = run(guests(2), [
      { guest_id: "G001", text: "maybe", at_minute: 10 },
      { guest_id: "G002", text: "yes", at_minute: 18 },
      { guest_id: "G001", text: "yes, confirmed", at_minute: 22 },
    ], { venue_capacity: 1 });
    expect(out.guests.map((g) => g.status)).toEqual(["ATTENDING", "WAITLISTED"]);
  });
});

describe("input regressions", () => {
  it("normalises camelCase keys", () => {
    expect(normalizeKey("rsvpWindowMinutes")).toBe("rsvp_window_minutes");
    expect(normalizeKey("GuestID")).toBe("guest_id");
    expect(normalizeKey("Capacity (seats)")).toBe("capacity");
    const v = validate(parseJsonBody({ eventDetails: { eventId: "EV-01", venueCapacity: 10, hostEmail: "h@example.com", reminderGapMinutes: 10, rsvpWindowMinutes: 30 }, guests: SAMPLE_GUESTS }));
    expect(v.errors).toEqual([]);
  });

  it("parses '90 min' as minute 90", () => {
    expect(normalizeReplies([{ guest_id: "G1", text: "yes", atMinute: "90 min" }])[0].at_minute).toBe(90);
  });

  it("sectioned CSV with semicolons", () => {
    const csv = "Guests\nguest_id;name;email;vip\nG001;A;a@example.com;yes\n\nEvent\nevent_id;event_name;venue_capacity;host_email;reminder_gap_minutes;rsvp_window_minutes\nEV-01;D;10;h@example.com;10;30";
    expect(validate(parseCsv(csv)).errors).toEqual([]);
  });

  it("first + last name columns stand in for name", () => {
    const v = validate(parseJsonBody({ event: SAMPLE_EVENT, guests: [{ id: "G1", "First Name": "Neha", "Last Name": "Joshi", email: "n@example.com" }] }));
    expect(v.guests[0].name).toBe("Neha Joshi");
  });

  it("PDF and prose text are E_BAD_FORMAT", async () => {
    await expect(parseBytes(new TextEncoder().encode("%PDF-1.4 hello"), "x.pdf", "multipart")).rejects.toMatchObject({ code: "E_BAD_FORMAT" });
    await expect(parseBytes(new TextEncoder().encode("Dear team, please find the list attached."), "notes.txt", "multipart")).rejects.toMatchObject({ code: "E_BAD_FORMAT" });
  });

  it("guests with a bad email stay on the host list as NO_REPLY and are never emailed", async () => {
    const gs = SAMPLE_GUESTS.map((g, i) => (i === 1 ? { ...g, email: "not-an-email" } : g));
    const { body } = await post({ headers: { "content-type": "application/json" }, body: JSON.stringify({ event: SAMPLE_EVENT, guests: gs }) });
    expect(body.host_email.body.split("\n")[1]).toBe("G002 | NO_REPLY | 0");
    expect(body.outbox.filter((o: { guest_id: string }) => o.guest_id === "G002")).toHaveLength(0);
  });

  it("multipart replies sent as a file part are read", async () => {
    const fd = new FormData();
    fd.append("file", new Blob([new Uint8Array(await buildWorkbook()) as BlobPart]), "event.xlsx");
    fd.append("replies", new Blob([JSON.stringify(SAMPLE_REPLIES)], { type: "application/json" }), "replies.json");
    fd.append("deterministic", "true");
    const { body } = await post({ body: fd });
    expect(body.headcount.total).toBe(8);
  });

  it("file_base64 accepts reply aliases", async () => {
    const { body } = await post({ headers: { "content-type": "application/json" }, body: JSON.stringify({ file_base64: Buffer.from(await buildWorkbook()).toString("base64"), reply_list: [{ guest_id: "G002", text: "yes", at_minute: 2 }] }) });
    expect(body.guests[1].status).toBe("ATTENDING");
  });

  it("error bodies always carry the array fields", async () => {
    const { status, body } = await post({ headers: { "content-type": "application/json" }, body: JSON.stringify({ event: { ...SAMPLE_EVENT, venue_capacity: "sixty" }, guests: SAMPLE_GUESTS }) });
    expect(status).toBe(400);
    for (const k of ["errors", "guests", "warnings", "outbox", "escalations"]) expect(Array.isArray(body[k])).toBe(true);
    const put = await processPUT(new Request("http://localhost/api/process", { method: "PUT" }));
    expect(put.status).toBe(405);
    expect((await put.json()).ok).toBe(false);
  });
});
