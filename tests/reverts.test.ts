import { describe, expect, it } from "vitest";
import { emailsTo, guests, run } from "./helpers";
import { runLifecycle } from "@/lib/lifecycle";
import { classifyRules } from "@/lib/classify-rules";
import { EV } from "./helpers";

describe("reverts to every reply", () => {
  it("an attending reply gets an acknowledgement on receipt and a seat confirmation at close", () => {
    const out = run(guests(1), [{ guest_id: "G001", text: "Yes, bringing my wife, she's vegetarian", at_minute: 7 }]);
    const m = emailsTo(out, "G001");
    expect(m.map((x) => x.type)).toEqual(["INVITE", "ACKNOWLEDGEMENT", "CONFIRMATION"]);
    expect(m[1].at_minute).toBe(7);
    expect(m[1].body).toMatch(/party of 2/);
    expect(m[1].body).toMatch(/vegetarian/);
    expect(m[1].subject.startsWith("[EV-01] ")).toBe(true);
    expect(m[2].at_minute).toBe(45);
  });

  it("an unclear reply's revert is the clarifying email, not a second message", () => {
    const out = run(guests(1), [{ guest_id: "G001", text: "maybe", at_minute: 4 }]);
    expect(emailsTo(out, "G001").map((x) => x.type)).toEqual(["INVITE", "CLARIFICATION"]);
  });

  it("opt-outs get no revert", () => {
    const out = run(guests(1), [{ guest_id: "G001", text: "unsubscribe", at_minute: 4 }]);
    expect(emailsTo(out, "G001").map((x) => x.type)).toEqual(["INVITE"]);
  });

  it("'thanks' after a clear answer gets no revert, so auto-responders cannot loop", () => {
    const out = run(guests(1), [
      { guest_id: "G001", text: "yes", at_minute: 2 },
      { guest_id: "G001", text: "Thanks!", at_minute: 3 },
      { guest_id: "G001", text: "yes", at_minute: 4 },
      { guest_id: "G001", text: "yes", at_minute: 5 },
    ]);
    expect(emailsTo(out, "G001").filter((x) => x.type === "ACKNOWLEDGEMENT")).toHaveLength(1);
  });

  it("a late reply gets one 'window closed' revert", () => {
    const out = run(guests(1), [{ guest_id: "G001", text: "yes", at_minute: 50 }, { guest_id: "G001", text: "yes please", at_minute: 55 }]);
    const acks = emailsTo(out, "G001").filter((x) => x.type === "ACKNOWLEDGEMENT");
    expect(acks).toHaveLength(1);
    expect(acks[0].body).toMatch(/already closed/);
  });

  it("every email has a stable idempotency key", () => {
    const out = run(guests(3, ["G003"]), [{ guest_id: "G001", text: "yes", at_minute: 2 }, { guest_id: "G002", text: "maybe", at_minute: 3 }]);
    const keys = out.outbox.map((o) => o.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain("INVITE:G001");
    expect(keys).toContain("HEADCOUNT");
    expect(keys).toContain("ESCALATION:G003");
  });
});

describe("real-clock cutoff", () => {
  const replies = [
    { guest_id: "G001", text: "yes", at_minute: 3, index: 0, email: null, id: "msg-a" },
    { guest_id: "G002", text: "maybe", at_minute: 20, index: 1, email: null, id: "msg-b" },
  ];
  const at = (until: number) =>
    runLifecycle({ event: EV, guests: guests(3), replies: replies.filter((r) => r.at_minute <= until), verdicts: new Map(replies.map((r) => [r.index, classifyRules(r.text)])), until });

  it("before close: only invites, due reminders and reverts; no host email", () => {
    const o = at(16);
    expect(o.closed).toBe(false);
    expect(o.outbox.map((x) => x.type).sort()).toEqual(["ACKNOWLEDGEMENT", "INVITE", "INVITE", "INVITE", "REMINDER", "REMINDER"]);
    expect(o.outbox.some((x) => x.type === "HEADCOUNT")).toBe(false);
  });

  it("earlier emails keep the same keys as the clock advances", () => {
    const early = at(16).outbox.map((x) => x.key);
    const late = at(60).outbox.map((x) => x.key);
    for (const k of early) expect(late).toContain(k);
    expect(at(60).closed).toBe(true);
    expect(at(60).outbox.find((x) => x.type === "CLARIFICATION")?.in_reply_to).toBe("msg-b");
  });
});
