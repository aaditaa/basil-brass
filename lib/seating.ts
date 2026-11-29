/**
 * Seating engine. Pure, runs on server and in the browser (capacity slider).
 * VIPs first in reply order, then everyone else in reply order. Parties are never split.
 *  strict (default): the first party that does not fit is waitlisted, and so is everyone after it.
 *  fill: a party that does not fit is waitlisted, later smaller parties may still take seats.
 */
import type { SeatingPolicy } from "./types";

export interface SeatRequest {
  guest_id: string;
  vip: boolean;
  party_size: number;
  /** minute of the guest's first reply */
  attending_since: number;
  /** position of that reply among all replies (ties within a minute) */
  seq?: number;
  order: number;
}

export interface SeatingResult {
  seated: string[];
  waitlist: string[];
  seats_used: number;
  seats_requested: number;
}

export function priorityOrder(reqs: SeatRequest[]): SeatRequest[] {
  return [...reqs].sort((a, b) => {
    if (a.vip !== b.vip) return a.vip ? -1 : 1;
    if (a.attending_since !== b.attending_since) return a.attending_since - b.attending_since;
    if ((a.seq ?? 0) !== (b.seq ?? 0)) return (a.seq ?? 0) - (b.seq ?? 0);
    return a.order - b.order;
  });
}

export function allocateSeats(reqs: SeatRequest[], capacity: number, policy: SeatingPolicy = "strict"): SeatingResult {
  const ordered = priorityOrder(reqs);
  const seated: string[] = [];
  const waitlist: string[] = [];
  let used = 0;
  let blocked = false;
  for (const r of ordered) {
    const fits = used + r.party_size <= capacity;
    if (!blocked && fits) {
      seated.push(r.guest_id);
      used += r.party_size;
    } else {
      waitlist.push(r.guest_id);
      if (policy === "strict") blocked = true;
    }
  }
  return { seated, waitlist, seats_used: used, seats_requested: reqs.reduce((s, r) => s + r.party_size, 0) };
}
