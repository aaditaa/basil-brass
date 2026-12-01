import { describe, expect, it } from "vitest";
import { reminderSchedule } from "@/lib/lifecycle";
import { allocateSeats } from "@/lib/seating";
import { EV, emailsTo, guests, run } from "./helpers";

describe("clock and reminders", () => {
  it("sends invites at minute 0 to every guest", () => {
    const out = run(guests(4), []);
    const inv = out.outbox.filter((o) => o.type === "INVITE");
    expect(inv).toHaveLength(4);
    expect(inv.every((o) => o.at_minute === 0)).toBe(true);
    expect(out.timeline[0]).toMatchObject({ at_minute: 0, event: "INVITES_SENT", count: 4 });
  });

  it("caps reminders at two in total, ever", () => {
    expect(reminderSchedule(5, 1000)).toEqual([5, 10]);
    const out = run(guests(3), [], { reminder_gap_minutes: 5, rsvp_window_minutes: 1000 });
    for (const g of out.guests) expect(g.reminders_sent).toBe(2);
    expect(out.outbox.filter((o) => o.type === "REMINDER")).toHaveLength(6);
  });

  it("sends no reminder at or after the window closes", () => {
    expect(reminderSchedule(15, 30)).toEqual([15]); // 30 == window -> not sent
    expect(reminderSchedule(20, 30)).toEqual([20]);
    const out = run(guests(2), [], { reminder_gap_minutes: 15, rsvp_window_minutes: 30 });
    expect(out.outbox.filter((o) => o.type === "REMINDER").every((o) => o.at_minute < 30)).toBe(true);
    expect(out.guests[0].reminders_sent).toBe(1);
    expect(out.timeline.some((t) => t.event === "REMINDER_2_NOT_SENT")).toBe(true);
  });

  it("does not remind a guest who replied before the reminder minute", () => {
    const out = run(guests(2), [{ guest_id: "G001", text: "yes", at_minute: 15 }]);
    expect(out.guests[0].reminders_sent).toBe(0);
    expect(out.guests[1].reminders_sent).toBe(2);
  });

  it("is a pure function of its input", () => {
    const a = run(guests(5, ["G002"]), [{ guest_id: "G001", text: "maybe", at_minute: 3 }]);
    const b = run(guests(5, ["G002"]), [{ guest_id: "G001", text: "maybe", at_minute: 3 }]);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe("reply rules", () => {
  it("a declined guest gets the one revert to their decline and is never emailed again", () => {
    const out = run(guests(1), [{ guest_id: "G001", text: "Sorry, can't make it", at_minute: 2 }]);
    const mails = emailsTo(out, "G001");
    expect(mails.map((m) => m.type)).toEqual(["INVITE", "ACKNOWLEDGEMENT"]);
    expect(mails[1].at_minute).toBe(2);
    expect(out.guests[0].status).toBe("DECLINED");
  });

  it("honours opt-out for good, even when later waitlisted or asked", () => {
    const out = run(
      guests(2),
      [
        { guest_id: "G001", text: "please stop emailing me", at_minute: 1 },
        { guest_id: "G001", text: "maybe", at_minute: 5 },
      ],
      {},
    );
    expect(emailsTo(out, "G001").map((m) => m.type)).toEqual(["INVITE"]);
    expect(out.guests[0].opted_out).toBe(true);
    expect(out.guests[0].status).toBe("DECLINED");
  });

  it("sends exactly one clarification, on receipt", () => {
    const out = run(guests(1), [
      { guest_id: "G001", text: "maybe", at_minute: 4 },
      { guest_id: "G001", text: "not sure yet", at_minute: 9 },
      { guest_id: "G001", text: "depends", at_minute: 12 },
    ]);
    const cl = out.outbox.filter((o) => o.type === "CLARIFICATION");
    expect(cl).toHaveLength(1);
    expect(cl[0].at_minute).toBe(4);
  });

  it("counts unclear-twice as not attending", () => {
    const out = run(guests(1), [
      { guest_id: "G001", text: "maybe", at_minute: 4 },
      { guest_id: "G001", text: "probably", at_minute: 9 },
    ]);
    expect(out.guests[0].status).toBe("DECLINED");
    expect(out.guests[0].counted).toBe(0);
  });

  it("counts unclear with no follow-up as not attending", () => {
    const out = run(guests(1), [{ guest_id: "G001", text: "let me check", at_minute: 4 }]);
    expect(out.guests[0].status).toBe("DECLINED");
    expect(out.guests[0].clarification_sent).toBe(true);
  });

  it("an unclear reply resolved by the clarification counts", () => {
    const out = run(guests(1), [
      { guest_id: "G001", text: "maybe", at_minute: 4 },
      { guest_id: "G001", text: "Yes, confirmed, +1", at_minute: 20 },
    ]);
    expect(out.guests[0]).toMatchObject({ status: "ATTENDING", party_size: 2, counted: 2 });
  });

  it("records late replies but does not change the headcount", () => {
    const out = run(guests(1), [{ guest_id: "G001", text: "yes", at_minute: 50 }]);
    expect(out.guests[0].status).toBe("NO_REPLY");
    expect(out.headcount.total).toBe(0);
    expect(out.warnings.some((w) => w.code === "W_LATE_REPLY")).toBe(true);
    expect(out.guests[0].replies[0].late).toBe(true);
  });

  it("logs unknown senders and ignores them", () => {
    const out = run(guests(1), [{ guest_id: "G999", text: "yes", at_minute: 3 }]);
    expect(out.warnings.map((w) => w.code)).toContain("W_UNKNOWN_SENDER");
    expect(out.headcount.total).toBe(0);
  });

  it("guest who declines then replies again: latest in-window reply wins; no reminders after the decline", () => {
    const out = run(guests(1), [
      { guest_id: "G001", text: "no", at_minute: 2 },
      { guest_id: "G001", text: "Actually yes, I can come!", at_minute: 30 },
    ]);
    expect(out.guests[0].status).toBe("ATTENDING");
    expect(emailsTo(out, "G001").map((m) => m.type)).toEqual(["INVITE", "ACKNOWLEDGEMENT", "ACKNOWLEDGEMENT", "CONFIRMATION"]);
  });

  it("empty-string reply gets the one clarification", () => {
    const out = run(guests(1), [{ guest_id: "G001", text: "", at_minute: 2 }]);
    expect(out.outbox.filter((o) => o.type === "CLARIFICATION")).toHaveLength(1);
    expect(out.guests[0].status).toBe("DECLINED");
  });
});

describe("seating", () => {
  it("party size is 1 + plus_ones and counts against capacity", () => {
    const out = run(guests(2), [
      { guest_id: "G001", text: "yes, bringing my wife", at_minute: 1 },
      { guest_id: "G002", text: "yes +2", at_minute: 2 },
    ]);
    expect(out.guests.map((g) => g.counted)).toEqual([2, 3]);
    expect(out.headcount.total).toBe(5);
  });

  it("strict priority: first party that does not fit and everyone after it is waitlisted", () => {
    const r = allocateSeats(
      [
        { guest_id: "A", vip: false, party_size: 3, attending_since: 1, order: 0 },
        { guest_id: "B", vip: false, party_size: 3, attending_since: 2, order: 1 },
        { guest_id: "C", vip: false, party_size: 1, attending_since: 3, order: 2 },
      ],
      5,
      "strict",
    );
    expect(r.seated).toEqual(["A"]);
    expect(r.waitlist).toEqual(["B", "C"]);
    const f = allocateSeats(
      [
        { guest_id: "A", vip: false, party_size: 3, attending_since: 1, order: 0 },
        { guest_id: "B", vip: false, party_size: 3, attending_since: 2, order: 1 },
        { guest_id: "C", vip: false, party_size: 1, attending_since: 3, order: 2 },
      ],
      5,
      "fill",
    );
    expect(f.seated).toEqual(["A", "C"]);
  });

  it("VIPs are seated first regardless of reply time", () => {
    const out = run(
      guests(3, ["G003"]),
      [
        { guest_id: "G001", text: "yes", at_minute: 1 },
        { guest_id: "G002", text: "yes", at_minute: 2 },
        { guest_id: "G003", text: "yes", at_minute: 40 },
      ],
      { venue_capacity: 2 },
    );
    expect(out.guests.find((g) => g.guest_id === "G003")!.status).toBe("ATTENDING");
    expect(out.guests.find((g) => g.guest_id === "G002")!.status).toBe("WAITLISTED");
  });

  it("never splits a party; waitlisted guests are told plainly with their position", () => {
    const out = run(guests(2), [
      { guest_id: "G001", text: "yes", at_minute: 1 },
      { guest_id: "G002", text: "yes, the two of us", at_minute: 2 },
    ], { venue_capacity: 2 });
    expect(out.guests[1]).toMatchObject({ status: "WAITLISTED", counted: 0, waitlist_position: 1 });
    const wl = out.outbox.find((o) => o.type === "WAITLIST")!;
    expect(wl.body).toMatch(/You are on the WAITLIST\. Your position: 1 of 1/);
    expect(out.warnings.map((w) => w.code)).toContain("W_CAPACITY_EXCEEDED");
  });

  it("capacity 1 against 50 guests seats exactly one", () => {
    const gs = guests(50);
    const out = run(gs, gs.map((g, i) => ({ guest_id: g.guest_id, text: "yes", at_minute: 1 + (i % 40) })), { venue_capacity: 1 });
    expect(out.headcount.total).toBe(1);
    expect(out.headcount.waitlisted).toBe(49);
  });

  it("one guest bringing 8 takes 9 seats", () => {
    const out = run(guests(1), [{ guest_id: "G001", text: "Yes, bringing 8 colleagues", at_minute: 1 }]);
    expect(out.guests[0]).toMatchObject({ party_size: 9, plus_ones: 8, counted: 9 });
  });

  it("clamps plus-ones above 10 with a warning", () => {
    const out = run(guests(1), [{ guest_id: "G001", text: "yes +25", at_minute: 1 }]);
    expect(out.guests[0].plus_ones).toBe(10);
    expect(out.warnings.map((w) => w.code)).toContain("W_PLUS_ONES_CLAMPED");
  });
});

describe("VIP escalation", () => {
  it("an unreplied VIP is NO_REPLY, not counted, and escalated at close", () => {
    const out = run(guests(4, ["G004"]), [{ guest_id: "G001", text: "yes", at_minute: 3 }]);
    const g4 = out.guests.find((g) => g.guest_id === "G004")!;
    expect(g4).toMatchObject({ status: "NO_REPLY", counted: 0 });
    expect(out.escalations).toHaveLength(1);
    expect(out.escalations[0].subject).toBe("[EV-01] ESCALATION [G004]");
    expect(out.escalations[0].body).toMatch(/NOT included in the final headcount/);
    const esc = out.outbox.find((o) => o.type === "ESCALATION")!;
    expect(esc.at_minute).toBe(EV.rsvp_window_minutes);
    expect(esc.to).toBe("host@example.com");
  });

  it("every subject in the outbox starts with the event id", () => {
    const out = run(guests(4, ["G004"]), [
      { guest_id: "G001", text: "maybe", at_minute: 3 },
      { guest_id: "G002", text: "yes +1", at_minute: 3 },
    ], { venue_capacity: 1 });
    expect(out.outbox.length).toBeGreaterThan(5);
    for (const o of out.outbox) expect(o.subject.startsWith("[EV-01] ")).toBe(true);
  });
});
