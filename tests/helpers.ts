import { runLifecycle } from "@/lib/lifecycle";
import { classifyRules } from "@/lib/classify-rules";
import type { EventInfo, Guest, ReplyInput, Verdict } from "@/lib/types";

export const EV: EventInfo = {
  event_id: "EV-01",
  event_name: "Annual Client Dinner",
  venue_capacity: 60,
  host_email: "host@example.com",
  reminder_gap_minutes: 15,
  rsvp_window_minutes: 45,
};

export function guests(n: number, vipIds: string[] = []): Guest[] {
  return Array.from({ length: n }, (_, i) => {
    const id = `G${String(i + 1).padStart(3, "0")}`;
    return { guest_id: id, name: `Guest ${i + 1}`, email: `g${i + 1}@example.com`, vip: vipIds.includes(id), row: i + 2, order: i };
  });
}

export function run(gs: Guest[], replies: { guest_id: string; text: string; at_minute: number }[], event: Partial<EventInfo> = {}, policy: "strict" | "fill" = "strict") {
  const rs: ReplyInput[] = replies.map((r, index) => ({ ...r, email: null, index }));
  const verdicts = new Map<number, Verdict>();
  rs.forEach((r) => verdicts.set(r.index, classifyRules(r.text)));
  return runLifecycle({ event: { ...EV, ...event }, guests: gs, replies: rs, verdicts, policy });
}

export const emailsTo = (out: ReturnType<typeof run>, guestId: string) => out.outbox.filter((o) => o.guest_id === guestId);
