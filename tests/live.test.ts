/**
 * The live loop end to end on a fake clock. Uses the in-memory TestMailer, so the test
 * suite never sends real email; production uses the connected Gmail account.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as processPOST } from "@/app/api/process/route";
import { GET as runGET } from "@/app/api/runs/[id]/route";
import { GET as tickGET } from "@/app/api/tick/route";
import { TestMailer, setMailer, stripQuoted, buildRaw } from "@/lib/live/mailer";
import { resetMemoryStore } from "@/lib/live/store";
import { clearRunCache } from "@/lib/process";

const EVENT = { event_id: "EV-01", event_name: "Annual Client Dinner", venue_capacity: 3, host_email: "host@basil-brass.in", reminder_gap_minutes: 15, rsvp_window_minutes: 45 };
const GUESTS = [
  { guest_id: "G001", name: "Neha Joshi", email: "neha.joshi@acme.in", vip: "No" },
  { guest_id: "G002", name: "Rohan Mehta", email: "rohan.mehta@acme.in", vip: "No" },
  { guest_id: "G003", name: "Vikram Deshpande", email: "vikram.d@acme.in", vip: "Yes" },
];
const T0 = new Date("2026-12-01T10:00:00.000Z");
let mailer: TestMailer;
let ip = 0;

const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const startLive = (extra: Record<string, unknown> = {}) =>
  processPOST(new Request("http://localhost/api/process", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `10.7.0.${++ip}` }, body: JSON.stringify({ event: EVENT, guests: GUESTS, mode: "live", live_key: "secret-key", deterministic: true, ...extra }) }));
const view = async (id: string) => (await runGET(new Request(`http://localhost/api/runs/${id}`, { headers: { "x-forwarded-for": `10.7.1.${++ip}` } }))).json();
const tick = async () => (await tickGET(new Request("http://localhost/api/tick"))).json();
const sentTo = (addr: string) => mailer.sent.filter((m) => m.to === addr);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  process.env.LIVE_RUN_KEY = "secret-key";
  delete process.env.GEMINI_API_KEY;
  delete process.env.CRON_SECRET;
  resetMemoryStore();
  clearRunCache();
  mailer = new TestMailer();
  setMailer(mailer);
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.LIVE_RUN_KEY;
  delete process.env.LIVE_REQUIRE_KEY;
});

describe("live mode", () => {
  it("starts with no key at all by default", async () => {
    const res = await startLive({ live_key: undefined });
    expect(res.status).toBe(200);
    expect(mailer.sent).toHaveLength(3);
  });

  it("when LIVE_REQUIRE_KEY is on, refuses a wrong key and sends nothing", async () => {
    process.env.LIVE_REQUIRE_KEY = "true";
    const res = await startLive({ live_key: "wrong" });
    expect(res.status).toBe(403);
    expect((await res.json()).error_code).toBe("E_LIVE_KEY");
    expect(mailer.sent).toHaveLength(0);
  });

  it("refuses placeholder addresses such as example.com, and sends nothing", async () => {
    const res = await startLive({ event: { ...EVENT, host_email: "host@example.com" } });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error_code).toBe("E_LIVE_DUMMY_ADDRESS");
    expect(body.message).toMatch(/host@example\.com/);
    expect(mailer.sent).toHaveLength(0);
  });

  it("is locked when the key is required but none is configured", async () => {
    process.env.LIVE_REQUIRE_KEY = "true";
    delete process.env.LIVE_RUN_KEY;
    const res = await startLive();
    expect(res.status).toBe(403);
    expect(mailer.sent).toHaveLength(0);
  });

  it("runs the whole window with real addresses, reverts, reminders, close", async () => {
    const res = await startLive();
    expect(res.status).toBe(200);
    const start = await res.json();
    const id = start.live.run_id as string;
    expect(start.live.window_open).toBe(true);

    // minute 0: invites to the actual addresses in the sheet
    expect(mailer.sent.map((m) => m.to).sort()).toEqual(GUESTS.map((g) => g.email).sort());
    expect(mailer.sent.every((m) => m.subject.startsWith("[EV-01] "))).toBe(true);

    // minute 7: G001 replies in the invite thread -> immediate revert in the same thread
    vi.setSystemTime(at(7));
    mailer.reply("neha.joshi@acme.in", "Yes, bringing my wife, she's vegetarian\n\nOn Mon, 1 Dec 2026 at 10:00, Basil & Brass wrote:\n> You are warmly invited", at(7));
    let v = await view(id);
    const ack = sentTo("neha.joshi@acme.in")[1];
    expect(ack.body).toMatch(/party of 2/);
    expect(ack.threadId).toBe(sentTo("neha.joshi@acme.in")[0].threadId);
    expect(ack.inReplyTo).toMatch(/@guest\.test>$/);
    expect(ack.subject).toBe("[EV-01] You're invited: Annual Client Dinner");
    expect(v.guests[0]).toMatchObject({ status: "ATTENDING", party_size: 2 });

    // minute 15: reminder 1 only to the silent guests
    vi.setSystemTime(at(15.2));
    await tick();
    expect(sentTo("rohan.mehta@acme.in").map((m) => m.subject)).toContain("[EV-01] Reminder 1: please RSVP for Annual Client Dinner");
    expect(sentTo("neha.joshi@acme.in").some((m) => m.subject.includes("Reminder"))).toBe(false);

    // minute 16: G002 is vague -> exactly one clarifying email, in thread
    vi.setSystemTime(at(16));
    mailer.reply("rohan.mehta@acme.in", "maybe, let me check", at(16));
    await tick();
    await tick();
    expect(sentTo("rohan.mehta@acme.in").filter((m) => /Quick question|Reminder/.test(m.subject) || m.body.includes("confirm plainly")).length).toBeGreaterThanOrEqual(2);
    expect(sentTo("rohan.mehta@acme.in").filter((m) => m.body.includes("only follow-up"))).toHaveLength(1);

    // minute 30: reminder 2 to the VIP who is still silent, not to G002 (replied)
    vi.setSystemTime(at(30.1));
    await tick();
    expect(sentTo("vikram.d@acme.in").filter((m) => m.subject.includes("Reminder"))).toHaveLength(2);
    expect(sentTo("rohan.mehta@acme.in").filter((m) => m.subject.includes("Reminder 2"))).toHaveLength(0);

    // minute 46: close -> escalation + final headcount to the host, seat confirmation to G001
    vi.setSystemTime(at(46));
    v = await view(id);
    const host = sentTo("host@basil-brass.in");
    expect(host.map((m) => m.subject)).toEqual(["[EV-01] ESCALATION [G003]", "[EV-01] Final headcount"]);
    expect(host[1].body).toBe(
      ["G001 | ATTENDING | 2", "G002 | DECLINED | 0", "G003 | NO_REPLY | 0", "", "Total headcount (including plus-ones): 2", "", "Dietary requirements:", "VEGETARIAN | 1"].join("\n"),
    );
    expect(sentTo("neha.joshi@acme.in").some((m) => m.subject.includes("seat is confirmed"))).toBe(true);
    expect(v.live.status).toBe("CLOSED");

    // idempotent: more ticks send nothing new
    const n = mailer.sent.length;
    await tick();
    await tick();
    expect(mailer.sent.length).toBe(n);

    // a late reply still gets one 'window closed' revert, no headcount change
    vi.setSystemTime(at(60));
    mailer.reply("vikram.d@acme.in", "Yes, I'll come", at(60));
    v = await view(id);
    expect(sentTo("vikram.d@acme.in").at(-1)!.body).toMatch(/already closed/);
    expect(v.headcount.total).toBe(2);
  });

  it("never sends a reminder after close, and retries a failed send on the next tick", async () => {
    const id = (await (await startLive()).json()).live.run_id;
    // nobody ticks until after the window: overdue reminders are skipped, not sent late
    vi.setSystemTime(at(50));
    await tick();
    expect(mailer.sent.some((m) => m.subject.includes("Reminder"))).toBe(false);
    expect(sentTo("host@basil-brass.in").map((m) => m.subject)).toContain("[EV-01] Final headcount");
    const v = await view(id);
    expect(v.outbox.filter((o: { type: string; status: string }) => o.type === "REMINDER").every((o: { status: string }) => o.status === "SKIPPED")).toBe(true);
  });

  it("a failed send is retried on the next tick", async () => {
    mailer.failNext = 1;
    await startLive();
    expect(mailer.sent).toHaveLength(2);
    vi.setSystemTime(at(1));
    await tick();
    expect(mailer.sent).toHaveLength(3);
  });

  it("an unusable workbook in live mode emails only the host", async () => {
    const res = await startLive({ event: { ...EVENT, venue_capacity: 0 } });
    expect(res.status).toBe(400);
    expect(mailer.sent.map((m) => [m.to, m.subject])).toEqual([["host@basil-brass.in", "[EV-01] Cannot process guest list"]]);
  });
});

describe("mail parsing", () => {
  it("strips quoted history from replies", () => {
    expect(stripQuoted("Yes, two of us\n\nOn Mon, Dec 1, 2026 at 10:00 AM Basil <x@y.com> wrote:\n> invite text")).toBe("Yes, two of us");
    expect(stripQuoted("No thanks\n-----Original Message-----\nFrom: a")).toBe("No thanks");
    expect(stripQuoted("> quoted only\nmaybe")).toBe("maybe");
  });
  it("builds a threaded RFC 822 message with UTF-8 subject", () => {
    const raw = Buffer.from(buildRaw('"B&B" <a@b.com>', { to: "g@x.com", subject: "[EV-01] Zoë", body: "hi", inReplyTo: "<m1@x>" }).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString();
    expect(raw).toMatch(/In-Reply-To: <m1@x>/);
    expect(raw).toMatch(/Subject: =\?UTF-8\?B\?/);
  });
});
