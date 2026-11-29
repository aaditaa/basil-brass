/** Seeded reply generator for stable demo reruns. Pure and browser-safe. */

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const REPLY_POOL = {
  yes: [
    "Yes, count me in!",
    "Yes, bringing my wife, she's vegetarian",
    "Delighted to attend. I'm Jain, no onion no garlic please.",
    "I'll be there, +1",
    "Me and my husband will both come. No beef for us.",
    "haan aa raha hoon, 2 log",
    "Sure, see you there. Gluten free if possible.",
    "Count us in - the two of us, vegan please",
    "Yes! Just me. Nut allergy, please note.",
    "Looking forward to it, coming with my colleague",
  ],
  no: ["Sorry, can't make it.", "Unfortunately I will be out of town. Regretfully declining.", "No, thank you.", "nahi aa paunga, sorry", "Won't be able to attend this time."],
  unclear: ["maybe", "Let me check my calendar and get back to you", "Probably, depends on my flight", "Not sure yet", "shayad, dekhte hain"],
  clarifyYes: ["Yes, confirmed - I'll attend, just me.", "Sorted, I'm coming. Veg please."],
  clarifyStillUnclear: ["Still not sure, sorry"],
  optOut: ["Please stop emailing me", "unsubscribe"],
};

export interface GenReply {
  guest_id: string;
  text: string;
  at_minute: number;
}

/** Deterministic for a given seed + guest list + window. */
export function generateReplies(guestIds: string[], windowMinutes: number, seed: number): GenReply[] {
  const rnd = mulberry32(seed || 1);
  const pick = <T,>(arr: T[]) => arr[Math.floor(rnd() * arr.length)];
  const minute = (lo: number, hi: number) => Math.max(0, Math.min(windowMinutes - 1, Math.round(lo + rnd() * Math.max(0, hi - lo))));
  const out: GenReply[] = [];
  for (const id of guestIds) {
    const r = rnd();
    if (r < 0.15) continue; // silent
    const at = minute(1, windowMinutes * 0.85);
    if (r < 0.6) out.push({ guest_id: id, text: pick(REPLY_POOL.yes), at_minute: at });
    else if (r < 0.78) out.push({ guest_id: id, text: pick(REPLY_POOL.no), at_minute: at });
    else if (r < 0.95) {
      out.push({ guest_id: id, text: pick(REPLY_POOL.unclear), at_minute: at });
      if (rnd() < 0.7) out.push({ guest_id: id, text: rnd() < 0.75 ? pick(REPLY_POOL.clarifyYes) : pick(REPLY_POOL.clarifyStillUnclear), at_minute: minute(at + 1, windowMinutes - 1) });
    } else out.push({ guest_id: id, text: pick(REPLY_POOL.optOut), at_minute: at });
  }
  return out.sort((a, b) => a.at_minute - b.at_minute);
}
