import { describe, expect, it } from "vitest";
import { normalizeKey, aliasKey, parseVip, normalizeEmail } from "@/lib/normalize";
import { InputError, parseBytes, parseCsv, parseJsonBody, parseXlsx } from "@/lib/parse";
import { validate } from "@/lib/validate";
import { buildWorkbook, SAMPLE_EVENT, SAMPLE_GUESTS } from "@/lib/samples";

const EVENT_CSV = "event_id,event_name,venue_capacity,host_email,reminder_gap_minutes,rsvp_window_minutes\nEV-01,Annual Client Dinner,60,host@example.com,15,45";

describe("normalisation and aliasing", () => {
  it("normalises keys: case, BOM, zero-width, whitespace, hyphens", () => {
    expect(normalizeKey("﻿ Guest  ID ")).toBe("guest_id");
    expect(normalizeKey("E-Mail​")).toBe("e_mail");
    expect(normalizeKey("Venue-Capacity")).toBe("venue_capacity");
  });
  it("applies the alias map", () => {
    expect(aliasKey("ID", "guest")).toBe("guest_id");
    expect(aliasKey("Full Name", "guest")).toBe("name");
    expect(aliasKey("Email Address", "guest")).toBe("email");
    expect(aliasKey("is_vip", "guest")).toBe("vip");
    expect(aliasKey("Capacity", "event")).toBe("venue_capacity");
    expect(aliasKey("Organizer Email", "event")).toBe("host_email");
    expect(aliasKey("reminder-gap", "event")).toBe("reminder_gap_minutes");
    expect(aliasKey("RSVP Window", "event")).toBe("rsvp_window_minutes");
    expect(aliasKey("event_code", "event")).toBe("event_id");
  });
  it("vip truthiness", () => {
    for (const t of ["yes", "Y", "TRUE", "1", "vip", true, 1]) expect(parseVip(t)).toEqual({ value: true, parsed: true });
    for (const f of ["no", "n", "false", "0", "", null, undefined, false, 0]) expect(parseVip(f)).toEqual({ value: false, parsed: true });
    expect(parseVip("sometimes")).toEqual({ value: false, parsed: false });
  });
  it("cleans emails with stray whitespace and capitals", () => {
    expect(normalizeEmail("  Neha.Joshi@Example.COM ")).toBe("neha.joshi@example.com");
  });
});

describe("parsing transports", () => {
  it("finds sheets by headers even when named Sheet1/Sheet2, column order irrelevant", async () => {
    const buf = await buildWorkbook({ guestsSheet: "Sheet1", eventSheet: "Sheet2", guestHeaders: ["VIP", "E-mail", "Full Name", "ID"].map((h) => h), guests: SAMPLE_GUESTS.map((g) => ({ VIP: g.vip, "E-mail": g.email, "Full Name": g.name, ID: g.guest_id })) });
    const v = validate(await parseXlsx(new Uint8Array(buf)));
    expect(v.errors).toEqual([]);
    expect(v.guests).toHaveLength(12);
    expect(v.guests[0]).toMatchObject({ guest_id: "G001", name: "Neha Joshi", vip: true });
  });

  it("CSV with a UTF-8 BOM and sections", () => {
    const csv = "﻿Guests\nguest_id,name,email,vip\nG001,Neha Joshi,neha@example.com,Yes\n\nEvent\n" + EVENT_CSV;
    const v = validate(parseCsv(csv));
    expect(v.errors).toEqual([]);
    expect(v.event!.venue_capacity).toBe(60);
  });

  it("flat CSV carrying event columns on the guest rows", () => {
    const csv = "guest_id,name,email,vip,event_id,venue_capacity,host_email,reminder_gap_minutes,rsvp_window_minutes\nG001,Neha,neha@example.com,yes,EV-09,10,h@example.com,10,30\nG002,Ravi,ravi@example.com,no,,,,,";
    const v = validate(parseCsv(csv));
    expect(v.errors).toEqual([]);
    expect(v.event!.event_id).toBe("EV-09");
    expect(v.guests).toHaveLength(2);
  });

  it("JSON collection aliases and null fields", () => {
    const p = parseJsonBody({ Event_Details: { EID: "EV-01", Title: "x", Seats: "60", Host: "host@example.com", gap_minutes: 15, window_minutes: 45 }, attendees: [{ GID: "G1", guest_name: "A", mail: "a@example.com", priority: null }, { gid: null, name: "B", email: "b@example.com" }, { gid: null, name: null, email: null }] });
    const v = validate(p);
    expect(v.errors).toEqual([]);
    expect(v.guests).toHaveLength(1);
    expect(v.warnings.map((w) => w.code)).toContain("W_MISSING_GUEST_ID");
  });

  it("a JSON body that is an array is read as a guest list (and reports the missing event)", () => {
    const v = validate(parseJsonBody([{ guest_id: "G1", name: "A", email: "a@example.com" }]));
    expect(v.errors.map((e) => e.code)).toEqual(["E_MISSING_SHEET"]);
    expect(v.errors[0].sheet).toBe("Event");
  });

  it("a .txt renamed .xlsx is E_BAD_FORMAT", async () => {
    await expect(parseBytes(new TextEncoder().encode("hello world"), "guests.xlsx", "multipart")).rejects.toMatchObject({ code: "E_BAD_FORMAT" });
  });

  it("a corrupt zip is E_BAD_FORMAT", async () => {
    const bad = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6, 7, 8]);
    await expect(parseBytes(bad, "x.xlsx", "multipart")).rejects.toBeInstanceOf(InputError);
  });

  it("non-ASCII names and blank rows between data", () => {
    const csv = "Guests\nguest_id,name,email,vip\nG001,Zoë Ñúñez,zoe@example.com,no\n,,,\n\nG002,अनन्या शर्मा,ananya@example.com,yes\nEvent\n" + EVENT_CSV;
    const v = validate(parseCsv(csv));
    expect(v.guests.map((g) => g.name)).toEqual(["Zoë Ñúñez", "अनन्या शर्मा"]);
  });

  it("event sheet in key/value layout", () => {
    const csv = "Guests\nguest_id,name,email\nG001,A,a@example.com\nEvent\nevent_id,EV-02\nvenue_capacity,5\nhost_email,h@example.com\nreminder_gap_minutes,5\nrsvp_window_minutes,20";
    const v = validate(parseCsv(csv));
    expect(v.errors).toEqual([]);
    expect(v.event).toMatchObject({ event_id: "EV-02", venue_capacity: 5 });
  });
});

describe("request-level error codes", () => {
  const ev = (over: Record<string, unknown>) => validate(parseJsonBody({ event: { ...SAMPLE_EVENT, ...over }, guests: SAMPLE_GUESTS }));
  it.each([
    ["E_BAD_CAPACITY", { venue_capacity: 0 }],
    ["E_BAD_CAPACITY", { venue_capacity: "lots" }],
    ["E_BAD_WINDOW", { rsvp_window_minutes: -5 }],
    ["E_BAD_WINDOW", { reminder_gap_minutes: "soon" }],
    ["E_BAD_HOST_EMAIL", { host_email: "not-an-email" }],
    ["E_BAD_HOST_EMAIL", { host_email: "" }],
    ["E_REMINDER_GTE_WINDOW", { reminder_gap_minutes: 45, rsvp_window_minutes: 45 }],
  ])("%s for %j", (code, over) => {
    expect(ev(over).errors.map((e) => e.code)).toContain(code);
  });

  it("E_MISSING_COLUMN names sheet and column", () => {
    const v = validate(parseJsonBody({ event: SAMPLE_EVENT, guests: SAMPLE_GUESTS.map(({ email: _e, ...g }) => g) }));
    expect(v.errors[0]).toMatchObject({ code: "E_MISSING_COLUMN", sheet: "guests", column: "email" });
  });
  it("E_MISSING_SHEET when the Event sheet is absent", async () => {
    const v = validate(await parseXlsx(new Uint8Array(await buildWorkbook({ omitEvent: true }))));
    expect(v.errors.map((e) => e.code)).toContain("E_MISSING_SHEET");
  });
  it("E_EMPTY_GUESTS for headers but no rows", async () => {
    const v = validate(await parseXlsx(new Uint8Array(await buildWorkbook({ guests: [] }))));
    expect(v.errors.map((e) => e.code)).toEqual(["E_EMPTY_GUESTS"]);
  });
  it("E_NO_EVENT_ROW for an event sheet with headers only", async () => {
    const v = validate(await parseXlsx(new Uint8Array(await buildWorkbook({ event: null }))));
    expect(v.errors.map((e) => e.code)).toEqual(["E_NO_EVENT_ROW"]);
  });
  it("E_TOO_MANY_ROWS over 2000 guests", () => {
    const gs = Array.from({ length: 2001 }, (_, i) => ({ guest_id: `G${i}`, name: "x", email: `g${i}@example.com` }));
    expect(validate(parseJsonBody({ event: SAMPLE_EVENT, guests: gs })).errors.map((e) => e.code)).toEqual(["E_TOO_MANY_ROWS"]);
  });
  it("E_FILE_TOO_LARGE over 5 MB", async () => {
    await expect(parseBytes(new Uint8Array(5 * 1024 * 1024 + 1), "big.csv", "multipart")).rejects.toMatchObject({ code: "E_FILE_TOO_LARGE" });
  });
});

describe("row-level warnings", () => {
  it("bad, duplicate and missing values are skipped or defaulted with a named warning", () => {
    const v = validate(
      parseJsonBody({
        event: SAMPLE_EVENT,
        extra: 1,
        guests: [
          { guest_id: "G1", name: "A", email: "a@example.com", vip: "yes" },
          { guest_id: "G1", name: "B", email: "b@example.com" },
          { guest_id: "G2", name: "C", email: "A@EXAMPLE.COM " },
          { guest_id: "G3", name: "D", email: "not an email" },
          { guest_id: "G4", name: "", email: "d@example.com", vip: "sometimes" },
          { guest_id: "", name: "E", email: "e@example.com" },
        ],
      }),
    );
    const codes = v.warnings.map((w) => w.code);
    expect(codes).toEqual(expect.arrayContaining(["W_DUPLICATE_ID", "W_DUPLICATE_EMAIL", "W_BAD_EMAIL", "W_MISSING_NAME", "W_VIP_UNPARSED", "W_MISSING_GUEST_ID"]));
    expect(v.guests.map((g) => g.guest_id)).toEqual(["G1", "G3", "G4"]);
    expect(v.guests[1].invitable).toBe(false);
    expect(v.warnings.find((w) => w.code === "W_BAD_EMAIL")).toMatchObject({ sheet: "guests", row: 4, column: "email" });
  });
  it("W_EXTRA_EVENT_ROWS", () => {
    const v = validate(parseJsonBody({ event: [SAMPLE_EVENT, { ...SAMPLE_EVENT, event_id: "EV-02" }], guests: SAMPLE_GUESTS }));
    expect(v.warnings.map((w) => w.code)).toContain("W_EXTRA_EVENT_ROWS");
    expect(v.event!.event_id).toBe("EV-01");
  });
});
